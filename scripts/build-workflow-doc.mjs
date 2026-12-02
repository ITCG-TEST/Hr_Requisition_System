/**
 * Generates docs/System_Workflow.docx: how the HR Recruitment Management System works,
 * for staff, managers and HR (no technical knowledge needed).
 *
 *   pnpm workflow:build
 *
 * Never edit the .docx by hand: change the text below and re-run this script, so the
 * document can follow the system as it grows. Describes only what is built; planned
 * parts are listed separately.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  PageBreak,
  PageNumber,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOGO = resolve(root, 'docs/assets/itcg-logo.png');
const OUTPUT = resolve(root, 'docs/System_Workflow.docx');

const VERSION = '1.0';
const AS_OF = '02-Dec-2026';
const BUILT_UP_TO = 'Module 1 (Levels 1–10A), Module 3 (R1–R6), Module 2 steps D1–D6';

// ---------- design tokens (same as the change log) ----------
const FONT = 'Arial';
const NAVY = '1F3864';
const TEAL = '1BA39C';
const LIGHT = 'EEF3F9';
const GRID = 'B7C4D6';
const NOTE = 'FFF6DD';

// A4 portrait, 1" margins.
const PAGE_W = 11906;
const MARGIN = 1440;
const W = PAGE_W - 2 * MARGIN; // 9026

// ---------- building blocks ----------
const run = (t, o = {}) =>
  new TextRun({
    text: t,
    font: FONT,
    size: o.size ?? 22,
    bold: o.bold,
    italics: o.italics,
    color: o.color,
  });
/** "Plain **bold** plain" → runs. */
const rich = (t, o = {}) =>
  t
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith('**') ? run(part.slice(2, -2), { ...o, bold: true }) : run(part, o),
    );
const p = (t, o = {}) =>
  new Paragraph({ spacing: { after: o.after ?? 120, line: 276 }, children: rich(t, o) });
const h1 = (t) =>
  new Paragraph({
    heading: HeadingLevel.HEADING_1,
    children: [run(t, { size: 32, bold: true, color: NAVY })],
  });
const h2 = (t) =>
  new Paragraph({
    heading: HeadingLevel.HEADING_2,
    children: [run(t, { size: 26, bold: true, color: NAVY })],
  });
const bullet = (t) =>
  new Paragraph({
    numbering: { reference: 'bullets', level: 0 },
    spacing: { after: 60, line: 276 },
    children: rich(t),
  });
let lists = 0;
/** A numbered list that starts again at 1. */
const steps = (items) => {
  const instance = ++lists;
  return items.map(
    (t) =>
      new Paragraph({
        numbering: { reference: 'steps', level: 0, instance },
        spacing: { after: 80, line: 276 },
        children: rich(t),
      }),
  );
};

const border = { style: BorderStyle.SINGLE, size: 4, color: GRID };
const borders = { top: border, bottom: border, left: border, right: border };
const cell = (width, value, o = {}) =>
  new TableCell({
    width: { size: width, type: WidthType.DXA },
    borders,
    margins: { top: 70, bottom: 70, left: 100, right: 100 },
    verticalAlign: VerticalAlign.TOP,
    shading: o.fill ? { fill: o.fill, type: ShadingType.CLEAR, color: 'auto' } : undefined,
    children: String(value)
      .split('\n')
      .map(
        (line) =>
          new Paragraph({
            spacing: { after: 0, line: 252 },
            children: rich(line, { size: 19, bold: o.bold, color: o.color }),
          }),
      ),
  });
/** widths in DXA (sum = W); rows of strings; first row is the heading. */
const table = (widths, [head, ...rows]) =>
  new Table({
    width: { size: W, type: WidthType.DXA },
    columnWidths: widths,
    rows: [
      new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: head.map((h, i) =>
          cell(widths[i], h, { fill: NAVY, bold: true, color: 'FFFFFF' }),
        ),
      }),
      ...rows.map(
        (r, n) =>
          new TableRow({
            cantSplit: true,
            children: r.map((v, i) =>
              cell(widths[i], v, { fill: n % 2 ? undefined : LIGHT, bold: i === 0 }),
            ),
          }),
      ),
    ],
  });
