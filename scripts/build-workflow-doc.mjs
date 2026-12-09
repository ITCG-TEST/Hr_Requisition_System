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

const VERSION = '1.3';
const AS_OF = '09-Dec-2026';
const BUILT_UP_TO =
  'Module 1 (Levels 1–11), Module 3 (R1–R7), Module 2 (D1–D9), candidate processing (C1–C2), admin screens (A1–A4), reports (R1), SharePoint storage (S1)';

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
      [
        'Written for',
        'Employees, managers, HR and administrators who use or approve the system; sections 9 and 10 for IT',
      ],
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
      [
        '5. Candidates and recruitment data',
        'How HR uses Recruitment data, Imports and Verification, and how they connect',
      ],
      [
        '6. Rules that apply everywhere',
        'Records, reasons, privacy and two people working at once',
      ],
      ['7. Words used in the system', 'Short meanings of the terms on the screens'],
      ['8. Not built yet', 'What is planned next'],
      ['9. Microsoft sign-in (for IT)', 'How sign-in works, its settings, files and status'],
      [
        '10. SharePoint storage (for IT)',
        'How documents reach SharePoint, its permissions, settings, files and status',
      ],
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
        'One list of every candidate (added by HR, from referrals, or from old Excel files after checking and verification), and the recording of each recruitment step.',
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
        'Manage users, lists, settings and email templates; view the audit log.',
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
    'Emails are sent automatically from the company mailbox. Their wording is in Settings → Email templates (plain text).',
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
  h2('4.3 Referral timeline (HR and Admin)'),
  p(
    '**Referral timeline** shows, for every referral, the date it was **applied** (submitted), the date it reached each stage (HR review, Shortlisted, Interview, Selected), the date it **closed** with the result (**Hired**, Not selected or Withdrawn) and how many days it took, or how long it has been open. Filters: open or closed, result, closed between two dates. The same dates are shown at the top of each referral’s page.',
  ),
  p(
    'HR can export the list to Excel (recorded). **Admin** sees the timeline read-only: no phone, email, resume or notes, no links to the referral and no export.',
  ),
];

