/** D5 — the import screens (fake server; made-up people). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type {
  CurrentUser,
  ImportBatch,
  ImportColumns,
  ImportRow,
  ImportRowDetail,
  WordField,
  WordOption,
} from '@hr/shared';
import { baseHandlers, devEmployee, fail, fakeApi, ok, renderApp } from '../test/render-app';

type Handlers = Parameters<typeof fakeApi>[0];
const hr: CurrentUser = {
  ...devEmployee,
  fullName: 'Dev HR',
  permissions: [
    ...devEmployee.permissions,
    'import.manage',
    'candidate.manage',
    'candidate.view_confidential',
  ],
};
const ID = '11111111-aaaa-4111-8111-111111111111';
const ROW = '22222222-aaaa-4111-8111-111111111111';
const CAN = '33333333-aaaa-4111-8111-111111111111';
const SOURCE = '44444444-aaaa-4111-8111-111111111111';

const batch = (extra: Partial<ImportBatch> = {}): ImportBatch => ({
  id: ID,
  version: 1,
  fileName: 'old data.xlsx',
  sizeBytes: 2048,
  status: 'UPLOADED',
  uploadedBy: 'Dev HR',
  uploadedAt: '2026-11-30T05:00:00.000Z',
  sheet: null,
  headerRow: null,
  totalRows: 0,
  validRows: 0,
  errorRows: 0,
  duplicateRows: 0,
  reviewRows: 0,
  skippedRows: 0,
  openDuplicates: 0,
  repeats: { people: 0, rows: 0, open: 0 },
  errorFields: {},
  importedRows: 0,
  confirmedBy: null,
  confirmedAt: null,
  cancelReason: null,
  mapping: null,
  verification: { PENDING: 0, APPROVED: 0, DUPLICATE_LINKED: 0, REJECTED: 0 },
  sameFileAs: [],
  ...extra,
});
const mapping: NonNullable<ImportBatch['mapping']> = {
  sheet: 'Candidates',
  headerRow: 1,
  columns: { '0': 'fullName', '1': 'phone', '2': 'source' },
  salaryPeriod: 'MONTH',
  words: {},
  unknownWords: [],
};
const checked = (extra: Partial<ImportBatch> = {}) =>
  batch({
    status: 'VALIDATED',
    version: 2,
    sheet: 'Candidates',
    headerRow: 1,
    totalRows: 2,
    validRows: 1,
    errorRows: 1,
    duplicateRows: 1,
    mapping,
    ...extra,
  });
const columns: ImportColumns = {
  sheets: [
    { name: 'Candidates', rows: 3 },
    { name: 'Notes', rows: 1 },
  ],
  sheet: 'Candidates',
  headerRow: 1,
  columns: [
    {
      index: 0,
      letter: 'A',
      header: 'Candidate Name',
      samples: ['Made Up'],
      suggested: 'fullName',
    },
    { index: 1, letter: 'B', header: 'Phone', samples: ['9876500001'], suggested: 'phone' },
    { index: 2, letter: 'C', header: 'Remarks', samples: ['x'], suggested: null },
  ],
  firstRows: [],
};
const row = (extra: Partial<ImportRowDetail> = {}): ImportRowDetail => ({
  id: ROW,
  rowNumber: 2,
  version: 1,
  source: [
    { column: 'A', header: 'Candidate Name', value: 'Made Up' },
    { column: 'B', header: 'Phone', value: 'abc' },
  ],
  mapped: {
    fullName: 'Made Up',
    phone: null,
    email: null,
  } as ImportRowDetail['mapped'],
  issues: [{ field: 'phone', severity: 'error', message: 'Not one phone number (“abc”)' }],
  possibleDuplicate: true,
  action: 'CREATE',
  linkCandidate: null,
  corrections: {},
  decided: false,
  sameAs: null,
  verification: { status: 'PENDING', by: null, at: null, remarks: null, candidate: null },
  matches: [
    {
      kind: 'candidate',
      id: CAN,
      reference: 'CAN-2026-0001',
      name: 'Existing Person',
      phone: '9876500001',
      email: null,
      status: null,
      matchedOn: ['phone'],
    },
  ],
  ...extra,
});
const options: Record<WordField, WordOption[]> = {
  source: [{ value: SOURCE, label: 'LinkedIn' }],
  domain: [],
  experienceBand: [],
  screening: [],
  interviewResult: [],
  finalDecision: [],
};

function open(path: string, handlers: Handlers = {}) {
  const api = fakeApi({
    ...baseHandlers(hr),
    'GET /imports/options': () => ok(options),
    [`GET /imports/${ID}/columns`]: () => ok(columns),
    [`GET /imports/${ID}/rows`]: () => ok({ items: [row()], total: 1, page: 1, pageSize: 50 }),
    [`GET /imports/${ID}/rows/${ROW}`]: () => ok(row()),
    ...handlers,
  });
  const { router } = renderApp(path, { signedInAs: 'DEV-0002' });
  const sent = (method = 'PUT') =>
    api.calls.filter((c) => c.method === method).map((c) => ({ path: c.path, body: c.body }));
  return { api, router, sent, user: userEvent.setup() };
}

// ---------------------------------------------------------------------------
describe('who sees it', () => {
  it('HR has "Imports" in the menu', async () => {
    open('/imports', { 'GET /imports': () => ok({ items: [], total: 0, page: 1, pageSize: 20 }) });
    expect(await screen.findByRole('link', { name: 'Imports' })).toBeInTheDocument();
    expect(await screen.findByText('No file has been imported yet.')).toBeInTheDocument();
  });

  it.each(['/imports', `/imports/${ID}`])(
    'an employee: no menu item; %s asks the server for nothing',
    async (path) => {
      const api = fakeApi(baseHandlers());
      renderApp(path, { signedInAs: 'DEV-0004' });
      await screen.findByRole('navigation', { name: 'Main menu' });
      expect(screen.queryByRole('link', { name: 'Imports' })).toBeNull();
      expect(api.calls.some((c) => c.path.startsWith('/imports'))).toBe(false);
    },
  );
});

// ---------------------------------------------------------------------------
describe('upload and history', () => {
  it('shows each import with its status and numbers', async () => {
    open('/imports', {
      'GET /imports': () =>
        ok({
          items: [
            batch({
              status: 'IMPORTED',
              importedRows: 3,
              totalRows: 4,
              skippedRows: 1,
              verification: { PENDING: 2, APPROVED: 1, DUPLICATE_LINKED: 0, REJECTED: 0 },
            }),
          ],
          total: 1,
          page: 1,
          pageSize: 20,
        }),
    });
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('link', { name: 'old data.xlsx' })).toHaveAttribute(
      'href',
      `/imports/${ID}`,
    );
    expect(table).toHaveTextContent('Confirmed');
    expect(table).toHaveTextContent('1 left out');
    expect(table).toHaveTextContent('2 waiting · 1 done · 0 rejected');
  });

  it('refuses another kind of file without uploading it', async () => {
    const { user, sent } = open('/imports', {
      'GET /imports': () => ok({ items: [], total: 0, page: 1, pageSize: 20 }),
    });
    const input = await screen.findByLabelText('Excel or CSV file');
    const picker = userEvent.setup({ applyAccept: false });
    await picker.upload(input, new File(['x'], 'cv.pdf', { type: 'application/pdf' }));
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText(/Excel \(\.xlsx\) or CSV/)).toBeInTheDocument();
    expect(sent('POST')).toEqual([]);
  });

  it('uploads and opens the new import; a refusal from the server is shown at the field', async () => {
    let n = 0;
    const { user, router, api } = open('/imports', {
      'GET /imports': () => ok({ items: [], total: 0, page: 1, pageSize: 20 }),
      'POST /imports': () =>
        ++n === 1
          ? fail(400, 'VALIDATION_ERROR', 'Invalid', [
              {
                path: 'file',
                message: 'Excel files with macros are not accepted. Save it as .xlsx',
              },
            ])
          : { status: 201, body: { data: batch() } },
      [`GET /imports/${ID}`]: () => ok(batch()),
    });
    const input = await screen.findByLabelText('Excel or CSV file');
    await user.upload(input, new File(['x'], 'old.xlsx'));
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText(/macros are not accepted/)).toBeInTheDocument();
    // Another file clears the message.
    await user.upload(input, new File(['y'], 'fixed.xlsx'));
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/imports/${ID}`));
    const posted = api.calls.filter((c) => c.method === 'POST').at(-1)!.body as FormData;
    expect((posted.get('file') as File).name).toBe('fixed.xlsx');
  });
});

// ---------------------------------------------------------------------------
describe('choosing the columns', () => {
  it('suggestions are filled in; HR changes one; the rows are checked with the choices', async () => {
    const { user, sent } = open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () => ok(batch()),
      [`PUT /imports/${ID}/mapping`]: () =>
        ok({ batch: checked(), reviewRows: 0, unknownWords: [], options }),
    });
    const c = await screen.findByLabelText('Column C (Remarks) becomes');
    expect(screen.getByLabelText('Column A (Candidate Name) becomes')).toHaveValue('fullName');
    expect(c).toHaveValue('');
    await user.selectOptions(c, 'screeningRemarks');
    await user.selectOptions(screen.getByLabelText('Salaries in this file are'), 'YEAR');
    await user.click(screen.getByRole('button', { name: 'Check the rows' }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toEqual({
      path: `/imports/${ID}/mapping`,
      body: {
        version: 1,
        sheet: 'Candidates',
        headerRow: 1,
        columns: { '0': 'fullName', '1': 'phone', '2': 'screeningRemarks' },
        salaryPeriod: 'YEAR',
        words: {},
        discardRowChanges: false,
      },
    });
  });

  it('the name column is needed, and a field only once; nothing is sent', async () => {
    const { user, sent } = open(`/imports/${ID}`, { [`GET /imports/${ID}`]: () => ok(batch()) });
    const a = await screen.findByLabelText('Column A (Candidate Name) becomes');
    await user.selectOptions(a, '');
    await user.click(screen.getByRole('button', { name: 'Check the rows' }));
    expect(
      await screen.findByText('Choose the column with the candidate name'),
    ).toBeInTheDocument();
    await user.selectOptions(a, 'phone');
    await user.click(screen.getByRole('button', { name: 'Check the rows' }));
    expect(await screen.findByText(/chosen for more than one column/)).toBeInTheDocument();
    expect(sent()).toEqual([]);
  });

  it('another sheet is read again', async () => {
    const { user, api } = open(`/imports/${ID}`, { [`GET /imports/${ID}`]: () => ok(batch()) });
    await user.selectOptions(await screen.findByLabelText('Sheet'), 'Notes');
    await waitFor(() =>
      expect(api.calls.some((c) => c.path.endsWith('/columns') && c.method === 'GET')).toBe(true),
    );
  });

  it('corrections would be lost: asks first, then sends "throw away"', async () => {
    let n = 0;
    const { user, sent } = open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () => ok(checked()),
      [`PUT /imports/${ID}/mapping`]: () =>
        ++n === 1
          ? fail(
              409,
              'CONFLICT',
              '1 row was corrected or decided on. Checking again throws that away.',
            )
          : ok({ batch: checked(), reviewRows: 0, unknownWords: [], options }),
    });
    await user.click(await screen.findByRole('button', { name: 'change the columns' }));
    await user.click(await screen.findByRole('button', { name: 'Check the rows' }));
    await user.click(
      await screen.findByRole('button', { name: 'Check again and throw that away' }),
    );
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent().map((s) => (s.body as { discardRowChanges: boolean }).discardRowChanges)).toEqual(
      [false, true],
    );
  });
});

// ---------------------------------------------------------------------------
describe('words in no list', () => {
  it('an earlier choice is filled in; HR chooses; every row is checked again with the words', async () => {
    const words = {
      ...mapping,
      unknownWords: [
        { field: 'source' as const, word: 'Job fair', rows: 3 },
        { field: 'source' as const, word: 'Walk in', rows: 1, remembered: SOURCE },
      ],
    };
    const { user, sent } = open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () => ok(checked({ mapping: words })),
      [`PUT /imports/${ID}/mapping`]: () =>
        ok({ batch: checked(), reviewRows: 0, unknownWords: [], options }),
    });
    expect(await screen.findByLabelText('What “Walk in” means (Source)')).toHaveValue(SOURCE);
    await screen.findByRole('option', { name: 'LinkedIn', selected: true });
    await user.selectOptions(
      screen.getByLabelText('What “Job fair” means (Source)'),
      'Leave it empty',
    );
    await user.click(screen.getByRole('button', { name: 'Use 2 choices and check again' }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect((sent()[0]!.body as { words: unknown }).words).toEqual({
      source: { 'Job fair': null, 'Walk in': SOURCE },
    });
  });
});

// ---------------------------------------------------------------------------
describe('rows', () => {
  it('starts with the rows that must be fixed; a row opens with its problems and possible duplicates', async () => {
    const { user, api } = open(`/imports/${ID}`, { [`GET /imports/${ID}`]: () => ok(checked()) });
    expect(
      await screen.findByRole('button', { name: 'Must be fixed (1)', pressed: true }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(api.calls.some((c) => c.path.endsWith('/rows') && c.method === 'GET')).toBe(true),
    );
    await user.click(await screen.findByRole('button', { name: 'Open row 2' }));
    expect(await screen.findByRole('heading', { name: 'Row 2: Made Up' })).toBeInTheDocument();
    const panel = screen.getByRole('region', { name: 'Row details' });
    expect(within(panel).getByText(/Not one phone number/)).toBeInTheDocument();
    expect(screen.getByText(/Candidate CAN-2026-0001: Existing Person/)).toBeInTheDocument();
    expect(screen.getByText('Same phone number')).toBeInTheDocument();
  });

  it('a correction is sent with the version; the original is shown beside it', async () => {
    const { user, sent } = open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () => ok(checked()),
      [`PATCH /imports/${ID}/rows/${ROW}`]: () =>
        ok(row({ version: 2, issues: [], corrections: { phone: '9876500009' } })),
    });
    await user.click(await screen.findByRole('button', { name: 'Open row 2' }));
    const phone = await screen.findByLabelText('Phone');
    expect(screen.getByText('In the file: abc')).toBeInTheDocument();
    await user.clear(phone);
    await user.type(phone, '9876500009');
    await user.selectOptions(screen.getByLabelText('Correct another field'), 'email');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.type(screen.getByLabelText('Email'), 'made.up@example.com');
    await user.click(screen.getByRole('button', { name: 'Save corrections' }));
    await waitFor(() => expect(sent('PATCH')).toHaveLength(1));
    expect(sent('PATCH')[0]!.body).toEqual({
      version: 1,
      corrections: { phone: '9876500009', email: 'made.up@example.com' },
    });
    expect(await screen.findByText('No problems')).toBeInTheDocument();
  });

  it('decide: link to the matching candidate, a new person, or leave out', async () => {
    const { user, sent } = open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () => ok(checked()),
      [`PATCH /imports/${ID}/rows/${ROW}`]: ({ body }) => {
        const action = (body as { action: ImportRow['action'] }).action;
        return ok(
          row({
            version: 2,
            action,
            decided: true,
            ...(action === 'LINK'
              ? {
                  linkCandidate: {
                    id: CAN,
                    candidateNo: 'CAN-2026-0001',
                    fullName: 'Existing Person',
                  },
                }
              : {}),
          }),
        );
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Open row 2' }));
    await user.click(
      await screen.findByRole('button', { name: 'Link to candidate CAN-2026-0001' }),
    );
    expect(await screen.findByText('Link to CAN-2026-0001')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Linked to candidate CAN-2026-0001' }),
    ).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Leave out' }));
    await screen.findByRole('button', { name: 'Take back into the import' });
    expect(sent('PATCH').map((s) => s.body)).toEqual([
      { version: 1, action: 'LINK', linkCandidateId: CAN },
      { version: 2, action: 'SKIP' },
    ]);
  });

  it('someone else changed the row: says so and shows the latest', async () => {
    let latest = row();
    const { user } = open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () => ok(checked()),
      [`GET /imports/${ID}/rows/${ROW}`]: () => ok(latest),
      [`PATCH /imports/${ID}/rows/${ROW}`]: () => {
        latest = row({ version: 5, action: 'SKIP', decided: true });
        return fail(409, 'CONFLICT', 'This row was changed by someone else.');
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Open row 2' }));
    await user.click(await screen.findByRole('button', { name: 'Leave out' }));
    expect(
      await screen.findByRole('button', { name: 'Take back into the import' }),
    ).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
describe('confirming and cancelling', () => {
  it('cannot be confirmed while rows must be fixed', async () => {
    open(`/imports/${ID}`, { [`GET /imports/${ID}`]: () => ok(checked()) });
    expect(await screen.findByRole('button', { name: 'Confirm import' })).toBeDisabled();
    expect(screen.getByText('1 row must be fixed or left out first.')).toBeInTheDocument();
  });

  it('cannot be confirmed while possible duplicates need a choice', async () => {
    open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () => ok(checked({ errorRows: 0, validRows: 2, openDuplicates: 1 })),
    });
    expect(await screen.findByRole('button', { name: 'Confirm import' })).toBeDisabled();
    expect(screen.getByText(/Decide on 1 possible duplicate first/)).toBeInTheDocument();
  });

  it('confirm sends the version; a refusal is explained', async () => {
    const ready = checked({ errorRows: 0, validRows: 2 });
    const { user, sent } = open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () => ok(ready),
      [`POST /imports/${ID}/confirm`]: () =>
        fail(
          422,
          'BUSINESS_RULE',
          '1 row may be a person already known. Choose for each: new, link, or leave out.',
        ),
    });
    await user.click(await screen.findByRole('button', { name: 'Confirm import' }));
    expect(await screen.findByText(/may be a person already known/)).toBeInTheDocument();
    expect(sent('POST')).toEqual([{ path: `/imports/${ID}/confirm`, body: { version: 2 } }]);
  });

  it('cancel asks first, with an optional reason', async () => {
    const { user, sent } = open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () => ok(checked()),
      [`POST /imports/${ID}/cancel`]: () => ok(checked({ status: 'CANCELLED' })),
    });
    await user.click(await screen.findByRole('button', { name: 'Cancel import' }));
    await user.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(sent('POST')).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Cancel import' }));
    await user.type(screen.getByLabelText(/Why is it cancelled/), 'Wrong file');
    await user.click(screen.getByRole('button', { name: 'Yes, cancel this import' }));
    await waitFor(() =>
      expect(sent('POST')).toEqual([
        { path: `/imports/${ID}/cancel`, body: { version: 2, reason: 'Wrong file' } },
      ]),
    );
  });

  it('a confirmed import shows where its rows are in verification; no more decisions', async () => {
    open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () =>
        ok(
          checked({
            status: 'IMPORTED',
            importedRows: 2,
            verification: { PENDING: 1, APPROVED: 1, DUPLICATE_LINKED: 0, REJECTED: 0 },
          }),
        ),
    });
    expect(await screen.findByText('1 row waits for verification')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Verify these rows' })).toHaveAttribute(
      'href',
      `/verification?batch=${ID}`,
    );
    expect(screen.queryByRole('button', { name: 'Confirm import' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'change the columns' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Open row 2' }));
    await screen.findByRole('heading', { name: 'Row 2: Made Up' });
    expect(screen.queryByRole('button', { name: 'Leave out' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save corrections' })).toBeInTheDocument();
  });

  it('a cancelled import says so, with the reason', async () => {
    open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () =>
        ok(checked({ status: 'CANCELLED', cancelReason: 'Wrong file' })),
    });
    expect(await screen.findByText('This import was cancelled')).toBeInTheDocument();
    expect(screen.getByText(/Wrong file/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check the rows' })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('tidy up a large file (D5A)', () => {
  it('marks the repeats as the same person, after asking', async () => {
    const { user, sent } = open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () =>
        ok(checked({ repeats: { people: 3, rows: 7, open: 3 }, openDuplicates: 7 })),
      [`POST /imports/${ID}/same-person`]: () =>
        ok({ batch: checked({ version: 3, repeats: { people: 3, rows: 7, open: 0 } }), rows: 7 }),
    });
    const panel = await screen.findByRole('region', { name: 'Tidy up this file' });
    expect(within(panel).getByText(/3 people appear on 7 rows/)).toBeInTheDocument();
    await user.click(
      within(panel).getByRole('button', { name: 'Mark 3 groups as the same person' }),
    );
    expect(sent('POST')).toEqual([]);
    await user.click(within(panel).getByRole('button', { name: 'Yes, do it' }));
    expect(await within(panel).findByText(/7 rows marked/)).toBeInTheDocument();
    expect(sent('POST')).toEqual([{ path: `/imports/${ID}/same-person`, body: { version: 2 } }]);
  });

  it('empties what cannot be read in one column; never offers the name', async () => {
    const { user, sent } = open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () =>
        ok(checked({ errorFields: { currentSalary: 851, fullName: 9, email: 48 } })),
      [`POST /imports/${ID}/clear-field`]: () =>
        ok({ batch: checked({ version: 3, errorFields: { email: 48 } }), rows: 851 }),
    });
    const panel = await screen.findByRole('region', { name: 'Tidy up this file' });
    const column = within(panel).getByLabelText('Column');
    expect(
      within(column)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Choose…', 'Current salary (851 rows)', 'Email (48 rows)']);
    await user.selectOptions(column, 'currentSalary');
    await user.click(within(panel).getByRole('button', { name: 'Empty them' }));
    expect(
      within(panel).getByText(/Current salary will be emptied in 851 rows/),
    ).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Yes, do it' }));
    expect(await within(panel).findByText(/851 values emptied/)).toBeInTheDocument();
    expect(sent('POST')).toEqual([
      { path: `/imports/${ID}/clear-field`, body: { version: 2, field: 'currentSalary' } },
    ]);
  });

  it('is not shown when there is nothing to tidy; a marked repeat says which row it belongs to', async () => {
    open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () => ok(checked({ errorRows: 0 })),
      [`GET /imports/${ID}/rows`]: () =>
        ok({
          items: [row({ sameAs: { id: CAN, rowNumber: 7 }, decided: true, issues: [] })],
          total: 1,
          page: 1,
          pageSize: 50,
        }),
    });
    expect(await screen.findByText('Same as row 7')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Tidy up this file' })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('choose rows and leave them out together (D5B)', () => {
  const ROW2 = '55555555-aaaa-4111-8111-111111111111';
  const twoRows = (extra: Partial<ImportRowDetail> = {}) => [
    row({ issues: [], ...extra }),
    row({
      id: ROW2,
      rowNumber: 3,
      version: 4,
      mapped: { fullName: 'Second Person' } as ImportRowDetail['mapped'],
      issues: [],
      ...extra,
    }),
  ];

  it('chosen rows are left out after asking; the tab counts include "Please look"', async () => {
    const { user, sent } = open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () => ok(checked({ errorRows: 0, reviewRows: 5 })),
      [`GET /imports/${ID}/rows`]: () => ok({ items: twoRows(), total: 2, page: 1, pageSize: 50 }),
      [`POST /imports/${ID}/rows/decide`]: () =>
        ok({
          batch: checked({ errorRows: 0, version: 2, skippedRows: 2 }),
          rows: 2,
          sameAsCleared: 1,
        }),
    });
    expect(await screen.findByRole('button', { name: 'Please look (5)' })).toBeInTheDocument();
    await user.click(await screen.findByRole('checkbox', { name: 'Choose row 2 (Made Up)' }));
    await user.click(screen.getByRole('checkbox', { name: 'Choose row 3 (Second Person)' }));
    const bar = screen.getByRole('region', { name: 'Chosen rows' });
    expect(within(bar).getByText('2 rows chosen')).toBeInTheDocument();
    // Every row of the tab is on this page: no "choose all in the tab".
    expect(within(bar).queryByRole('button', { name: /Choose all rows/ })).toBeNull();
    await user.click(within(bar).getByRole('button', { name: 'Leave out chosen' }));
    expect(sent('POST')).toEqual([]);
    expect(within(bar).getByText(/Leave out 2 rows\? They are not imported/)).toBeInTheDocument();
    await user.click(within(bar).getByRole('button', { name: 'Leave out 2 rows' }));
    expect(
      await within(bar).findByText(/2 rows left out\. 1 row marked “same as”/),
    ).toBeInTheDocument();
    expect(sent('POST')).toEqual([
      {
        path: `/imports/${ID}/rows/decide`,
        body: {
          action: 'SKIP',
          rows: [
            { id: ROW, version: 1 },
            { id: ROW2, version: 4 },
          ],
        },
      },
    ]);
  });

  it('the whole tab: chosen from a full page, sent with the number HR saw', async () => {
    const { user, sent } = open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () => ok(checked({ errorRows: 0, duplicateRows: 314 })),
      [`GET /imports/${ID}/rows`]: () =>
        ok({ items: twoRows(), total: 314, page: 1, pageSize: 50 }),
      [`POST /imports/${ID}/rows/decide`]: () =>
        fail(
          409,
          'CONFLICT',
          'The rows in this tab changed since you chose them. Please reload and try again.',
        ),
    });
    await user.click(await screen.findByRole('button', { name: 'Possible duplicates (314)' }));
    await user.click(
      await screen.findByRole('checkbox', { name: 'Choose every row on this page' }),
    );
    const bar = screen.getByRole('region', { name: 'Chosen rows' });
    await user.click(
      within(bar).getByRole('button', { name: 'Choose all rows in “Possible duplicates”' }),
    );
    expect(
      within(bar).getByText('All 314 rows in “Possible duplicates” chosen'),
    ).toBeInTheDocument();
    await user.click(within(bar).getByRole('button', { name: 'Leave out all' }));
    expect(within(bar).getByText(/Tidy up → Same person/)).toBeInTheDocument();
    await user.click(within(bar).getByRole('button', { name: 'Leave out 314 rows' }));
    expect(await within(bar).findByText(/rows in this tab changed/)).toBeInTheDocument();
    expect(sent('POST')).toEqual([
      {
        path: `/imports/${ID}/rows/decide`,
        body: { action: 'SKIP', tab: { filter: 'duplicates', count: 314 } },
      },
    ]);
  });

  it('on "Left out" the chosen rows are brought back', async () => {
    const { user, sent } = open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () => ok(checked({ errorRows: 0, skippedRows: 2 })),
      [`GET /imports/${ID}/rows`]: () =>
        ok({ items: twoRows({ action: 'SKIP' }), total: 2, page: 1, pageSize: 50 }),
      [`POST /imports/${ID}/rows/decide`]: () =>
        ok({ batch: checked({ errorRows: 0 }), rows: 1, sameAsCleared: 0 }),
    });
    await user.click(await screen.findByRole('button', { name: 'Left out (2)' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Choose row 3 (Second Person)' }));
    const bar = screen.getByRole('region', { name: 'Chosen rows' });
    await user.click(within(bar).getByRole('button', { name: 'Bring back chosen' }));
    await user.click(within(bar).getByRole('button', { name: 'Bring back 1 row' }));
    expect(await within(bar).findByText('1 row brought back.')).toBeInTheDocument();
    expect(sent('POST')[0]!.body).toEqual({ action: 'CREATE', rows: [{ id: ROW2, version: 4 }] });
  });

  it('a confirmed import has no checkboxes', async () => {
    open(`/imports/${ID}`, {
      [`GET /imports/${ID}`]: () =>
        ok(
          checked({
            status: 'IMPORTED',
            errorRows: 0,
            confirmedBy: 'Dev HR',
            confirmedAt: '2026-12-01T05:00:00.000Z',
          }),
        ),
      [`GET /imports/${ID}/rows`]: () => ok({ items: twoRows(), total: 2, page: 1, pageSize: 50 }),
    });
    expect(await screen.findByRole('button', { name: 'Open row 2' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