const gap = () => new Paragraph({ spacing: { after: 120 }, children: [] });
/** A shaded box for something the reader must not miss. */
const note = (t) =>
  new Table({
    width: { size: W, type: WidthType.DXA },
    columnWidths: [W],
    rows: [new TableRow({ cantSplit: true, children: [cell(W, t, { fill: NOTE })] })],
  });
/** Joins words so a label never breaks inside (escaped: lint refuses the raw character). */
const NBSP = String.fromCharCode(0xa0);
/** A flow as boxes joined by arrows, one line: Raise → Manager → HR. */
const flow = (stages) =>
  new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 120, after: 200 },
    children: stages.flatMap((s, i) => [
      ...(i ? [run('  →  ', { bold: true, color: TEAL, size: 22 })] : []),
      new TextRun({
        text: `${NBSP}${s.replaceAll(' ', NBSP)}${NBSP}`,
        font: FONT,
        size: 19,
        bold: true,
        color: NAVY,
        shading: { type: ShadingType.CLEAR, fill: LIGHT, color: 'auto' },
      }),
    ]),
  });

// ---------- content ----------
const cover = [
  new Paragraph({
    spacing: { before: 1800, after: 400 },
    children: [
      new ImageRun({
        type: 'png',
        data: readFileSync(LOGO),
        transformation: { width: 240, height: 68 },
        altText: { title: 'ITCG logo', description: 'ITCG Solutions logo', name: 'itcg-logo' },
      }),
    ],
  }),
  new Paragraph({
    spacing: { after: 200 },
    children: [run('HR Recruitment Management System', { size: 48, bold: true, color: NAVY })],
  }),
  new Paragraph({
    spacing: { after: 600 },
    children: [run('How the system works: users, workflows and rules', { size: 28, color: TEAL })],
  }),
  table(
    [2800, W - 2800],
    [
      ['Document control', 'Details'],
      ['Company', 'ITCG Solutions Pvt Ltd'],
      ['Document', 'System workflow'],
      ['Version', `${VERSION} (as of ${AS_OF})`],
      ['Describes', `What is built so far: ${BUILT_UP_TO}`],
      ['Written for', 'Employees, managers, HR and administrators who use or approve the system'],
      ['Source', 'Generated by scripts/build-workflow-doc.mjs (pnpm workflow:build)'],
      ['Classification', 'Internal'],
    ],
  ),
  new Paragraph({ children: [new PageBreak()] }),
];

const contents = [
  h1('Contents'),
  table(
    [3000, W - 3000],
    [
      ['Section', 'What it covers'],
      ['1. What the system does', 'The three parts, record numbers, and who may do what'],
      ['2. Signing in', 'Microsoft sign-in and the HR system’s user list'],
      ['3. Requisitions', 'From raising a request to hire, through two approvals, to recruitment'],
      [
        '4. Employee referrals',
        'Referring a person, HR’s review, and bringing them into recruitment',
      ],
      ['5. Old recruitment data', 'Importing old Excel files and verifying each row'],
      [
        '6. Rules that apply everywhere',
        'Records, reasons, privacy and two people working at once',
      ],
      ['7. Words used in the system', 'Short meanings of the terms on the screens'],
      ['8. Not built yet', 'What is planned next'],
    ],
  ),
  new Paragraph({ children: [new PageBreak()] }),
];