const imports = [
  h1('5. Candidates and recruitment data (Module 2): how HR works'),
  p(
    'This section explains the HR menu group **Recruitment data**: its screens **Recruitment data**, **Imports** and **Verification**, how they connect, and how HR uses them day to day. Only HR uses these screens; managers, employees and Admin never see candidates.',
  ),
  h2('5.1 The big picture: one list of people, three ways in'),
  p(
    'Every person HR has ever considered is kept **once**, as a **candidate** with a CAN number (CAN-2026-0001). Each time that person is considered for a job, the candidate gets an **application**. The screen **Recruitment data** shows all candidates together, wherever they came from. A person reaches it in one of three ways:',
  ),
  table(
    [2000, 3300, 3726],
    [
      ['Way in', 'Where HR starts', 'Shown in “Came from” as'],
      [
        'A new CV',
        '**Recruitment data → Add candidate** (from LinkedIn, Indeed, a walk-in, an email …)',
        '**Added by HR**',
      ],
      [
        'An employee referral',
        '**Manage referrals** → open the referral → **Add to recruitment** (section 4.2)',
        '**Referral**',
      ],
      [
        'The old Excel sheets',
        '**Imports** (upload and check the file) → **Verification** (approve each row)',
        '**Old data**',
      ],
    ],
  ),
  gap(),
  p(
    'The first two ways create the candidate at once. Old data goes through two checks first, because old files contain mistakes and repeats:',
  ),
  flow(['Imports', 'Verification', 'Recruitment data']),
  table(
    [2000, 3700, 3326],
    [
      ['Screen', 'What HR does there', 'What comes out'],
      [
        'Imports',
        'Uploads an old file, says what each column means, corrects rows, leaves out junk, decides about repeats, then **confirms** the file.',
        'Rows that **wait for verification**. Still no candidate.',
      ],
      [
        'Verification',
        'Looks at each waiting row and decides: **Approve** (new person), **Link** (a person already on the list) or **Reject**.',
        'Approved rows become **candidates**; linked rows become an extra application of an existing candidate.',
      ],
      [
        'Recruitment data',
        'Searches and filters all candidates, opens one, records the recruitment steps, exports to Excel.',
        'The complete history of every person, and the data the Reports count.',
      ],
    ],
  ),
  gap(),
  note(
    '**Why two checks?** Imports is about the **file** (is it read correctly, is each row clean). Verification is about the **person** (is this someone new or someone we already have). Splitting them lets HR clean a 1,500-row file in a few sittings, then verify people at their own pace, and nothing reaches the candidate list by accident.',
  ),
  gap(),
  h2('5.2 The six numbers at the top of Recruitment data'),
  table(
    [2600, W - 2600],
    [
      ['Number', 'What it counts'],
      ['All candidates', 'Every person on the list, from any of the three ways in.'],
      ['New records', 'Candidates added by HR or brought in from referrals (not from old files).'],
      ['From old data', 'Candidates created from old-file rows in Verification.'],
      [
        'Waiting for verification',
        'Rows of **confirmed** imports that HR has not yet approved, linked or rejected; the same number is shown beside **Verification** in the menu. Rows of files still being checked in Imports, and rows left out, are not counted.',
      ],
      ['Verified', 'Old-file rows approved as a new person.'],
      ['Linked as duplicates', 'Old-file rows added to a person who was already on the list.'],
    ],
  ),
  gap(),
  p(
    '“Verified” and “Linked as duplicates” count **rows**, “From old data” counts **people**: when three rows of a file are the same person, there is one candidate (from old data), one verified row and two linked rows. When HR works through Verification, “Waiting for verification” goes down and the other numbers go up.',
  ),
  h2('5.3 Imports: bringing in an old file (Recruitment data → Imports)'),
  p(
    'The old sheets have 35 columns: date, name, source, recruiter, phone, email, salaries, interviews, final decision and so on. The Imports list shows every file with its status, number of rows, problems and how far verification has gone.',
  ),
  ...steps([
    '**Upload** an Excel (.xlsx) or CSV file. Old .xls files, files with macros and password-protected files are refused. The original file is kept and can be downloaded; if the same file was uploaded before, the page warns.',
    '**Choose the columns:** which sheet, which row has the headings, whether salaries are **per month** or per year, and what each column means. The system suggests from the headings; HR decides.',
    '**Words that are in no list:** where the file says, for example, “Job fair” as a source, HR picks the matching option (such as Walk-in) or leaves it empty. The choice is remembered for the next file.',
    '**Check the rows:** rows are grouped in tabs: **Must be fixed**, **Possible duplicates**, **Please look**, **Ready** and **Left out**. HR opens a row to **correct** values (the original row is kept as it was) and to decide: **new person**, **same as** an existing candidate or another row, or **leave out**.',
    '**Choose many rows at once:** tick rows, the whole page, or “all rows in this tab”, then **Leave out** (or, on Left out, **Bring back**). The system asks first.',
    '**Tidy up this file** (large files): one click marks the repeats inside the file (the same phone or email on several rows) as one person; one column at a time, values that cannot be read can be emptied.',
    '**Confirm** the import, or cancel it. Confirming is held, with the reason shown, while a row must still be fixed or a possible duplicate has no decision. After confirming, the file page says how many rows wait and offers **Verify these rows**, which opens Verification for this file only.',
  ]),
  p(
    'Dates are read **day first** (25-11-2024). Salaries are stored as written (20000), with their period, never converted. Common ways of writing are understood, always with a **Please look** note and the original kept: **20k**, **5 lpa**, **Fresher** or **NA**, ranges like **20-25k** (left empty), **3 years**, **12th March**, **60 days negotiable**, and two phone numbers in one cell (the first is used).',
  ),
  h2('5.4 Verification: deciding about each person (Recruitment data → Verification)'),
  p(
    'Verification lists the waiting rows of all confirmed files (or of one file, when opened from it), with filters for the file and the state (Waiting, Approved, Linked, Rejected). HR opens a row and sees what the file says, any problems, and anyone already on the list with the same phone or email. Then HR decides:',
  ),
  table(
    [2000, W - 2000],
    [
      ['Decision', 'What happens'],
      [
        'Approve',
        'A **new candidate** (CAN number, “Old data”) is created with the old application and what the file says about screening, interviews, follow-up and joining. If someone has the same phone or email, HR must tick “this is a different person”.',
      ],
      [
        'Link',
        'The old application is added to the **existing candidate**. HR may fill that candidate’s **empty** fields from the row; what the candidate already has is never changed.',
      ],
      [
        'Reject',
        'No candidate. The row is kept with HR’s **reason** (for example a test row or junk).',
      ],
    ],
  ),
  gap(),
  p(
    'HR can approve or reject **several rows at once**. Each row is still decided on its own; rows that need a person’s judgement (possible duplicates, rows with problems) are listed and stay waiting. A waiting row can still be corrected on its import page. Rows that the file marked as repeats of one person are linked to the candidate made from the first of them.',
  ),
  note(
    'Old data is **history only**: an old “joined” never fills a vacancy, and old applications cannot get new steps. Missing facts stay missing: an unknown date stays unknown and an empty decision reads “Not recorded (old data)”.',
  ),
  gap(),
  h2('5.5 Recruitment data: the list of all candidates'),
  p(
    'Search by name, candidate ID, email or phone. Filters: **Came from** (Added by HR, Referral, Old data), **Source**, **Domain**, **Experience**, **Decision** (where the latest application stands), **Received from / until**, and the order. Filters stay in the page address, so Back returns to the same list and a filtered list can be bookmarked. Each row shows the person, contact details, source, experience, the date received and the latest application with its decision.',
  ),
  p(
    '**Export to Excel** (HR with the export right) downloads the filtered list without salaries; every export is recorded in the audit log.',
  ),
  h2('5.6 The candidate page: one person’s whole story'),
  p(
    'Opening a candidate shows their details, the salary (only to HR who may see salaries), every **application** (one per requisition, or one per old-file row) with its screening, interviews, follow-ups, decisions and joining, the **referrals** that named them, the **old-file rows** they came from (with a link to the import), and one **timeline** of everything.',
  ),
  p(
    'For a person already on the list who applies for another job, HR uses **Add to a requisition** (only requisitions that are approved and recruiting are offered). The same person never gets a second CAN number.',
  ),
  h2('5.7 Recording a recruitment, step by step'),
  p('On each open application (not old data) HR records what happens, with buttons for each step:'),
  table(
    [2000, W - 2000],
    [
      ['Step', 'What HR records'],
      ['Screening', 'The first look at the CV or call: result and remarks.'],
      [
        'Schedule interview',
        'Round 1, 2, …: date and time, type, and who interviews (a user, who gets an email, or the name of someone outside the company). Afterwards: **Result**, or **Reschedule** / **Cancel** until a result is recorded.',
      ],
      ['Follow-up', 'Calls and messages to the person: when, how and what was said.'],
      [
        'Decision',
        'One step at a time: In progress → Selected, On hold, Rejected or Withdrawn; Selected → Offer released; Offer released → Offer accepted or Offer declined. Rejected, On hold, Offer declined and Withdrawn need a reason. Only the decisions possible at that moment are offered.',
      ],
      [
        'Joining',
        'Only after the offer was accepted: the joining date (not in the future), or **not joining** with a reason. Joining **fills one position** of the requisition: it becomes Partly filled, or **Completed** when it was the last one, and the requester and manager get an email.',
      ],
    ],
  ),
  gap(),
  h2('5.8 How it fits together: three everyday examples'),
  p('**A CV arrives from LinkedIn for HR-2026-0009 (Software Engineer).**'),
  ...steps([
    'Recruitment data → **Add candidate**: name, phone or email, source LinkedIn, date received, requisition HR-2026-0009. If the phone or email is already on the list, the page warns and links to that person; HR uses the existing candidate instead (Add to a requisition), or confirms it is someone else.',
    'On the candidate page: **Screening** passed → **Schedule interview** round 1 → **Result** → **Decision** Selected → Offer released → Offer accepted.',
    '**Joining** on the day the person starts: HR-2026-0009 becomes Partly filled or Completed, and the Reports count the hire.',
  ]),
  p('**Moving the old Excel sheets into the system (once).**'),
  ...steps([
    '**Imports**: upload the sheet, check the columns, tidy up, fix or leave out rows, confirm. The menu now shows, for example, 1,569 beside Verification.',
    '**Verification**: approve the clean rows in groups; for each possible duplicate, decide Link or Approve; reject junk with a reason.',
    '**Recruitment data**: the people appear as “Old data”. Months later, when one of them sends a CV again, Add candidate warns that the phone or email exists, and HR adds the new application to the same person, so their old history and the new one sit together.',
  ]),
  p('**An employee refers a friend.**'),
  ...steps([
    '**Manage referrals**: HR reviews the referral and links it to a recruiting requisition.',
    '**Add to recruitment**: the friend becomes a candidate (“Referral”) on that requisition; the referrer stays on record.',
    'From then on HR records the steps on the **candidate page** as above, and moves the **referral** status itself, so the employee sees progress in My referrals (never HR’s notes).',
  ]),
  h2('5.9 Lists managed by HR and Admin'),
  p(
    'Sources (for example LinkedIn, WhatsApp, Indeed, Facebook, Walk-in), Domains and Designations are dropdown lists used by all three ways in and by the filters. HR and Admin can add, rename, hide and reorder options (Settings → Lists). Hidden options stay on old records.',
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
        'A person in recruitment (CAN-… number): added by HR, from a referral, or from an imported row.',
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
    '**Interviewers record their own feedback** (C3): today HR records the interview result for them.',
  ),
  bullet('**Reminder emails:** for approvals waiting too long and rows waiting for verification.'),
  bullet(
    '**Sign-in for real employees** (section 9): the live system is being connected to the company Microsoft tenant.',
  ),
  bullet(
    '**Adding users from Microsoft Entra** (proposed): bring employees, their department, job title and manager straight from the company Microsoft directory instead of a setup file.',
  ),
];

