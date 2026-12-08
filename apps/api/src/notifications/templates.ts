/**
 * The wording of every email (Level 11; plain text since D-051). The seed writes these
 * into notification_templates, but only where a template still has the first placeholder
 * text: a template someone edited is never overwritten.
 *
 * Plain text: an empty line starts a new paragraph; a link is written as its address.
 * {{name}} is replaced by the email's value (see render.ts); {{portalUrl}} opens the
 * right page of the portal. {{#remarks}} … {{/remarks}} is kept only when there are remarks.
 */
export interface TemplateText {
  name: string;
  subject: string;
  body: string;
}

export const TEMPLATE_TEXTS: Record<string, TemplateText> = {
  REQ_SUBMITTED: {
    name: 'Requisition submitted (to manager)',
    subject: '{{requestNo}} waits for your approval',
    body: 'Dear {{recipientName}},\n\n{{requesterName}} raised a requisition that waits for your approval.\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\nReview it: {{portalUrl}}',
  },
  REQ_MANAGER_APPROVED: {
    name: 'Manager approved (to HR)',
    subject: '{{requestNo}} approved by {{managerName}}: HR review needed',
    body: 'Dear {{recipientName}},\n\n{{managerName}} approved this requisition. It now waits for HR.\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\nOpen the HR queue: {{portalUrl}}',
  },
  REQ_MANAGER_REJECTED: {
    name: 'Manager rejected (to requester)',
    subject: '{{requestNo}} was not approved by {{managerName}}',
    body: 'Dear {{recipientName}},\n\n{{managerName}} did not approve your requisition.\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\n{{#remarks}}Reason:\n{{remarks}}\n\n{{/remarks}}Open the requisition: {{portalUrl}}',
  },
  REQ_CHANGES_REQUESTED: {
    name: 'Changes requested (to requester)',
    subject: '{{requestNo}}: {{managerName}} asks for changes',
    body: 'Dear {{recipientName}},\n\n{{managerName}} asks you to change your requisition and submit it again.\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\n{{#remarks}}What to change:\n{{remarks}}\n\n{{/remarks}}Edit the requisition: {{portalUrl}}',
  },
  REQ_HR_APPROVED: {
    name: 'HR approved (to requester and manager)',
    subject: '{{requestNo}} approved by HR',
    body: 'Dear {{recipientName}},\n\nHR approved this requisition. Recruitment can start.\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\n{{#remarks}}HR remarks:\n{{remarks}}\n\n{{/remarks}}Open the requisition: {{portalUrl}}',
  },
  REQ_HR_REJECTED: {
    name: 'HR rejected (to requester and manager)',
    subject: '{{requestNo}} was not approved by HR',
    body: 'Dear {{recipientName}},\n\nHR did not approve this requisition.\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\n{{#remarks}}Reason:\n{{remarks}}\n\n{{/remarks}}Open the requisition: {{portalUrl}}',
  },
  REQ_HR_CLARIFICATION: {
    name: 'HR clarification required (to requester)',
    subject: '{{requestNo}}: HR has a question',
    body: 'Dear {{recipientName}},\n\nHR needs more information before deciding on your requisition. Please answer and submit it again.\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\n{{#remarks}}HR’s question:\n{{remarks}}\n\n{{/remarks}}Answer HR: {{portalUrl}}',
  },
  REQ_RESUBMITTED_TO_HR: {
    name: 'Requester answered HR and resubmitted (to HR)',
    subject: '{{requestNo}} answered and submitted again',
    body: 'Dear {{recipientName}},\n\n{{requesterName}} answered HR’s question and submitted the requisition again.\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\nReview it: {{portalUrl}}',
  },
  REQ_CANCELLED: {
    name: 'Requisition cancelled by the requester (to manager)',
    subject: '{{requestNo}} was cancelled by {{requesterName}}',
    body: 'Dear {{recipientName}},\n\n{{requesterName}} cancelled this requisition before you decided. Nothing more is needed from you.\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\n{{#remarks}}Reason:\n{{remarks}}\n\n{{/remarks}}Open the requisition: {{portalUrl}}',
  },
  REQ_POSITIONS_CANCELLED: {
    name: 'Positions cancelled (to requester and manager)',
    subject: '{{requestNo}}: positions cancelled',
    body: 'Dear {{recipientName}},\n\nHR cancelled one or more open positions of this requisition.\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\n{{#remarks}}Reason:\n{{remarks}}\n\n{{/remarks}}Open the requisition: {{portalUrl}}',
  },
  RECRUITER_ASSIGNED: {
    name: 'Recruiter assigned (to recruiter)',
    subject: 'You are the recruiter for {{requestNo}}',
    body: 'Dear {{recipientName}},\n\nYou were assigned as the recruiter for this requisition.\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\n{{#remarks}}Remarks:\n{{remarks}}\n\n{{/remarks}}Open the requisition: {{portalUrl}}',
  },
  INTERVIEW_SCHEDULED: {
    name: 'Interview scheduled (to interviewer)',
    subject: 'Interview: {{candidateName}}, round {{round}}, {{when}}',
    body: 'Dear {{recipientName}},\n\nYou are the interviewer for round {{round}} with {{candidateName}} for {{jobRole}} ({{requestNo}}).\n\nWhen: {{when}}{{#interviewType}}\nType: {{interviewType}}{{/interviewType}}\n\nOpen the HR Recruitment portal: {{portalUrl}}',
  },
  INTERVIEW_FEEDBACK_SUBMITTED: {
    name: 'Interview feedback submitted (to HR)',
    subject: 'Interview feedback: {{candidateName}}, round {{round}}',
    body: 'Dear {{recipientName}},\n\nFeedback was recorded for round {{round}} with {{candidateName}}.\n\nOpen the candidate: {{portalUrl}}',
  },
  REFERRAL_SUBMITTED: {
    name: 'Referral submitted (to HR)',
    subject: 'New referral {{referralNo}} from {{referrerName}}',
    body: 'Dear {{recipientName}},\n\n{{referrerName}} submitted a referral ({{category}}). Open it to see the person’s details and resume.\n\n{{referralNo}}\n\nOpen the referral: {{portalUrl}}',
  },
  REFERRAL_STATUS_UPDATED: {
    name: 'Referral status updated (to referrer)',
    subject: 'Your referral {{referralNo}}: {{status}}',
    body: 'Dear {{recipientName}},\n\nYour referral of {{candidateName}} ({{referralNo}}) is now: {{status}}.\n\nThank you for recommending someone.\n\nOpen my referral: {{portalUrl}}',
  },
  CANDIDATE_JOINED: {
    name: 'Candidate joined (to requester and manager)',
    subject: '{{requestNo}}: {{candidateName}} joined',
    body: 'Dear {{recipientName}},\n\n{{candidateName}} joined on {{joiningDate}} for this requisition ({{filled}} of {{vacancyCount}} filled).\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\nOpen the requisition: {{portalUrl}}',
  },
  REQ_COMPLETED: {
    name: 'Requisition completed (to requester and manager)',
    subject: '{{requestNo}} is complete',
    body: 'Dear {{recipientName}},\n\nEvery open position of this requisition is now filled or cancelled.\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\nOpen the requisition: {{portalUrl}}',
  },
  REMINDER_PENDING_APPROVAL: {
    name: 'Pending approval reminder (to manager)',
    subject: 'Reminder: {{requestNo}} still waits for your approval',
    body: 'Dear {{recipientName}},\n\nThis requisition still waits for your approval.\n\n{{requestNo}} · {{jobRole}} · {{vacancyCount}} position(s) · priority {{priority}}\nRaised by {{requesterName}}\n\nReview it: {{portalUrl}}',
  },
  REMINDER_PENDING_VERIFICATION: {
    name: 'Pending verification reminder (to HR)',
    subject: 'Reminder: rows wait for verification',
    body: 'Dear {{recipientName}},\n\nImported rows still wait for verification.\n\nOpen Verification: {{portalUrl}}',
  },
};

/** What the seed first wrote: only such a template may be replaced by the text above. */
export const placeholderBody = (name: string) =>
  `${name}.

Open the HR Recruitment portal: {{portalUrl}}`;
export const placeholderSubject = (name: string) => `[HR Recruitment] ${name}`;