const intro = [
  h1('1. What the system does'),
  p(
    'The HR Recruitment Management System replaces email and spreadsheet hiring requests with one place where every request, approval, referral and candidate is recorded. It has three parts:',
  ),
  table(
    [2600, W - 2600],
    [
      ['Part', 'What it covers'],
      [
        'Module 1: Requisitions',
        'A request to hire (a “requisition”) goes from the employee to their manager, then to HR, then into recruitment.',
      ],
      [
        'Module 3: Employee referrals',
        'Employees recommend people for open vacancies or in general; HR reviews them and can bring them into recruitment.',
      ],
      [
        'Module 2: Recruitment data',
        'HR brings in candidate records from old Excel or CSV files, checks them, and verifies each one before it becomes a candidate.',
      ],
    ],
  ),
  gap(),
  p(
    'Every record gets a number that never changes: **HR-2026-0001** for a requisition, **REF-2026-0001** for a referral and **CAN-2026-0001** for a candidate. The year is the company year (India time).',
  ),
  h2('Who uses it'),
  p(
    'What someone sees and may do depends on their role. The menu shows only what the person may use, and the server checks again on every action.',
  ),
  table(
    [1700, 4300, 3026],
    [
      ['Role', 'May do', 'May not do'],
      [
        'Employee',
        'Raise requisitions and follow them; see open opportunities; refer candidates and see the status of own referrals.',
        'See other people’s requisitions or any HR notes.',
      ],
      [
        'Manager',
        'Everything an employee does, plus decide on requisitions raised by their own team (direct reports).',
        'Decide for people who do not report to them.',
      ],
      [
        'HR',
        'Decide requisitions after the manager; run recruitment and publish vacancies; manage referrals; import old data and verify it; manage the Source, Domain and Designation lists.',
        'Decide on their own requisition or handle their own referral (another HR user must).',
      ],
      [
        'Admin',
        'Manage users, lists, settings and email templates; view the audit log (screens to come).',
        'Approve requisitions, recruit, or see candidates or referrals.',
      ],
      [
        'Super Admin',
        'Everything Admin does, plus give or remove the Admin and Super Admin roles.',
        'Same limits as Admin.',
      ],
    ],
  ),
  gap(),
  p(
    'A person can have more than one role, for example Employee and HR. Admin and Super Admin deliberately have no access to approvals or candidate data, so system administration and hiring stay separate.',
  ),
];

const signIn = [
  h1('2. Signing in'),
  p(
    'People sign in with their **company Microsoft account** (Microsoft Entra ID). Microsoft checks the password and any second factor; the HR system never sees passwords.',
  ),
  ...steps([
    'The person clicks **Sign in with Microsoft** and signs in on Microsoft’s page.',
    'The system checks that the sign-in comes from the ITCG Microsoft tenant and is still valid.',
    'The system looks the person up in its own list of users. On the first sign-in it matches the **email address** and remembers the Microsoft account; afterwards it matches that account.',
    'If the person is not in the list, or is deactivated, they see: “Your account is not set up in the HR system. Please contact HR.”',
  ]),
  note(
    '**Important:** being in Microsoft Entra is not enough. A person must also be in the HR system’s user list, with their department, designation and reporting manager, because requisitions are sent to that manager. Today users are added by a setup script; adding them from Microsoft Entra directly is proposed (section 8).',
  ),
  gap(),
  p(
    'Signing out also signs out of Microsoft, so a shared computer is safe. During development, test logins (Dev Employee, Dev Manager, Dev HR, Dev Admin, Dev Super Admin) are used instead; they can never be used on the live system.',
  ),
];