const entra = [
  h1('9. How Microsoft sign-in works (for IT)'),
  p(
    'People sign in with their company Microsoft account. The HR system never sees a password: Microsoft checks it, and the HR server checks Microsoft’s proof on every request.',
  ),
  flow(['Sign-in page', 'Microsoft', 'Access token', 'Server checks', 'User list']),
  h2('9.1 Step by step'),
  ...steps([
    'The sign-in page asks the server which sign-in to show: **test users** (development only, AUTH_MODE=dev) or **Microsoft** (AUTH_MODE=entra, required on the live system).',
    '**Sign in with Microsoft**: Microsoft’s official library in the browser (MSAL) sends the person to Microsoft’s sign-in page of the company tenant. Password and any second factor are typed there only. The browser uses Microsoft’s secure flow for web pages (PKCE): no secret is kept in the browser.',
    'Microsoft sends the person back to **/sign-in** with proof of sign-in; the page they wanted is restored.',
    'For every request to the HR server, the library gets a short-lived **access token** for the HR server and sends it with the request. It is renewed silently; when that is not possible, the person signs in again.',
    'The server checks every token itself: Microsoft’s signature, the tenant, that the token was made for this server, that it has not expired, and the token version. Anything else is refused.',
    'The server looks the person up in its own **user list**: by their Microsoft account ID, or the first time by email (the account ID is then remembered). Someone not in the list, or deactivated, sees “Your account is not set up in the HR system”, and the attempt is recorded.',
    'What a person may do comes from their **roles in the HR system** (Employee, Manager, HR, Admin, Super Admin), not from Microsoft.',
    '**Sign out** also signs out of Microsoft, so a shared computer is safe.',
  ]),
  h2('9.2 Settings'),
  table(
    [3100, 3326, 2600],
    [
      ['Setting', 'What it is', 'Used by'],
      ['AUTH_MODE', 'dev (test users) or entra (Microsoft)', 'Server'],
      ['VITE_ENTRA_TENANT_ID', 'The tenant (directory) ID people sign in to', 'Browser'],
      [
        'VITE_ENTRA_SPA_CLIENT_ID',
        'The web app registration (single-page application, return address …/sign-in)',
        'Browser',
      ],
      [
        'VITE_ENTRA_API_SCOPE',
        'api://<API app ID>/access_as_user: what the browser asks Microsoft for',
        'Browser',
      ],
      ['ENTRA_TENANT_ID', 'The same tenant ID, for checking tokens', 'Server'],
      [
        'ENTRA_API_CLIENT_ID, ENTRA_API_AUDIENCE',
        'The API app registration ID and api://…: only tokens made for this server are accepted',
        'Server',
      ],
    ],
  ),
  gap(),
  note(
    '**No secret is needed for sign-in.** All settings are in the .env file, which never goes to GitHub. The step-by-step registration guide for the administrator is docs/auth/ENTRA_SETUP.md.',
  ),
  h2('9.3 Files'),
  table(
    [4300, W - 4300],
    [
      ['File', 'What it does'],
      [
        'apps/web/src/auth/microsoft.ts',
        'Microsoft’s library in the browser: go to Microsoft, come back, get tokens, sign out',
      ],
      ['apps/web/src/auth/AuthProvider.tsx', 'Who is signed in; test users or Microsoft'],
      ['apps/web/src/auth/guards.tsx', 'Pages only for signed-in people with the right permission'],
      [
        'apps/web/src/lib/api.ts',
        'Adds the token to every request; back to sign-in when it is refused',
      ],
      [
        'apps/api/src/auth/entra.ts',
        'Checks Microsoft’s tokens (signature, tenant, audience, expiry)',
      ],
      [
        'apps/api/src/auth/authenticate.ts',
        'Finds the person; links the Microsoft account on first sign-in; records refusals',
      ],
      ['apps/api/src/auth/user-store.ts', 'Reads people, roles and permissions'],
      ['apps/api/src/auth/require-permission.ts', 'Checks the permission for each page and action'],
      ['apps/api/src/routes/auth.ts', 'Which sign-in to show, who am I, test users (development)'],
      ['apps/api/src/config/env.ts', 'Checks the settings when the server starts'],
      [
        'apps/api/src/admin/local-users.ts, apps/api/prisma/local-users.ts',
        'Loads the employee list, reporting managers, departments and branches from local-users.json (kept out of GitHub): pnpm users:local',
      ],
    ],
  ),
  gap(),
  h2('9.4 Status'),
  note(
    'Built and tested with a **test tenant**. The company’s employees (94 people with their reporting managers) are loaded. Before they can sign in, the sign-in settings move to the **company tenant**: register the web and API apps there (or one app for both, as in the guide), add the return address of the live site, fill the VITE_ENTRA_* and ENTRA_* settings, and set AUTH_MODE=entra.',
  ),
];

