/**
 * Candidate processing (C1, D-038): HR adds candidates by hand, adds them to a
 * requisition, and records each step of an application: screening, interviews (round 1,
 * 2 …; result, reschedule, cancel), follow-ups, decisions and joining.
 *
 * - Old-data applications are history only: nothing is recorded on them.
 * - A step needs an open decision and a requisition that is still recruiting.
 * - Decisions follow nextDecisions (shared); JOINED / NOT_JOINED only through joining,
 *   after the offer was accepted. Joining fills one position of the requisition, which
 *   becomes PARTIALLY_FILLED or COMPLETED (Level 10 states). Closing stays HR's step.
 * - A referral is never changed here: HR moves it (BR-014: nothing happens by itself).
 * - Every step: one transaction, the application locked at the version HR saw, audited.
 */
import type { Request } from 'express';
import {
  addApplicationSchema,
  candidateCreateSchema,
  decisionSchema,
  followUpSchema,
  interviewCreateSchema,
  interviewUpdateSchema,
  joiningSchema,
  nextDecisions,
  normalizeEmail,
  normalizePhone,
  screeningSchema,
  type ApplicationOptions,
  type CandidateDetail,
  type CurrentUser,
} from '@hr/shared';
import { auditData } from '../audit/audit-log';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { companyDate, companyYear } from '../lib/company-time';
import { AppError, businessRule, conflict, forbidden, notFound } from '../lib/errors';
import { loadCompanySettings } from '../lib/settings';
import { queueEmail, queueRequisitionEmail } from '../notifications/outbox';
import { nextNumber } from '../requisitions/request-number';
import { fieldError } from '../requisitions/requisition-service';
import { contactWhere, lockIdentity } from './candidate-identity';
import { stepsAllowed, WORKABLE, type CandidateService } from './candidate-service';

export const STALE_APPLICATION =
  'This application was changed by someone else. Please reload and try again.';

const DECISION_WORDS: Record<string, string> = {
  IN_PROGRESS: 'In progress',
  ON_HOLD: 'On hold',
  SELECTED: 'Selected',
  REJECTED: 'Rejected',
  OFFER_RELEASED: 'Offer released',
  OFFER_ACCEPTED: 'Offer accepted',
  OFFER_DECLINED: 'Offer declined',
  WITHDRAWN: 'Withdrawn',
};

/** Requisitions a candidate may be added to: approved twice and still recruiting. */
const recruitingWhere: Prisma.RequisitionWhereInput = {
  managerStatus: 'APPROVED',
  hrStatus: 'APPROVED',
  recruitmentStatus: { in: WORKABLE as Prisma.EnumRecruitmentStatusFilter['in'] },
};