const requisitions = [
  h1('3. Requisitions (Module 1)'),
  p(
    'A requisition is a request to hire for one job: the role, number of positions, experience, skills, budget and reason. It needs two approvals before recruitment starts.',
  ),
  flow(['Employee raises', 'Manager approves', 'HR approves', 'Recruitment', 'Completed']),
  h2('3.1 Steps'),
  ...steps([
    '**The employee raises the requisition** (Raise requisition). It is submitted at once; there are no drafts. It gets its HR number and goes to the employee’s **reporting manager**. The department and manager come from the employee’s record, not from the form.',
    '**The manager decides** (Manager approvals): **Approve**, **Reject** (reason required) or **Ask for changes** (reason required). Only the employee’s own manager can decide.',
    'If changes were asked for, **the employee edits and resubmits** it. It goes back to the **same manager** as a new round; earlier rounds and every changed field stay in the history.',
    'Until the manager decides, **the employee may cancel** it with a reason. A cancelled requisition is final; a new one is needed.',
    '**HR decides** (HR approvals): **Approve for recruitment**, **Reject** (reason required) or **Ask a question** (required). A question goes to the employee, whose answer returns to HR; the manager’s approval stands.',
    '**HR runs recruitment** (Recruitment): assigns one or more recruiters (status becomes Hiring in progress), may **publish** the vacancy so employees can refer people, and may put it **on hold** and resume it (reason required).',
    'Positions are filled or **cancelled** (reason required, never more than are open). When none are open it becomes **Completed** (some filled) or **Cancelled** (none filled), and HR can then **close** it. Closing cannot be undone.',
  ]),
  h2('3.2 Statuses'),
  p('A requisition shows three statuses, one for each stage:'),
  table(
    [2200, 3400, 3426],
    [
      ['Stage', 'Status names', 'Meaning'],
      [
        'Manager',
        'Waiting for manager · Approved · Rejected · Changes requested',
        'The manager’s decision in the current round.',
      ],
      [
        'HR',
        'Not started · Waiting for HR · Approved · Rejected · Question from HR',
        'Starts only after the manager approves.',
      ],
      [
        'Recruitment',
        'Not started · Ready to recruit · Hiring in progress · On hold · Partly filled · Completed · Cancelled · Closed',
        'Starts only after both approvals.',
      ],
    ],
  ),
  gap(),
  h2('3.3 Who is told'),
  table(
    [3800, W - 3800],
    [
      ['Event', 'Email to'],
      ['Requisition raised or resubmitted', 'The manager'],
      ['Manager approves', 'All HR users'],
      ['Manager rejects or asks for changes', 'The employee who raised it'],
      ['Employee cancels', 'The manager'],
      ['HR approves or rejects', 'The employee and the manager'],
      ['HR asks a question / the employee answers', 'The employee / all HR users'],
      [
        'Recruiter assigned; positions cancelled; completed',
        'The recruiter; the employee and the manager',
      ],
    ],
  ),
  gap(),
  note(
    'Emails are prepared and stored by the system today. **Sending them** is a later step (Level 11).',
  ),
];

const referrals = [
  h1('4. Employee referrals (Module 3)'),
  p(
    'Employees can recommend people they know, either for a published vacancy or as a general recommendation.',
  ),
  flow(['Employee refers', 'HR reviews', 'Shortlisted', 'Interview', 'Selected', 'Joined']),
  h2('4.1 The employee'),
  ...steps([
    'Open **Open opportunities** to see published vacancies, or choose a general recommendation.',
    'Fill in the person’s details, preferred locations and skills, attach their **resume** (PDF or Word, up to 10 MB) and confirm the consent statement.',
    'If the employee has referred the same person before, the system warns them and they may confirm. It never reveals other people’s referrals or candidates.',
    'In **My referrals**, the employee sees the status and date only, never HR’s notes.',
  ]),
  h2('4.2 HR'),
  ...steps([
    'In **Manage referrals**, HR opens a referral, sees possible duplicates and downloads the resume.',
    'HR moves it **one step at a time**: Submitted → Under HR review → Shortlisted → Interview → Selected → Joined. From any open status it can be marked **Not selected** (reason required) or **Withdrawn**. Closed referrals cannot be reopened.',
    'HR may add **internal notes** (never shown to the employee) and link a general recommendation to an approved, recruiting requisition.',
    'When the referral is under review or later and linked to such a requisition, HR can **add the person to recruitment**: this creates a candidate (CAN number) on that requisition, keeping the referrer on record. If a candidate with the same phone or email exists, HR uses that candidate or confirms it is someone else.',
  ]),
  note('An HR user cannot handle a referral they submitted themselves; another HR user must.'),
];

