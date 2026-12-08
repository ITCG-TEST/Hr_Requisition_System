/**
 * Employee referrals (Module 3). The employee-facing types deliberately have no
 * HR remarks, salary, feedback, matches or resume links.
 */
import { z } from 'zod';
import { normalizePhone } from './contact';
import type { NamedRef } from './requisition';

export const REFERRAL_CATEGORIES = ['ACTIVE_VACANCY', 'GENERAL'] as const;
export type ReferralCategory = (typeof REFERRAL_CATEGORIES)[number];

export const REFERRAL_STATUSES = [
  'SUBMITTED',
  'HR_REVIEW',
  'SHORTLISTED',
  'INTERVIEW',
  'SELECTED',
  'JOINED',
  'REJECTED',
  'WITHDRAWN',
] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

export const REFERRAL_STATUS_LABEL: Record<ReferralStatus, string> = {
  SUBMITTED: 'Submitted',
  HR_REVIEW: 'Under HR review',
  SHORTLISTED: 'Shortlisted',
  INTERVIEW: 'Interview',
  SELECTED: 'Selected',
  JOINED: 'Joined',
  REJECTED: 'Not selected',
  WITHDRAWN: 'Withdrawn',
};

/** The referrer may withdraw until HR shortlists. */
export const WITHDRAWABLE: readonly ReferralStatus[] = ['SUBMITTED', 'HR_REVIEW'];

const text = (label: string, max: number) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);

/** The form. The resume travels next to it as a file. */
export const referralInputSchema = z
  .object({
    category: z.enum(REFERRAL_CATEGORIES, 'Choose the type of referral'),
    requisitionId: z.uuid('Choose an open vacancy').nullish(),
    candidateName: text('Candidate name', 150),
    phone: text('Contact number', 30).refine((p) => normalizePhone(p) !== null, {
      message: 'Enter a valid phone number, e.g. 98765 43210',
    }),
    email: z.email('Enter a valid email address').max(254),
    domainId: z.uuid('Choose a domain'),
    /** Empty for a fresher. */
    currentDesignation: z.string().trim().max(150).optional(),
    experienceYears: z
      .number({ error: 'Experience is required' })
      .min(0, 'Experience cannot be negative')
      .max(50, 'Experience looks too high')
      .multipleOf(0.5, 'Use steps of half a year'),
    preferredLocationIds: z
      .array(z.uuid())
      .min(1, 'Choose at least one location')
      .max(20)
      .transform((ids) => [...new Set(ids)]),
    skills: z
      .array(z.string().trim().min(1).max(60, 'A skill name is too long'))
      .min(1, 'Add at least one skill')
      .max(30, 'At most 30 skills')
      .transform((skills) =>
        skills.filter((s, i) => skills.findIndex((x) => x.toLowerCase() === s.toLowerCase()) === i),
      ),
    remarks: z.string().trim().max(2000).optional(),
    consent: z.literal(true, 'Please confirm you have the candidate’s permission'),
    /** Which consent wording was on screen; must still be the current one. */
    consentVersion: z.string().min(1).max(20),
    /** Set after the "you already referred this person" warning. */
    confirmDuplicate: z.boolean().optional(),
  })
  .superRefine((input, ctx) => {
    if (input.category === 'ACTIVE_VACANCY' && !input.requisitionId) {
      ctx.addIssue({
        code: 'custom',
        path: ['requisitionId'],
        message: 'Choose an open vacancy',
      });
    }
    if (input.category === 'GENERAL' && input.requisitionId) {
      ctx.addIssue({
        code: 'custom',
        path: ['requisitionId'],
        message: 'A general recommendation has no vacancy',
      });
    }
  });
export type ReferralInput = z.input<typeof referralInputSchema>;

export const withdrawSchema = z.object({ version: z.number().int().positive() });

/** An open vacancy, as any employee may see it: no salary, remarks or HR notes. */
export interface Opportunity {
  id: string;
  /** Only for people who may see requisitions (HR). */
  requestNo: string | null;
  jobRole: string;
  domain: string;
  location: string;
  employmentType: string;
  openPositions: number;
  minExperienceYears: number;
  maxExperienceYears: number;
  requiredSkills: string[];
  jobDescription: string;
}

export interface ReferralFormOptions {
  referredBy: string;
  enabled: boolean;
  domains: NamedRef[];
  locations: NamedRef[];
  consentText: string;
  consentVersion: string;
  maxUploadMb: number;
}

export interface MyReferral {
  id: string;
  referralNo: string;
  candidateName: string;
  domain: string;
  /** The vacancy's job role; null for a general recommendation. */
  position: string | null;
  category: ReferralCategory;
  status: ReferralStatus;
  submittedAt: string;
  lastUpdatedAt: string;
}

export interface MyReferralDetail extends MyReferral {
  version: number;
  canWithdraw: boolean;
  phone: string;
  email: string;
  currentDesignation: string | null;
  experienceYears: number;
  preferredLocations: string[];
  skills: string[];
  remarks: string | null;
  resumeFileName: string | null;
  consentText: string;
  /** Status and date only: never HR's remarks or who changed it. */
  timeline: { status: ReferralStatus; at: string }[];
}

export interface MyReferralCounts {
  total: number;
  submitted: number;
  underReview: number;
  /** Shortlisted, or further (interview, selected). */
  shortlisted: number;
  joined: number;
}
