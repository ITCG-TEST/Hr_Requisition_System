/**
 * The wording of every email (Level 11). The seed writes these into
 * notification_templates, but only where a template still has the first placeholder
 * text: a template someone edited is never overwritten.
 *
 * {{name}} is replaced by the email's value, HTML-escaped (see render.ts). {{remarks}}
 * keeps its line breaks. {{portalUrl}} opens the right page of the portal.
 * A paragraph that only holds an empty value is left out ({{#remarks}} … {{/remarks}}).
 */
export interface TemplateText {
  name: string;
  subject: string;
  body: string;
}

const open = (label: string) => `<p><a href="{{portalUrl}}">${label}</a></p>`;
const remarks = (label: string) =>
  `{{#remarks}}<p><strong>${label}:</strong><br>{{remarks}}</p>{{/remarks}}`;
const requisition =
  '<p><strong>{{requestNo}}</strong> · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}<br>Raised by {{requesterName}}</p>';

export const TEMPLATE_TEXTS: Record<string, TemplateText> = {
  REQ_SUBMITTED: {
    name: 'Requisition submitted (to manager)',
    subject: '{{requestNo}} waits for your approval',
    body: `<p>Dear {{recipientName}},</p><p>{{requesterName}} raised a requisition that waits for your approval.</p>${requisition}${open('Review it')}`,
  },
  REQ_MANAGER_APPROVED: {
    name: 'Manager approved (to HR)',
    subject: '{{requestNo}} approved by {{managerName}}: HR review needed',
    body: `<p>Dear {{recipientName}},</p><p>{{managerName}} approved this requisition. It now waits for HR.</p>${requisition}${open('Open the HR queue')}`,
  },
  REQ_MANAGER_REJECTED: {
    name: 'Manager rejected (to requester)',
    subject: '{{requestNo}} was not approved by {{managerName}}',
    body: `<p>Dear {{recipientName}},</p><p>{{managerName}} did not approve your requisition.</p>${requisition}${remarks('Reason')}${open('Open the requisition')}`,
  },
  REQ_CHANGES_REQUESTED: {
    name: 'Changes requested (to requester)',
    subject: '{{requestNo}}: {{managerName}} asks for changes',
    body: `<p>Dear {{recipientName}},</p><p>{{managerName}} asks you to change your requisition and submit it again.</p>${requisition}${remarks('What to change')}${open('Edit the requisition')}`,
  },
  REQ_HR_APPROVED: {
    name: 'HR approved (to requester and manager)',
    subject: '{{requestNo}} approved by HR',
    body: `<p>Dear {{recipientName}},</p><p>HR approved this requisition. Recruitment can start.</p>${requisition}${remarks('HR remarks')}${open('Open the requisition')}`,
  },
  REQ_HR_REJECTED: {
    name: 'HR rejected (to requester and manager)',
    subject: '{{requestNo}} was not approved by HR',
    body: `<p>Dear {{recipientName}},</p><p>HR did not approve this requisition.</p>${requisition}${remarks('Reason')}${open('Open the requisition')}`,
  },
  REQ_HR_CLARIFICATION: {
    name: 'HR clarification required (to requester)',
    subject: '{{requestNo}}: HR has a question',
    body: `<p>Dear {{recipientName}},</p><p>HR needs more information before deciding on your requisition. Please answer and submit it again.</p>${requisition}${remarks('HR’s question')}${open('Answer HR')}`,
  },
  REQ_RESUBMITTED_TO_HR: {
    name: 'Requester answered HR and resubmitted (to HR)',
    subject: '{{requestNo}} answered and submitted again',
    body: `<p>Dear {{recipientName}},</p><p>{{requesterName}} answered HR’s question and submitted the requisition again.</p>${requisition}${open('Review it')}`,
  },
  REQ_CANCELLED: {
    name: 'Requisition cancelled by the requester (to manager)',
    subject: '{{requestNo}} was cancelled by {{requesterName}}',
    body: `<p>Dear {{recipientName}},</p><p>{{requesterName}} cancelled this requisition before you decided. Nothing more is needed from you.</p>${requisition}${remarks('Reason')}${open('Open the requisition')}`,
  },
  REQ_POSITIONS_CANCELLED: {
    name: 'Positions cancelled (to requester and manager)',
    subject: '{{requestNo}}: positions cancelled',
    body: `<p>Dear {{recipientName}},</p><p>HR cancelled one or more open positions of this requisition.</p>${requisition}${remarks('Reason')}${open('Open the requisition')}`,
  },
  RECRUITER_ASSIGNED: {
    name: 'Recruiter assigned (to recruiter)',
    subject: 'You are the recruiter for {{requestNo}}',
    body: `<p>Dear {{recipientName}},</p><p>You were assigned as the recruiter for this requisition.</p>${requisition}${remarks('Remarks')}${open('Open the requisition')}`,
  },
  INTERVIEW_SCHEDULED: {
    name: 'Interview scheduled (to interviewer)',
    subject: 'Interview: {{candidateName}}, round {{round}}, {{when}}',
    body: `<p>Dear {{recipientName}},</p><p>You are the interviewer for round {{round}} with <strong>{{candidateName}}</strong> for {{jobRole}} ({{requestNo}}).</p><p><strong>When:</strong> {{when}}{{#interviewType}}<br><strong>Type:</strong> {{interviewType}}{{/interviewType}}</p>${open('Open the HR Recruitment portal')}`,
  },
  INTERVIEW_FEEDBACK_SUBMITTED: {
    name: 'Interview feedback submitted (to HR)',
    subject: 'Interview feedback: {{candidateName}}, round {{round}}',
    body: `<p>Dear {{recipientName}},</p><p>Feedback was recorded for round {{round}} with {{candidateName}}.</p>${open('Open the candidate')}`,
  },
  REFERRAL_SUBMITTED: {
    name: 'Referral submitted (to HR)',
    subject: 'New referral {{referralNo}} from {{referrerName}}',
    body: `<p>Dear {{recipientName}},</p><p>{{referrerName}} submitted a referral ({{category}}). Open it to see the person’s details and resume.</p><p><strong>{{referralNo}}</strong></p>${open('Open the referral')}`,
  },
  REFERRAL_STATUS_UPDATED: {
    name: 'Referral status updated (to referrer)',
    subject: 'Your referral {{referralNo}}: {{status}}',
    body: `<p>Dear {{recipientName}},</p><p>Your referral of <strong>{{candidateName}}</strong> ({{referralNo}}) is now: <strong>{{status}}</strong>.</p><p>Thank you for recommending someone.</p>${open('Open my referral')}`,
  },
  CANDIDATE_JOINED: {
    name: 'Candidate joined (to requester and manager)',
    subject: '{{requestNo}}: {{candidateName}} joined',
    body: `<p>Dear {{recipientName}},</p><p><strong>{{candidateName}}</strong> joined on {{joiningDate}} for this requisition ({{filled}} of {{vacancyCount}} filled).</p>${requisition}${open('Open the requisition')}`,
  },
  REQ_COMPLETED: {
    name: 'Requisition completed (to requester and manager)',
    subject: '{{requestNo}} is complete',
    body: `<p>Dear {{recipientName}},</p><p>Every open position of this requisition is now filled or cancelled.</p>${requisition}${open('Open the requisition')}`,
  },
  REMINDER_PENDING_APPROVAL: {
    name: 'Pending approval reminder (to manager)',
    subject: 'Reminder: {{requestNo}} still waits for your approval',
    body: `<p>Dear {{recipientName}},</p><p>This requisition still waits for your approval.</p>${requisition}${open('Review it')}`,
  },
  REMINDER_PENDING_VERIFICATION: {
    name: 'Pending verification reminder (to HR)',
    subject: 'Reminder: rows wait for verification',
    body: `<p>Dear {{recipientName}},</p><p>Imported rows still wait for verification.</p>${open('Open Verification')}`,
  },
};

/** What the seed first wrote: only such a template may be replaced by the text above. */
export const placeholderBody = (name: string) =>
  `<p>${name}.</p><p><a href="{{portalUrl}}">Open the HR Recruitment portal</a></p>`;
export const placeholderSubject = (name: string) => `[HR Recruitment] ${name}`;