const imports = [
  h1('5. Old recruitment data (Module 2)'),
  p(
    'HR can bring in candidate records from the old Excel sheets (35 columns: date, name, source, recruiter, phone, email, salaries, interviews, final decision and so on). Nothing becomes a candidate until HR has checked the file and then verified each row.',
  ),
  flow(['Upload', 'Check', 'Confirm', 'Verify', 'Candidate']),
  h2('5.1 Importing a file (Recruitment data → Imports)'),
  ...steps([
    '**Upload** an Excel (.xlsx) or CSV file. Old .xls files, files with macros and password-protected files are refused. The original file is kept and can be downloaded; if the same file was uploaded before, the page warns.',
    '**Choose the columns:** which sheet, which row has the headings, whether salaries are **per month** or per year, and what each column means. The system suggests from the headings; HR decides.',
    '**Words that are in no list:** where the file says, for example, “Job fair” as a source, HR picks the matching option (such as Walk-in) or leaves it empty. The choice is remembered for the next file.',
    '**Check the rows:** rows are grouped as Must be fixed, Possible duplicates, Please look, Ready and Left out. HR opens a row to **correct** values (the original row is kept as it was) and to decide: **new person**, **link** to an existing candidate, or **leave out**.',
    '**Confirm** the import, or cancel it. Confirming is held, with the reason shown, while a row must still be fixed or a possible duplicate has no decision. After confirming, the rows wait for verification; still no candidate is created.',
  ]),
  p(
    'Dates in the files are read **day first** (25-11-2024). Salaries are plain numbers (20000) and stored as written, with their period, never converted.',
  ),
  h2('5.2 Verifying rows (Recruitment data → Verification)'),
  p(
    'The menu shows how many rows are waiting. HR opens a row, sees what the file says, any problems and anyone who may be the same person, and decides:',
  ),
  table(
    [2200, W - 2200],
    [
      ['Decision', 'What happens'],
      [
        'Approve',
        'A **new candidate** (CAN number) is created with the old application and what the file says about screening, interviews, follow-up and joining. If someone has the same phone or email, HR must tick “this is a different person”.',
      ],
      [
        'Link',
        'The old application is added to an **existing candidate**. HR may fill that candidate’s **empty** fields from the row; what the candidate already has is never changed.',
      ],
      ['Reject', 'No candidate. The row is kept with HR’s **reason**.'],
    ],
  ),
  gap(),
  p(
    'HR can also approve or reject **several rows at once**. Each row is decided on its own; rows that cannot be decided that way (possible duplicates or rows with problems) are listed and stay waiting. A row with problems can be corrected on its import page while it waits. The person who uploaded a file may also verify it.',
  ),
  note(
    'Old data never fills a vacancy: an old “joined” is history only. Missing facts stay missing: an unknown date stays unknown and an empty decision reads “Not recorded (old data)”.',
  ),
  h2('5.3 Lists managed by HR and Admin'),
  p(
    'Sources (for example LinkedIn, WhatsApp, Indeed, Facebook, Walk-in), Domains (Sales, Engineering, Finance, Human Resources, Operations) and Designations (Executive, Senior Executive, Manager, Senior Manager, Director) are dropdown lists. HR and Admin can add, rename, hide and reorder options (Settings → Lists). Hidden options stay on old records.',
  ),
];

const rules = [
  h1('6. Rules that apply everywhere'),
  table(
    [2600, W - 2600],
    [
      ['Rule', 'What it means for users'],
      [
        'Two people at once',
        'If someone else changed a record after you opened it, your action is refused with “changed by someone else, please reload”, and nothing is saved twice.',
      ],
      [
        'Nothing is lost',
        'Decisions, remarks, changes and history are kept and cannot be deleted. Records are closed or deactivated, never erased.',
      ],
      [
        'Everything is recorded',
        'Sign-ins, refused attempts, decisions and downloads are written to the audit log, which Admin can view.',
      ],
      [
        'Reasons are required',
        'Rejecting, asking for changes, cancelling, putting on hold and rejecting imported rows always need a reason.',
      ],
      ['No self-approval', 'HR cannot decide their own requisition or handle their own referral.'],
      [
        'Confidential data',
        'Salaries, interview feedback and HR notes are shown only to HR. Employees see the status of their own items only.',
      ],
      [
        'Files',
        'Resumes and imported files are checked by their content (not their name) and stored outside the program folder.',
      ],
    ],
  ),
];

