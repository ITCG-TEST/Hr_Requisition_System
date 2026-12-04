/**
 * Turning API values into words people read. Status names are written for
 * the employee ("Waiting for manager"), not the database ("PENDING").
 */
import type {
  CandidateOrigin,
  FinalDecision,
  HiringPriority,
  HiringType,
  HrStatus,
  ManagerStatus,
  MatchedOn,
  RecruitmentStatus,
  ReferralCategory,
  ReferralResult,
  ReferralStage,
  ReferralStatus,
  RequisitionSummary,
} from '@hr/shared';

export type Tone = 'neutral' | 'warning' | 'success' | 'danger' | 'info';

export const MANAGER_STATUS_LABEL: Record<ManagerStatus, string> = {
  PENDING: 'Waiting for manager',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CHANGES_REQUESTED: 'Changes requested',
};

export const HR_STATUS_LABEL: Record<HrStatus, string> = {
  NOT_STARTED: 'Not started',
  PENDING: 'Waiting for HR',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CLARIFICATION_REQUIRED: 'Question from HR',
};

export const RECRUITMENT_STATUS_LABEL: Record<RecruitmentStatus, string> = {
  NOT_STARTED: 'Not started',
  APPROVED_FOR_RECRUITMENT: 'Ready to recruit',
  IN_PROGRESS: 'Hiring in progress',
  ON_HOLD: 'On hold',
  PARTIALLY_FILLED: 'Partly filled',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  CLOSED: 'Closed',
};

export const PRIORITY_LABEL: Record<HiringPriority, string> = {
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  URGENT: 'Urgent',
};

export const HIRING_TYPE_LABEL: Record<HiringType, string> = {
  NEW_POSITION: 'New position',
  REPLACEMENT: 'Replacement',
};

export const REFERRAL_CATEGORY_LABEL: Record<ReferralCategory, string> = {
  ACTIVE_VACANCY: 'Open vacancy',
  GENERAL: 'General recommendation',
};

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

export const REFERRAL_STATUS_TONE: Record<ReferralStatus, Tone> = {
  SUBMITTED: 'warning',
  HR_REVIEW: 'info',
  SHORTLISTED: 'info',
  INTERVIEW: 'info',
  SELECTED: 'success',
  JOINED: 'success',
  REJECTED: 'danger',
  WITHDRAWN: 'neutral',
};

/** Why someone may be the same person: "Same phone number and email". */
export const matchText = (on: MatchedOn[]) =>
  `Same ${on.map((m) => (m === 'phone' ? 'phone number' : 'email')).join(' and ')}`;

export const EVENT_LABEL: Record<string, string> = {
  SUBMITTED: 'Raised and sent to manager',
  RESUBMITTED: 'Updated and sent to manager again',
  MANAGER_APPROVED: 'Approved by manager',
  MANAGER_REJECTED: 'Rejected by manager',
  MANAGER_CHANGES_REQUESTED: 'Manager asked for changes',
  HR_APPROVED: 'Approved by HR',
  HR_REJECTED: 'Rejected by HR',
  HR_CLARIFICATION_REQUIRED: 'HR asked a question',
  RESUBMITTED_TO_HR: 'Answered HR and sent back to HR',
  RECRUITER_ASSIGNED: 'Recruiter assigned',
  PUBLISHED: 'Published as an open vacancy',
  UNPUBLISHED: 'No longer published',
  PUT_ON_HOLD: 'Recruitment put on hold',
  RESUMED: 'Recruitment resumed',
  CANCELLED: 'Cancelled by the requester',
  POSITIONS_CANCELLED: 'Positions cancelled',
  CLOSED: 'Closed',
};

/** One overall status for a requisition, as the requester would describe it. */
export function overallStatus(
  r: Pick<RequisitionSummary, 'managerStatus' | 'hrStatus' | 'recruitmentStatus'>,
): { label: string; tone: Tone } {
  // Cancelled keeps the earlier approval statuses, but it is over.
  if (r.recruitmentStatus === 'CANCELLED') {
    return { label: RECRUITMENT_STATUS_LABEL.CANCELLED, tone: 'neutral' };
  }
  if (r.managerStatus === 'REJECTED') return { label: 'Rejected by manager', tone: 'danger' };
  if (r.managerStatus === 'CHANGES_REQUESTED') return { label: 'Changes requested', tone: 'info' };
  if (r.managerStatus === 'PENDING') return { label: 'Waiting for manager', tone: 'warning' };
  if (r.hrStatus === 'REJECTED') return { label: 'Rejected by HR', tone: 'danger' };
  if (r.hrStatus === 'CLARIFICATION_REQUIRED') return { label: 'Question from HR', tone: 'info' };
  if (r.hrStatus === 'PENDING') return { label: 'Waiting for HR', tone: 'warning' };
  const recruitment = RECRUITMENT_STATUS_LABEL[r.recruitmentStatus];
  if (['COMPLETED', 'CLOSED'].includes(r.recruitmentStatus))
    return { label: recruitment, tone: 'success' };
  return {
    label: r.recruitmentStatus === 'NOT_STARTED' ? 'Approved' : recruitment,
    tone: 'success',
  };
}

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});
const dateTimeFormat = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Kolkata',
});

