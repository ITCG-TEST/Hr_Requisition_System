/**
 * Employee side of referrals (Module 3, R2): open opportunities, submitting,
 * my referrals, withdrawing. HR's side comes in R4.
 *
 * Privacy: an employee sees only their own referrals, and is never told whether
 * a person already exists in the candidate database.
 */
import type { Request } from 'express';
import {
  normalizeEmail,
  normalizePhone,
  openPositions,
  referralInputSchema,
  WITHDRAWABLE,
  withdrawSchema,
  type CurrentUser,
  type FieldIssue,
  type MyReferral,
  type MyReferralCounts,
  type MyReferralDetail,
  type Opportunity,
  type Page,
  type ReferralFormOptions,
} from '@hr/shared';
import { auditData } from '../audit/audit-log';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { companyYear } from '../lib/company-time';
import { AppError, businessRule, conflict, notFound } from '../lib/errors';
import { loadCompanySettings, loadReferralSettings } from '../lib/settings';
import { activeUserIdsWithPermission, queueEmail } from '../notifications/outbox';
import { nextNumber } from '../requisitions/request-number';
import { fieldError } from '../requisitions/requisition-service';
import { checkResume, formData } from '../storage/resume-upload';
import { storedBaseName, type FileStorage } from '../storage/storage';
import { documentFingerprint } from '../storage/office-files';

/** The five conditions of an open opportunity; "position open" is checked with openPositions(). */
const openWhere: Prisma.RequisitionWhereInput = {
  managerStatus: 'APPROVED',
  hrStatus: 'APPROVED',
  recruitmentStatus: { in: ['IN_PROGRESS', 'PARTIALLY_FILLED'] },
  isPublished: true,
};

// Only safe columns are read from the database at all: no salary, remarks or HR fields.
const opportunitySelect = {
  id: true,
  requestNo: true,
  vacancyCount: true,
  positionsFilled: true,
  positionsCancelled: true,
  minExperienceYears: true,
  maxExperienceYears: true,
  requiredSkills: true,
  jobDescription: true,
  jobRole: { select: { name: true } },
  domain: { select: { name: true } },
  location: { select: { name: true } },
  employmentType: { select: { name: true } },
} satisfies Prisma.RequisitionSelect;
type OpportunityRow = Prisma.RequisitionGetPayload<{ select: typeof opportunitySelect }>;

const mineSelect = {
  id: true,
  referralNo: true,
  candidateName: true,
  category: true,
  status: true,
  createdAt: true,
  domain: { select: { name: true } },
  requisition: { select: { jobRole: { select: { name: true } } } },
  statusHistory: {
    where: { visibleToReferrer: true },
    orderBy: { changedAt: 'asc' },
    select: { toStatus: true, changedAt: true },
  },
} satisfies Prisma.ReferralSelect;
type MineRow = Prisma.ReferralGetPayload<{ select: typeof mineSelect }>;

const mineDetailSelect = {
  ...mineSelect,
  version: true,
  phone: true,
  email: true,
  currentDesignation: true,
  experienceYears: true,
  skills: true,
  remarks: true,
  consentText: true,
  preferredLocations: { select: { location: { select: { name: true } } } },
  documents: {
    where: { documentType: 'REFERRAL_RESUME', deletedAt: null },
    select: { originalFileName: true },
  },
} satisfies Prisma.ReferralSelect;

function toMine(r: MineRow): MyReferral {
  return {
    id: r.id,
    referralNo: r.referralNo,
    candidateName: r.candidateName,
    domain: r.domain?.name ?? '',
    position: r.requisition?.jobRole.name ?? null,
    category: r.category,
    status: r.status,
    submittedAt: r.createdAt.toISOString(),
    lastUpdatedAt: (r.statusHistory.at(-1)?.changedAt ?? r.createdAt).toISOString(),
  };
}