const sharepoint = [
  h1('10. How documents are stored in SharePoint (for IT)'),
  p(
    'Uploaded documents (referral resumes, old Excel files HR imports, and later candidate documents) are kept in the company’s SharePoint: site **ITCG Apps** (itcgapps) → library **Documents** → folder **HR-Recruitment-Documents**, with sub-folders such as Referrals/REF-2026-0001 and Imports/…. The folder is created by the system; nobody needs to create it.',
  ),
  flow(['Upload', 'Server checks', 'Server signs in', 'Saved in SharePoint', 'Download via HR']),
  h2('10.1 Step by step'),
  ...steps([
    'Someone uploads a file (an employee’s referral resume, or HR’s old Excel file). The browser sends it only to the HR server, never to SharePoint directly.',
    'The server checks the file by its content (PDF, Word without macros, Excel, CSV) and its size (10 MB).',
    'The server signs in to Microsoft **as its own app** with the tenant ID, client ID and secret (Microsoft’s client-credentials sign-in at login.microsoftonline.com, scope https://graph.microsoft.com/.default). The pass lasts about an hour and is reused.',
    'It saves the file through **Microsoft Graph** into HR-Recruitment-Documents/<folder>/<name>. A name is never overwritten (a second file gets _2). Files above 4 MB go in pieces; when SharePoint is busy, the server waits and tries again.',
    'The document’s record (where it is, its name, size and fingerprint) is saved in the HR database in the same step as the referral or import. If that fails, the file is removed from SharePoint again.',
    'Opening a document always goes through the HR system, which checks the permission, reads the file from SharePoint, compares it with the fingerprint saved at upload and records the download. Nobody gets a SharePoint link.',
    'SharePoint writes its own properties into Office files (Excel, Word) when they are saved. So for those files the fingerprint covers the content only (sheets, text), not the properties: any change to the content is still found. PDF and CSV files: the whole file.',
    'When the server starts, it signs in, opens the library and creates the folder if needed. If SharePoint cannot be reached, the server does not start, so a file can never end up in the wrong place.',
  ]),
  h2('10.2 Permissions in Microsoft (once, by an administrator)'),
  ...steps([
    'An **app registration** in the company tenant for the HR server (Entra admin centre → App registrations).',
    'Microsoft Graph **application** permission **Sites.Selected**, with admin consent (API permissions → Add a permission).',
    'Give that app **write** access to the **itcgapps** site. The Azure portal has no button for this; a SharePoint administrator runs one command, either PnP PowerShell (Grant-PnPAzureADAppSitePermission with -Permissions Write and the site address) or Microsoft Graph (POST /sites/<site ID>/permissions with the role write and the app’s ID).',
    'Create a **client secret** (Certificates & secrets) and put its value into the .env file on the server. It is never sent by email or chat and never goes to GitHub.',
  ]),
  note(
    '**Sites.Selected on its own gives access to no site at all.** Until step 3 is done, SharePoint answers “access denied”. Write access is for the whole site; the HR system itself only ever writes inside HR-Recruitment-Documents.',
  ),
  h2('10.3 Settings'),
  table(
    [3300, W - 3300],
    [
      ['Setting', 'What it is'],
      ['STORAGE_PROVIDER', 'local (this computer, development) or sharepoint'],
      ['SHAREPOINT_TENANT_ID', 'The company tenant (it may differ from the sign-in tenant)'],
      ['SHAREPOINT_CLIENT_ID', 'The server’s app registration'],
      ['SHAREPOINT_CLIENT_SECRET', 'Its secret value: the only secret, in .env only'],
      ['SHAREPOINT_SITE_ID', 'The itcgapps site: <host>,<site collection ID>,<web ID>'],
      ['SHAREPOINT_DRIVE_ID', 'Empty: the site’s main library, Documents'],
      ['SHAREPOINT_ROOT_FOLDER', 'HR-Recruitment-Documents'],
    ],
  ),
  gap(),
  h2('10.4 Files'),
  table(
    [4300, W - 4300],
    [
      ['File', 'What it does'],
      [
        'apps/api/src/storage/sharepoint.ts',
        'The SharePoint connection: sign-in, upload (in pieces above 4 MB), never overwrite, read, delete, retries, the start-up check',
      ],
      [
        'apps/api/src/storage/storage.ts',
        'The common storage interface, the local-folder version for development, and file names (name_designation)',
      ],
      ['apps/api/src/index.ts', 'Chooses the storage when the server starts and checks SharePoint'],
      ['apps/api/src/config/env.ts', 'The storage settings and what is missing'],
      [
        'apps/api/src/storage/resume-upload.ts, import-upload.ts',
        'Receive uploads and check type and size',
      ],
      [
        'apps/api/src/referrals/referral-service.ts, apps/api/src/imports/import-service.ts',
        'Save the file and its record together',
      ],
      [
        'apps/api/src/referrals/hr-referral-service.ts',
        'Resume download through the HR system (recorded)',
      ],
      [
        'apps/api/src/storage/move-documents.ts, apps/api/prisma/move-to-sharepoint.ts',
        'Moves files kept on this computer to SharePoint once: pnpm storage:move-to-sharepoint (add --go to move)',
      ],
      ['.env.example', 'The names of all settings, without values'],
      ['apps/api/test/storage/…', 'Tests against a fake SharePoint'],
    ],
  ),
  gap(),
  h2('10.5 Status'),
  note(
    '**Switched on since 03-Dec-2026** (STORAGE_PROVIDER=sharepoint): the live test passed and the files kept on this computer were moved (10 documents). On 04-Dec the fingerprints of the Office files moved earlier were checked and repaired with `pnpm storage:check-fingerprints --go` (only where the copy kept at the move proved the content unchanged).',
  ),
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
        ...entra,
        ...sharepoint,
      ],
    },
  ],
});

writeFileSync(OUTPUT, await Packer.toBuffer(doc));
console.log(`[workflow] -> ${OUTPUT}`);