const glossary = [
  h1('7. Words used in the system'),
  table(
    [2600, W - 2600],
    [
      ['Word', 'Meaning'],
      ['Requisition', 'A request to hire for a role (HR-… number).'],
      [
        'Round',
        'One pass of a requisition through a manager or HR; a new round starts after changes or an answer.',
      ],
      ['Publish', 'Make an approved vacancy visible to employees for referrals.'],
      ['Referral', 'A person recommended by an employee (REF-… number).'],
      [
        'Candidate',
        'A person in recruitment (CAN-… number), from a referral, an imported row or (later) HR.',
      ],
      ['Import', 'One uploaded old file and its rows.'],
      ['Possible duplicate', 'Someone with the same phone number or email already exists.'],
      ['Verification', 'HR’s final check of an imported row: approve, link or reject.'],
    ],
  ),
];

const next = [
  h1('8. Not built yet'),
  p('The following parts are planned and will be described here when they are built:'),
  bullet(
    '**Candidate search and candidate pages** (Module 2 steps D7–D9): find candidates, see one candidate’s history, summary tiles, and an HR-only export without salaries.',
  ),
  bullet(
    '**Sending emails** (Level 11): the emails listed in section 3.3 are prepared but not yet sent.',
  ),
  bullet(
    '**Admin screens:** users, roles, reporting managers, lists, settings, email templates and the audit log.',
  ),
  bullet(
    '**Adding users from Microsoft Entra** (proposed): bring employees, their department, job title and manager straight from the company Microsoft directory instead of a setup script.',
  ),
  bullet('**Reports**, and the security review and move to the live server.'),
];

// ---------- document ----------
const header = new Header({
  children: [
    new Paragraph({
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: TEAL, space: 4 } },
      children: [
        new ImageRun({
          type: 'png',
          data: readFileSync(LOGO),
          transformation: { width: 90, height: 26 },
          altText: {
            title: 'ITCG logo',
            description: 'ITCG Solutions logo',
            name: 'itcg-logo-small',
          },
        }),
        run('    HR Recruitment Management System · System workflow', {
          size: 16,
          color: '666666',
        }),
      ],
    }),
  ],
});
const footer = new Footer({
  children: [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [
        run(`ITCG Solutions Pvt Ltd · Internal · Version ${VERSION} · Page `, {
          size: 16,
          color: '666666',
        }),
        new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: '666666' }),
      ],
    }),
  ],
});
const heading = (size, color, before, after) => ({
  run: { font: FONT, size, bold: true, color },
  paragraph: { spacing: { before, after }, keepNext: true, keepLines: true },
});

const doc = new Document({
  creator: 'ITCG Solutions Pvt Ltd',
  title: 'HR Recruitment Management System: System workflow',
  description: 'How the system works: users, workflows and rules',
  features: { updateFields: true },
  styles: {
    default: {
      document: { run: { font: FONT, size: 22 } },
      heading1: heading(32, NAVY, 360, 160),
      heading2: heading(26, NAVY, 280, 120),
      heading3: heading(23, TEAL, 200, 100),
    },
  },
  numbering: {
    config: [
      {
        reference: 'bullets',
        levels: [
          {
            level: 0,
            format: LevelFormat.BULLET,
            text: '•',
            alignment: AlignmentType.LEFT,
            style: { paragraph: { indent: { left: 540, hanging: 270 } } },
          },
        ],
      },
      {
        reference: 'steps',
        levels: [
          {
            level: 0,
            format: LevelFormat.DECIMAL,
            text: '%1.',
            alignment: AlignmentType.LEFT,
            style: { paragraph: { indent: { left: 540, hanging: 360 } } },
          },
        ],
      },
    ],
  },
  sections: [
    {
      properties: {
        page: {
          size: { width: PAGE_W, height: 16838 },
          margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
        },
      },
      children: cover,
    },
    {
      properties: {
        page: {
          size: { width: PAGE_W, height: 16838 },
          margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
        },
      },
      headers: { default: header },
      footers: { default: footer },
      children: [
        ...contents,
        ...intro,
        ...signIn,
        ...requisitions,
        ...referrals,
        ...imports,
        ...rules,
        ...glossary,
        ...next,
      ],
    },
  ],
});

writeFileSync(OUTPUT, await Packer.toBuffer(doc));
console.log(`[workflow] -> ${OUTPUT}`);