/** "2026-11-23" → "23 Nov 2026" (date-only values are calendar dates, no time zone shift). */
export function formatDate(isoDate: string) {
  return dateFormat.format(new Date(`${isoDate.slice(0, 10)}T12:00:00+05:30`));
}

/** The day of a moment, as seen in India: "2026-11-24T20:00:00Z" -> "25 Nov 2026". */
export function formatDay(iso: string) {
  return dateFormat.format(new Date(iso));
}

export function formatDateTime(iso: string) {
  return dateTimeFormat.format(new Date(iso));
}

/** "1200000.00" + "INR" → "₹12,00,000" (Indian digit grouping). */
export function formatMoney(amount: string | null, currency: string) {
  if (amount === null) return null;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(Number(amount));
}

export function formatExperience(min: number, max: number) {
  return min === max ? `${min} years` : `${min}–${max} years`;
}

/** The stages of a referral, as the timeline names them (R7). */
export const REFERRAL_STAGE_LABEL: Record<ReferralStage, string> = {
  SUBMITTED: 'Applied',
  HR_REVIEW: 'HR review',
  SHORTLISTED: 'Shortlisted',
  INTERVIEW: 'Interview',
  SELECTED: 'Selected',
};

export const REFERRAL_RESULT_LABEL: Record<ReferralResult, string> = {
  HIRED: 'Hired',
  REJECTED: 'Not selected',
  WITHDRAWN: 'Withdrawn',
};

export const REFERRAL_RESULT_TONE: Record<ReferralResult, Tone> = {
  HIRED: 'success',
  REJECTED: 'danger',
  WITHDRAWN: 'neutral',
};

/** "took 12 days" / "open 3 days" (calendar days, company time). */
export function formatDays(days: number, open: boolean) {
  const n = `${days} day${days === 1 ? '' : 's'}`;
  return open ? `open ${n}` : `took ${n}`;
}

// ---- Candidates (D8) -----------------------------------------------------------
export const CANDIDATE_ORIGIN_LABEL: Record<CandidateOrigin, string> = {
  DIRECT: 'Added by HR',
  REFERRAL: 'Referral',
  IMPORT: 'Old data',
};

export const FINAL_DECISION_LABEL: Record<FinalDecision, string> = {
  IN_PROGRESS: 'In progress',
  ON_HOLD: 'On hold',
  SELECTED: 'Selected',
  REJECTED: 'Rejected',
  OFFER_RELEASED: 'Offer released',
  OFFER_ACCEPTED: 'Offer accepted',
  OFFER_DECLINED: 'Offer declined',
  JOINED: 'Joined',
  NOT_JOINED: 'Not joined',
  WITHDRAWN: 'Withdrawn',
  NOT_RECORDED: 'Not recorded',
};

export const FINAL_DECISION_TONE: Record<FinalDecision, Tone> = {
  IN_PROGRESS: 'info',
  ON_HOLD: 'warning',
  SELECTED: 'success',
  REJECTED: 'danger',
  OFFER_RELEASED: 'info',
  OFFER_ACCEPTED: 'success',
  OFFER_DECLINED: 'danger',
  JOINED: 'success',
  NOT_JOINED: 'danger',
  WITHDRAWN: 'neutral',
  NOT_RECORDED: 'neutral',
};

export const SCREENING_LABEL = {
  PENDING: 'Pending',
  SELECTED: 'Selected',
  REJECTED: 'Rejected',
  ON_HOLD: 'On hold',
} as const;

export const INTERVIEW_RESULT_LABEL = {
  SELECTED: 'Selected',
  REJECTED: 'Rejected',
  ON_HOLD: 'On hold',
  PENDING_FEEDBACK: 'Waiting for feedback',
} as const;