export function createApplicationService(prisma: PrismaClient, candidates: CandidateService) {
  async function today() {
    const { timeZone } = await loadCompanySettings(prisma);
    return { timeZone, today: companyDate(new Date(), timeZone) };
  }

  /** Locks the application at the version HR saw and checks a step may be recorded. */
  async function lockApplication(
    tx: Prisma.TransactionClient,
    id: string,
    version: number,
    joining = false,
  ) {
    await tx.$queryRaw`SELECT 1 FROM candidate_requisitions WHERE id = ${id}::uuid FOR UPDATE`;
    const a = await tx.candidateRequisition.findUnique({
      where: { id },
      include: {
        requisition: { select: { id: true, requestNo: true, recruitmentStatus: true } },
        candidate: { select: { candidateNo: true, fullName: true } },
      },
    });
    if (!a) throw notFound('Application not found');
    if (a.version !== version) throw conflict(STALE_APPLICATION);
    const allowed = stepsAllowed(a);
    if (a.isLegacy) throw businessRule('Old data is history only: nothing can be recorded on it.');
    if (!allowed.canRecord) {
      throw businessRule(
        a.requisition && !WORKABLE.includes(a.requisition.recruitmentStatus)
          ? `${a.requisition.requestNo} is no longer recruiting.`
          : 'This application is closed.',
      );
    }
    if (joining && !allowed.canRecordJoining) {
      throw businessRule(
        a.finalDecision !== 'OFFER_ACCEPTED'
          ? 'Joining can be recorded once the offer was accepted.'
          : `${a.requisition!.requestNo} is on hold or not yet being recruited for.`,
      );
    }
    await tx.candidateRequisition.update({
      where: { id },
      data: { version: { increment: 1 } },
    });
    return a;
  }

  async function exists(
    tx: Prisma.TransactionClient,
    what: 'interviewType' | 'contactMethod' | 'nonJoiningReason' | 'candidateSource' | 'domain',
    id: string | undefined,
    path: string,
  ) {
    if (!id) return;
    const model = tx[what] as unknown as { count: (a: object) => Promise<number> };
    if ((await model.count({ where: { id } })) === 0) {
      throw fieldError([{ path, message: 'Not in the list' }]);
    }
  }

  // -------------------------------------------------------------------------
  async function options(): Promise<ApplicationOptions> {
    const listed = { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' as const }] };
    const [requisitions, users, types, methods, reasons, sources] = await Promise.all([
      prisma.requisition.findMany({
        where: recruitingWhere,
        select: {
          id: true,
          requestNo: true,
          jobRole: { select: { name: true } },
          location: { select: { name: true } },
        },
        orderBy: { requestNo: 'desc' },
      }),
      prisma.user.findMany({
        where: { isActive: true },
        select: { id: true, fullName: true },
        orderBy: { fullName: 'asc' },
      }),
      prisma.interviewType.findMany({ ...listed, select: { id: true, name: true } }),
      prisma.contactMethod.findMany({ ...listed, select: { id: true, name: true } }),
      prisma.nonJoiningReason.findMany({ ...listed, select: { id: true, name: true } }),
      prisma.candidateSource.findMany({ ...listed, select: { id: true, name: true } }),
    ]);
    return {
      requisitions: requisitions.map((r) => ({
        id: r.id,
        name: `${r.requestNo} · ${r.jobRole.name} · ${r.location.name}`,
      })),
      interviewers: users.map((u) => ({ id: u.id, name: u.fullName })),
      interviewTypes: types,
      contactMethods: methods,
      nonJoiningReasons: reasons,
      sources,
    };
  }

  /** Inside a transaction: adds the candidate to a recruiting requisition. */
  async function createApplication(
    tx: Prisma.TransactionClient,
    req: Request,
    user: CurrentUser,
    candidate: { id: string; candidateNo: string; sourceId: string },
    requisitionId: string,
  ) {
    const [target] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM requisitions WHERE id = ${requisitionId}::uuid FOR SHARE`;
    const r = target
      ? await tx.requisition.findFirst({
          where: { id: requisitionId, ...recruitingWhere },
          select: { requestNo: true, recruiterId: true },
        })
      : null;
    if (!r) {
      throw fieldError([{ path: 'requisitionId', message: 'This requisition is not recruiting' }]);
    }
    await tx.$queryRaw`SELECT 1 FROM candidates WHERE id = ${candidate.id}::uuid FOR UPDATE`;
    const already = await tx.candidateRequisition.findUnique({
      where: { candidateId_requisitionId: { candidateId: candidate.id, requisitionId } },
      select: { id: true },
    });
    if (already) {
      throw businessRule(
        `${candidate.candidateNo} is already being considered for ${r.requestNo}.`,
      );
    }
    const application = await tx.candidateRequisition.create({
      data: {
        candidateId: candidate.id,
        requisitionId,
        sourceId: candidate.sourceId,
        recruiterId: r.recruiterId,
        createdById: user.id,
      },
    });
    await tx.auditLog.create({
      data: auditData(req, {
        action: 'application.created',
        entityType: 'application',
        entityId: application.id,
        changes: { candidateId: candidate.id, requisitionId },
      }),
    });
  }

  async function addCandidate(req: Request, user: CurrentUser, body: unknown) {
    const input = candidateCreateSchema.parse(body);
    if (
      (input.currentSalary !== undefined || input.expectedSalary !== undefined) &&
      !user.permissions.includes('candidate.view_confidential')
    ) {
      throw forbidden('Entering salaries needs the right to see salaries.');
    }
    const phoneNormalized = input.phone ? normalizePhone(input.phone) : null;
    if (input.phone && !phoneNormalized) {
      throw fieldError([{ path: 'phone', message: 'Not a phone number' }]);
    }
    const emailNormalized = input.email ? normalizeEmail(input.email) : null;
    const { timeZone, today: now } = await today();
    if (input.receivedDate > now) {
      throw fieldError([{ path: 'receivedDate', message: 'This date is in the future' }]);
    }
    const id = await prisma.$transaction(async (tx) => {
      await exists(tx, 'candidateSource', input.sourceId, 'sourceId');
      await exists(tx, 'domain', input.domainId, 'domainId');
      const contact = { phoneNormalized, emailNormalized };
      await lockIdentity(tx, contact);
      const match = await tx.candidate.findFirst({
        where: { OR: contactWhere(contact) },
        select: { candidateNo: true },
        orderBy: { createdAt: 'desc' },
      });
      if (match && !input.confirmNewPerson) {
        throw new AppError(
          409,
          'DUPLICATE_WARNING',
          `A candidate with this phone or email already exists (${match.candidateNo}). Open that candidate, or confirm that this is a different person.`,
        );
      }
      const years = input.totalExperienceYears;
      const band =
        years === undefined
          ? null
          : await tx.experienceBand.findFirst({
              where: {
                isActive: true,
                minYears: { lte: years },
                OR: [{ maxYears: null }, { maxYears: { gt: years } }],
              },
              orderBy: { sortOrder: 'asc' },
              select: { id: true },
            });
      const created = await tx.candidate.create({
        data: {
          candidateNo: await nextNumber(tx, 'CAN', companyYear(new Date(), timeZone)),
          fullName: input.fullName,
          phone: input.phone ?? null,
          phoneNormalized,
          email: input.email ?? null,
          emailNormalized,
          currentLocation: input.currentLocation ?? null,
          domainId: input.domainId ?? null,
          totalExperienceYears: years ?? null,
          experienceBandId: band?.id ?? null,
          currentCompany: input.currentCompany ?? null,
          currentDesignation: input.currentDesignation ?? null,
          qualification: input.qualification ?? null,
          currentSalary: input.currentSalary ?? null,
          expectedSalary: input.expectedSalary ?? null,
          salaryPeriod: input.salaryPeriod ?? null,
          noticePeriodDays: input.noticePeriodDays ?? null,
          reasonForJobChange: input.reasonForJobChange ?? null,
          linkedinUrl: input.linkedinUrl ?? null,
          sourceId: input.sourceId,
          receivedDate: new Date(input.receivedDate),
          origin: 'DIRECT',
          createdById: user.id,
        },
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'candidate.created',
          entityType: 'candidate',
          entityId: created.id,
          changes: { candidateNo: created.candidateNo, duplicateOf: match?.candidateNo ?? null },
        }),
      });
      if (input.requisitionId) {
        await createApplication(tx, req, user, created, input.requisitionId);
      }
      return created.id;
    });
    return candidates.detail(user, id);
  }

  async function addApplication(
    req: Request,
    user: CurrentUser,
    candidateId: string,
    body: unknown,
  ) {
    const { requisitionId } = addApplicationSchema.parse(body);
    await prisma.$transaction(async (tx) => {
      const candidate = await tx.candidate.findUnique({
        where: { id: candidateId },
        select: { id: true, candidateNo: true, sourceId: true },
      });
      if (!candidate) throw notFound('Candidate not found');
      await createApplication(tx, req, user, candidate, requisitionId);
    });
    return candidates.detail(user, candidateId);
  }

  // ---- steps ----------------------------------------------------------------
  /** Runs one step on an application and returns the candidate as it is now. */
  async function step(
    req: Request,
    user: CurrentUser,
    id: string,
    version: number,
    action: string,
    work: (
      tx: Prisma.TransactionClient,
      a: Awaited<ReturnType<typeof lockApplication>>,
    ) => Promise<Record<string, unknown>>,
    joining = false,
  ): Promise<CandidateDetail> {
    const candidateId = await prisma.$transaction(async (tx) => {
      const a = await lockApplication(tx, id, version, joining);
      const changes = await work(tx, a);
      await tx.auditLog.create({
        data: auditData(req, {
          action,
          entityType: 'application',
          entityId: id,
          changes: changes as Prisma.InputJsonObject,
        }),
      });
      return a.candidateId;
    });
    return candidates.detail(user, candidateId);
  }

  async function screening(req: Request, user: CurrentUser, id: string, body: unknown) {
    const input = screeningSchema.parse(body);
    const { today: now } = await today();
    if (input.screenedOn > now) {
      throw fieldError([{ path: 'screenedOn', message: 'This date is in the future' }]);
    }
    return step(req, user, id, input.version, 'application.screened', async (tx) => {
      await tx.screening.create({
        data: {
          applicationId: id,
          status: input.status,
          screenedOn: new Date(input.screenedOn),
          screenedById: user.id,
          remarks: input.remarks ?? null,
        },
      });
      return { status: input.status };
    });
  }

  async function addInterview(req: Request, user: CurrentUser, id: string, body: unknown) {
    const input = interviewCreateSchema.parse(body);
    return step(req, user, id, input.version, 'interview.scheduled', async (tx) => {
      await exists(tx, 'interviewType', input.interviewTypeId, 'interviewTypeId');
      if (input.interviewerId) {
        const ok = await tx.user.count({ where: { id: input.interviewerId, isActive: true } });
        if (!ok) throw fieldError([{ path: 'interviewerId', message: 'Choose an active user' }]);
      }
      const last = await tx.interview.aggregate({
        where: { applicationId: id },
        _max: { roundNumber: true },
      });
      const round = (last._max.roundNumber ?? 0) + 1;
      await tx.interview.create({
        data: {
          applicationId: id,
          roundNumber: round,
          interviewTypeId: input.interviewTypeId ?? null,
          scheduledAt: new Date(input.scheduledAt),
          interviewerId: input.interviewerId ?? null,
          externalInterviewerName: input.externalInterviewerName ?? null,
          externalInterviewerEmail: input.externalInterviewerEmail ?? null,
          remarks: input.remarks ?? null,
          createdById: user.id,
        },
      });
      // The interviewer, if they are a user, is told (Level 11). Nobody outside is emailed.
      if (input.interviewerId) {
        const { timeZone } = await loadCompanySettings(tx as unknown as PrismaClient);
        const [details, type] = await Promise.all([
          tx.candidateRequisition.findUniqueOrThrow({
            where: { id },
            select: {
              candidate: { select: { fullName: true } },
              requisition: { select: { requestNo: true, jobRole: { select: { name: true } } } },
            },
          }),
          input.interviewTypeId
            ? tx.interviewType.findUnique({ where: { id: input.interviewTypeId } })
            : null,
        ]);
        await queueEmail(tx, {
          template: 'INTERVIEW_SCHEDULED',
          entityType: 'application',
          entityId: id,
          round: `R${round}`,
          recipientIds: [input.interviewerId],
          payload: {
            candidateName: details.candidate.fullName,
            round,
            when: new Intl.DateTimeFormat('en-GB', {
              dateStyle: 'medium',
              timeStyle: 'short',
              timeZone,
            }).format(new Date(input.scheduledAt)),
            interviewType: type?.name ?? null,
            requestNo: details.requisition?.requestNo ?? '',
            jobRole: details.requisition?.jobRole.name ?? '',
            path: '/',
          },
        });
      }
      return { round };
    });
  }

  async function updateInterview(
    req: Request,
    user: CurrentUser,
    id: string,
    interviewId: string,
    body: unknown,
  ) {
    const input = interviewUpdateSchema.parse(body);
    const action =
      input.action === 'RESULT'
        ? 'interview.result_recorded'
        : input.action === 'RESCHEDULE'
          ? 'interview.rescheduled'
          : 'interview.cancelled';
    return step(req, user, id, input.version, action, async (tx) => {
      const i = await tx.interview.findFirst({ where: { id: interviewId, applicationId: id } });
      if (!i) throw notFound('Interview not found');
      if (i.status === 'COMPLETED' || i.status === 'CANCELLED') {
        throw businessRule(`Round ${i.roundNumber} is already ${i.status.toLowerCase()}.`);
      }
      const remarks = input.remarks ?? i.remarks;
      if (input.action === 'RESULT') {
        if (i.scheduledAt && i.scheduledAt > new Date()) {
          throw businessRule(`Round ${i.roundNumber} has not taken place yet.`);
        }
        await tx.interview.update({
          where: { id: interviewId },
          data: {
            status: 'COMPLETED',
            result: input.result,
            remarks,
            feedbackSubmittedAt: new Date(),
          },
        });
        if (input.remarks) {
          await tx.interviewFeedback.create({
            data: {
              interviewId,
              submittedById: user.id,
              recommendation: input.result,
              feedback: input.remarks,
            },
          });
        }
        return { round: i.roundNumber, result: input.result };
      }
      if (input.action === 'RESCHEDULE') {
        await tx.interview.update({
          where: { id: interviewId },
          data: { status: 'RESCHEDULED', scheduledAt: new Date(input.scheduledAt), remarks },
        });
        return { round: i.roundNumber, from: i.scheduledAt?.toISOString(), to: input.scheduledAt };
      }
      await tx.interview.update({
        where: { id: interviewId },
        data: { status: 'CANCELLED', remarks },
      });
      return { round: i.roundNumber };
    });
  }

  async function followUp(req: Request, user: CurrentUser, id: string, body: unknown) {
    const input = followUpSchema.parse(body);
    if (new Date(input.contactedAt).getTime() > Date.now() + 5 * 60_000) {
      throw fieldError([{ path: 'contactedAt', message: 'This is in the future' }]);
    }
    return step(req, user, id, input.version, 'application.followed_up', async (tx) => {
      await exists(tx, 'contactMethod', input.contactMethodId, 'contactMethodId');
      await tx.followUp.create({
        data: {
          applicationId: id,
          contactedAt: new Date(input.contactedAt),
          contactedById: user.id,
          contactMethodId: input.contactMethodId ?? null,
          outcome: input.outcome ?? null,
          nextFollowUpOn: input.nextFollowUpOn ? new Date(input.nextFollowUpOn) : null,
          remarks: input.remarks ?? null,
        },
      });
      return {};
    });
  }

  async function decide(req: Request, user: CurrentUser, id: string, body: unknown) {
    const input = decisionSchema.parse(body);
    return step(req, user, id, input.version, 'application.decided', async (tx, a) => {
      const allowed = nextDecisions(a.finalDecision);
      if (!allowed.includes(input.decision)) {
        throw businessRule(
          `From “${DECISION_WORDS[a.finalDecision] ?? a.finalDecision}” the next step can be: ${allowed.map((d) => DECISION_WORDS[d]).join(', ')}.`,
        );
      }
      await tx.candidateDecision.create({
        data: {
          applicationId: id,
          decision: input.decision,
          remarks: input.remarks ?? null,
          decidedById: user.id,
        },
      });
      await tx.candidateRequisition.update({
        where: { id },
        data: { finalDecision: input.decision },
      });
      return { from: a.finalDecision, to: input.decision };
    });
  }

  async function joining(req: Request, user: CurrentUser, id: string, body: unknown) {
    const input = joiningSchema.parse(body);
    if (input.status === 'JOINED') {
      const { today: now } = await today();
      if (input.joiningDate > now) {
        throw fieldError([
          { path: 'joiningDate', message: 'Record joining on or after the joining day' },
        ]);
      }
    }
    return step(
      req,
      user,
      id,
      input.version,
      input.status === 'JOINED' ? 'application.joined' : 'application.not_joined',
      async (tx, a) => {
        const changes: Record<string, unknown> = { status: input.status };
        if (input.status === 'JOINED') {
          const requisitionId = a.requisition!.id;
          const [r] = await tx.$queryRaw<
            {
              vacancy_count: number;
              positions_filled: number;
              positions_cancelled: number;
              recruitment_status: string;
            }[]
          >`SELECT vacancy_count, positions_filled, positions_cancelled, recruitment_status::text
              FROM requisitions WHERE id = ${requisitionId}::uuid FOR UPDATE`;
          const open = r!.vacancy_count - r!.positions_filled - r!.positions_cancelled;
          if (open <= 0) {
            throw businessRule(
              `Every position of ${a.requisition!.requestNo} is already filled or cancelled.`,
            );
          }
          const filled = r!.positions_filled + 1;
          const status = open === 1 ? 'COMPLETED' : 'PARTIALLY_FILLED';
          await tx.requisition.update({
            where: { id: requisitionId },
            data: {
              positionsFilled: filled,
              recruitmentStatus: status,
              version: { increment: 1 },
            },
          });
          await tx.requisitionHistory.create({
            data: {
              requisitionId,
              eventType: 'POSITION_FILLED',
              actorId: user.id,
              changes: {
                candidateNo: a.candidate.candidateNo,
                positionsFilled: { from: r!.positions_filled, to: filled },
                recruitmentStatus: { from: r!.recruitment_status, to: status },
              },
            },
          });
          await tx.candidateJoining.create({
            data: {
              applicationId: id,
              status: 'JOINED',
              joiningDate: new Date(input.joiningDate),
              remarks: input.remarks ?? null,
              recordedById: user.id,
            },
          });
          Object.assign(changes, { requisition: a.requisition!.requestNo, filled, status });
          // The requester and the manager are told (Level 11).
          const people = await tx.requisition.findUniqueOrThrow({
            where: { id: requisitionId },
            select: { requesterId: true, managerId: true },
          });
          const to = [...new Set([people.requesterId, people.managerId])];
          await queueRequisitionEmail(tx, {
            template: 'CANDIDATE_JOINED',
            requisitionId,
            round: `J${filled}`,
            recipientIds: to,
            extra: {
              candidateName: a.candidate.fullName,
              joiningDate: input.joiningDate,
              filled,
            },
          });
          if (status === 'COMPLETED') {
            await queueRequisitionEmail(tx, {
              template: 'REQ_COMPLETED',
              requisitionId,
              round: `C${filled}`,
              recipientIds: to,
            });
          }
        } else {
          await exists(tx, 'nonJoiningReason', input.nonJoiningReasonId, 'nonJoiningReasonId');
          await tx.candidateJoining.create({
            data: {
              applicationId: id,
              status: 'NOT_JOINED',
              nonJoiningReasonId: input.nonJoiningReasonId,
              remarks: input.remarks,
              recordedById: user.id,
            },
          });
        }
        await tx.candidateDecision.create({
          data: {
            applicationId: id,
            decision: input.status,
            remarks: input.remarks ?? null,
            decidedById: user.id,
          },
        });
        await tx.candidateRequisition.update({
          where: { id },
          data: { finalDecision: input.status },
        });
        return changes;
      },
      true,
    );
  }

  return {
    options,
    addCandidate,
    addApplication,
    screening,
    addInterview,
    updateInterview,
    followUp,
    decide,
    joining,
  };
}
export type ApplicationService = ReturnType<typeof createApplicationService>;