export function createReferralService(prisma: PrismaClient, storage: FileStorage) {
  const toOpportunity = (r: OpportunityRow, user: CurrentUser): Opportunity => ({
    id: r.id,
    requestNo: user.permissions.includes('requisition.hr_queue') ? r.requestNo : null,
    jobRole: r.jobRole.name,
    domain: r.domain.name,
    location: r.location.name,
    employmentType: r.employmentType.name,
    openPositions: openPositions(r),
    minExperienceYears: r.minExperienceYears.toNumber(),
    maxExperienceYears: r.maxExperienceYears.toNumber(),
    requiredSkills: r.requiredSkills,
    jobDescription: r.jobDescription,
  });

  async function opportunities(user: CurrentUser): Promise<Opportunity[]> {
    const rows = await prisma.requisition.findMany({
      where: openWhere,
      select: opportunitySelect,
      orderBy: [{ publishedAt: 'desc' }, { requestNo: 'desc' }],
    });
    return rows.filter((r) => openPositions(r) > 0).map((r) => toOpportunity(r, user));
  }

  async function opportunity(user: CurrentUser, id: string): Promise<Opportunity> {
    const row = await prisma.requisition.findFirst({
      where: { id, ...openWhere },
      select: opportunitySelect,
    });
    if (!row || openPositions(row) <= 0) throw notFound('This vacancy is not open');
    return toOpportunity(row, user);
  }

  async function formOptions(user: CurrentUser): Promise<ReferralFormOptions> {
    const where = { isActive: true };
    const orderBy = [{ sortOrder: 'asc' as const }, { name: 'asc' as const }];
    const select = { id: true, name: true };
    const [settings, domains, locations] = await Promise.all([
      loadReferralSettings(prisma),
      prisma.domain.findMany({ where, orderBy, select }),
      prisma.location.findMany({ where, orderBy, select }),
    ]);
    return {
      referredBy: user.fullName,
      enabled: settings.enabled,
      domains,
      locations,
      consentText: settings.consentText,
      consentVersion: settings.consentVersion,
      maxUploadMb: settings.maxUploadMb,
    };
  }

  // -------------------------------------------------------------------------
  async function submit(req: Request, user: CurrentUser): Promise<MyReferralDetail> {
    const input = referralInputSchema.parse(formData(req));
    const [settings, company] = await Promise.all([
      loadReferralSettings(prisma),
      loadCompanySettings(prisma),
    ]);
    if (!settings.enabled) throw businessRule('Referrals are switched off at the moment.');
    if (input.consentVersion !== settings.consentVersion) {
      throw conflict(
        'The consent wording has changed. Please reload the page and confirm it again.',
      );
    }
    const resume = checkResume(req.file, settings.allowedTypes);

    const issues: FieldIssue[] = [];
    const [domain, locations] = await Promise.all([
      prisma.domain.findFirst({ where: { id: input.domainId, isActive: true } }),
      prisma.location.count({ where: { id: { in: input.preferredLocationIds }, isActive: true } }),
    ]);
    if (!domain) issues.push({ path: 'domainId', message: 'This domain is not available' });
    if (locations !== input.preferredLocationIds.length) {
      issues.push({ path: 'preferredLocationIds', message: 'A chosen location is not available' });
    }
    if (issues.length > 0) throw fieldError(issues);

    const emailNormalized = normalizeEmail(input.email);
    const phoneNormalized = normalizePhone(input.phone);

    // Only the employee's OWN earlier referrals: never reveal other people's or candidates.
    if (!input.confirmDuplicate) {
      const earlier = await prisma.referral.findFirst({
        where: {
          referrerId: user.id,
          status: { notIn: ['REJECTED', 'WITHDRAWN'] },
          OR: [{ emailNormalized }, { phoneNormalized }],
        },
        select: { referralNo: true },
        orderBy: { createdAt: 'desc' },
      });
      if (earlier) {
        throw new AppError(
          409,
          'DUPLICATE_WARNING',
          `You already referred someone with this phone or email (${earlier.referralNo}). Submit again anyway?`,
        );
      }
    }

    const now = new Date();
    let savedItem: string | null = null;
    try {
      const id = await prisma.$transaction(
        async (tx) => {
          let position = 'General recommendation';
          if (input.requisitionId) {
            // Lock it, so it can't be unpublished or filled between this check and the save.
            await tx.$queryRaw`SELECT 1 FROM requisitions WHERE id = ${input.requisitionId}::uuid FOR SHARE`;
            const open = await tx.requisition.findFirst({
              where: { id: input.requisitionId, ...openWhere },
              select: opportunitySelect,
            });
            if (!open || openPositions(open) <= 0) {
              throw fieldError([
                { path: 'requisitionId', message: 'This vacancy is no longer open for referrals' },
              ]);
            }
            position = open.jobRole.name;
          }

          const referralNo = await nextNumber(tx, 'REF', companyYear(now, company.timeZone));
          const created = await tx.referral.create({
            data: {
              referralNo,
              category: input.category,
              referrerId: user.id,
              requisitionId: input.requisitionId ?? null,
              candidateName: input.candidateName,
              email: input.email,
              emailNormalized,
              phone: input.phone,
              phoneNormalized,
              domainId: input.domainId,
              currentDesignation: input.currentDesignation || null,
              experienceYears: input.experienceYears,
              skills: input.skills,
              remarks: input.remarks || null,
              consentGiven: true,
              consentTextVersion: settings.consentVersion,
              consentText: settings.consentText,
              consentAt: now,
              preferredLocations: {
                create: input.preferredLocationIds.map((locationId) => ({ locationId })),
              },
              statusHistory: { create: { toStatus: 'SUBMITTED', changedById: user.id } },
            },
          });

          const folder = `Referrals/${referralNo}`;
          const stored = await storage.save({
            folder,
            baseName: storedBaseName(input.candidateName, input.currentDesignation),
            extension: resume.extension,
            content: resume.content,
          });
          savedItem = stored.itemId;
          await tx.document.create({
            data: {
              referralId: created.id,
              documentType: 'REFERRAL_RESUME',
              storageProvider: storage.provider,
              storageItemId: stored.itemId,
              storageFolder: folder,
              storedFileName: stored.fileName,
              originalFileName: resume.originalName,
              mimeType: resume.mimeType,
              sizeBytes: resume.content.length,
              sha256: documentFingerprint(resume.content, stored.fileName),
              uploadedById: user.id,
            },
          });

          // No contact details in the email: HR opens the referral to see them.
          await queueEmail(tx, {
            template: 'REFERRAL_SUBMITTED',
            entityType: 'referral',
            entityId: created.id,
            round: 'S1',
            recipientIds: await activeUserIdsWithPermission(tx, 'referral.manage'),
            payload: {
              referralNo,
              referrerName: user.fullName,
              category: input.category,
              position,
              path: `/referrals/manage/${created.id}`,
            },
          });
          await tx.auditLog.create({
            data: auditData(req, {
              action: 'referral.submitted',
              entityType: 'referral',
              entityId: created.id,
              changes: { referralNo, category: input.category },
            }),
          });
          return created.id;
        },
        { timeout: 20_000 },
      );
      savedItem = null; // committed: the file now belongs to the referral
      return await mineDetail(req, user, id);
    } catch (err) {
      // The referral was not saved, so its file must not stay behind.
      if (savedItem) {
        const item: string = savedItem;
        await storage
          .remove(item)
          .catch((e: unknown) => req.log.error({ err: e }, 'Could not remove an orphaned resume'));
      }
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  async function mine(
    user: CurrentUser,
    page: number,
    pageSize: number,
  ): Promise<Page<MyReferral>> {
    const where = { referrerId: user.id };
    const [rows, total] = await Promise.all([
      prisma.referral.findMany({
        where,
        select: mineSelect,
        orderBy: [{ createdAt: 'desc' }, { referralNo: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.referral.count({ where }),
    ]);
    return { items: rows.map(toMine), total, page, pageSize };
  }

  async function mineSummary(user: CurrentUser): Promise<MyReferralCounts> {
    const groups = await prisma.referral.groupBy({
      by: ['status'],
      where: { referrerId: user.id },
      _count: { _all: true },
    });
    const n = (...statuses: string[]) =>
      groups.filter((g) => statuses.includes(g.status)).reduce((sum, g) => sum + g._count._all, 0);
    return {
      total: groups.reduce((sum, g) => sum + g._count._all, 0),
      submitted: n('SUBMITTED'),
      underReview: n('HR_REVIEW'),
      shortlisted: n('SHORTLISTED', 'INTERVIEW', 'SELECTED'),
      joined: n('JOINED'),
    };
  }

  async function mineDetail(
    req: Request,
    user: CurrentUser,
    id: string,
  ): Promise<MyReferralDetail> {
    const r = await prisma.referral.findFirst({
      where: { id, referrerId: user.id },
      select: mineDetailSelect,
    });
    if (!r) {
      // Someone else's referral looks exactly like one that doesn't exist.
      if ((await prisma.referral.count({ where: { id } })) > 0) {
        await req.audit({
          action: 'referral.view_denied',
          entityType: 'referral',
          entityId: id,
          outcome: 'DENIED',
        });
      }
      throw notFound('Referral not found');
    }
    return {
      ...toMine(r),
      version: r.version,
      canWithdraw: WITHDRAWABLE.includes(r.status),
      phone: r.phone ?? '',
      email: r.email ?? '',
      currentDesignation: r.currentDesignation,
      experienceYears: r.experienceYears?.toNumber() ?? 0,
      preferredLocations: r.preferredLocations.map((p) => p.location.name).sort(),
      skills: r.skills,
      remarks: r.remarks,
      resumeFileName: r.documents[0]?.originalFileName ?? null,
      consentText: r.consentText,
      timeline: r.statusHistory.map((h) => ({
        status: h.toStatus,
        at: h.changedAt.toISOString(),
      })),
    };
  }

  async function withdraw(
    req: Request,
    user: CurrentUser,
    id: string,
    body: unknown,
  ): Promise<MyReferralDetail> {
    const { version } = withdrawSchema.parse(body);
    const current = await mineDetail(req, user, id); // 404 unless it is theirs
    if (!current.canWithdraw) {
      throw conflict('This referral can no longer be withdrawn. Please contact HR.');
    }
    await prisma.$transaction(async (tx) => {
      const updated = await tx.referral.updateMany({
        where: { id, referrerId: user.id, version, status: current.status },
        data: { status: 'WITHDRAWN', version: { increment: 1 } },
      });
      if (updated.count === 0) {
        throw conflict('This referral changed meanwhile. Please reload and try again.');
      }
      await tx.referralStatusHistory.create({
        data: {
          referralId: id,
          fromStatus: current.status,
          toStatus: 'WITHDRAWN',
          changedById: user.id,
        },
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'referral.withdrawn',
          entityType: 'referral',
          entityId: id,
          changes: { from: current.status },
        }),
      });
    });
    return mineDetail(req, user, id);
  }

  return {
    opportunities,
    opportunity,
    formOptions,
    submit,
    mine,
    mineSummary,
    mineDetail,
    withdraw,
  };
}

export type ReferralService = ReturnType<typeof createReferralService>;
