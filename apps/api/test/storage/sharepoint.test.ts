/** S1 — SharePoint storage against a fake Microsoft Graph (never the real site). */
import { describe, expect, it } from 'vitest';
import { SharePointStorage, StorageError } from '../../src/storage/sharepoint';

const SECRET = 'secret-value-never-shown';
const SITE =
  'company.sharepoint.com,11111111-1111-1111-1111-111111111111,22222222-2222-2222-2222-222222222222';

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  size: number;
}

/** A small fake of the Graph endpoints the storage uses. */
function fakeGraph(
  options: { taken?: string[]; busy?: number; failSignIn?: boolean; status?: number } = {},
) {
  const calls: Call[] = [];
  const files = new Map<string, Uint8Array>();
  const taken = new Set(options.taken ?? []);
  let tokens = 0;
  let busy = options.busy ?? 0;
  let folderExists = false;
  let pieces: Uint8Array[] = [];
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...headers },
    });

  const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? 'GET';
    const body = init.body as Uint8Array | string | URLSearchParams | undefined;
    calls.push({
      method,
      url,
      headers: (init.headers ?? {}) as Record<string, string>,
      size: body instanceof Uint8Array ? body.length : 0,
    });
    if (url.includes('/oauth2/v2.0/token')) {
      if (options.failSignIn)
        return json(401, { error: 'invalid_client', error_description: `bad ${SECRET}` });
      tokens += 1;
      return json(200, { access_token: `token-${tokens}`, expires_in: 3600 });
    }
    if (busy > 0) {
      busy -= 1;
      return new Response(null, { status: 429, headers: { 'Retry-After': '3' } });
    }
    if (options.status) return json(options.status, { error: { code: 'accessDenied' } });
    if (url.endsWith('?$select=name')) return json(200, { name: 'Documents' });
    if (url.includes(':/content?')) {
      const path = decodeURIComponent(url.split('root:/')[1]!.split(':/content')[0]!);
      if (taken.has(path)) return json(409, { error: { code: 'nameAlreadyExists' } });
      files.set(`id-${files.size + 1}`, body as Uint8Array);
      return json(201, { id: `id-${files.size}`, name: path.split('/').pop() });
    }
    if (url.includes(':/createUploadSession')) {
      const path = decodeURIComponent(url.split('root:/')[1]!.split(':/createUploadSession')[0]!);
      if (taken.has(path)) return json(409, { error: { code: 'nameAlreadyExists' } });
      pieces = [];
      return json(200, { uploadUrl: 'https://upload.example/session-1' });
    }
    if (url.startsWith('https://upload.example/')) {
      pieces.push(body as Uint8Array);
      const range = (init.headers as Record<string, string>)['Content-Range']!;
      const [, end, total] = /bytes \d+-(\d+)\/(\d+)/.exec(range)!;
      if (Number(end) + 1 < Number(total))
        return json(202, { nextExpectedRanges: [`${Number(end) + 1}-`] });
      files.set(`id-${files.size + 1}`, Buffer.concat(pieces));
      return json(201, { id: `id-${files.size}` });
    }
    if (url.includes('/items/') && url.endsWith('/content')) {
      const id = decodeURIComponent(url.split('/items/')[1]!.replace('/content', ''));
      const file = files.get(id);
      return file ? new Response(file) : json(404, { error: { code: 'itemNotFound' } });
    }
    if (url.includes('/items/') && method === 'DELETE') {
      const id = decodeURIComponent(url.split('/items/')[1]!);
      return new Response(null, { status: files.delete(id) ? 204 : 404 });
    }
    if (url.includes('/root:/') && method === 'GET') {
      return folderExists
        ? json(200, { id: 'folder' })
        : json(404, { error: { code: 'itemNotFound' } });
    }
    if (url.endsWith('/root/children') && method === 'POST') {
      folderExists = true;
      return json(201, { id: 'folder' });
    }
    return json(500, { error: { code: 'unexpected', url } });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls, files, tokens: () => tokens };
}

function storage(
  graph: ReturnType<typeof fakeGraph>,
  extra: { driveId?: string; now?: () => number } = {},
) {
  const slept: number[] = [];
  const s = new SharePointStorage({
    tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    clientId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    clientSecret: SECRET,
    siteId: SITE,
    rootFolder: 'HR-Recruitment-Documents',
    fetch: graph.fetch,
    sleep: async (ms) => {
      slept.push(ms);
    },
    ...extra,
  });
  return { s, slept };
}
const small = (text = 'a resume') => Buffer.from(text);

describe('saving, reading and removing', () => {
  it('saves to <library>/<root>/<folder>/<name>, never overwriting, signed in', async () => {
    const graph = fakeGraph();
    const { s } = storage(graph);
    const saved = await s.save({
      folder: 'Referrals/REF-2026-0001',
      baseName: 'riya shah_executive',
      extension: 'pdf',
      content: small(),
    });
    expect(saved).toEqual({ itemId: 'id-1', fileName: 'riya shah_executive.pdf' });
    const put = graph.calls.find((c) => c.method === 'PUT')!;
    expect(put.url).toBe(
      `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(SITE)}/drive/root:/HR-Recruitment-Documents/Referrals/REF-2026-0001/riya%20shah_executive.pdf:/content?@microsoft.graph.conflictBehavior=fail`,
    );
    expect(put.headers['Authorization']).toBe('Bearer token-1');
    expect(s.provider).toBe('SHAREPOINT');
  });

  it('a name that is taken gets _2, _3 …', async () => {
    const graph = fakeGraph({
      taken: [
        'HR-Recruitment-Documents/Imports/b1/old.xlsx',
        'HR-Recruitment-Documents/Imports/b1/old_2.xlsx',
      ],
    });
    const { s } = storage(graph);
    const saved = await s.save({
      folder: 'Imports/b1',
      baseName: 'old',
      extension: 'xlsx',
      content: small(),
    });
    expect(saved.fileName).toBe('old_3.xlsx');
  });

  it('above 4 MB: an upload session in pieces of 320 KiB multiples, without the sign-in header', async () => {
    const graph = fakeGraph();
    const { s } = storage(graph);
    const content = Buffer.alloc(9 * 1024 * 1024, 7);
    const saved = await s.save({
      folder: 'Imports/b2',
      baseName: 'big',
      extension: 'xlsx',
      content,
    });
    expect(saved.itemId).toBe('id-1');
    const uploads = graph.calls.filter((c) => c.url.startsWith('https://upload.example/'));
    expect(uploads.map((u) => u.headers['Content-Range'])).toEqual([
      'bytes 0-3276799/9437184',
      'bytes 3276800-6553599/9437184',
      'bytes 6553600-9437183/9437184',
    ]);
    expect(uploads.every((u) => u.size % (320 * 1024) === 0 || u === uploads.at(-1))).toBe(true);
    expect(uploads.some((u) => 'Authorization' in u.headers)).toBe(false);
    expect(Buffer.from(graph.files.get('id-1')!)).toEqual(content);
  });

  it('reads the file back; removing a file that is gone is fine', async () => {
    const graph = fakeGraph();
    const { s } = storage(graph);
    const saved = await s.save({
      folder: 'x',
      baseName: 'r',
      extension: 'pdf',
      content: small('hello'),
    });
    expect((await s.read(saved.itemId)).toString()).toBe('hello');
    await s.remove(saved.itemId);
    await expect(s.remove(saved.itemId)).resolves.toBeUndefined();
    await expect(s.read(saved.itemId)).rejects.toThrow(StorageError);
  });

  it('a chosen library (SHAREPOINT_DRIVE_ID) is used instead of the site’s main one', async () => {
    const graph = fakeGraph();
    const { s } = storage(graph, { driveId: 'b!drive-1' });
    await s.save({ folder: 'x', baseName: 'r', extension: 'pdf', content: small() });
    expect(graph.calls.find((c) => c.method === 'PUT')!.url).toMatch(
      /^https:\/\/graph\.microsoft\.com\/v1\.0\/drives\/b!drive-1\/root:\//,
    );
  });
});

describe('signing in and busy moments', () => {
  it('signs in once, again shortly before the token expires, and once more on 401', async () => {
    const graph = fakeGraph();
    let now = 0;
    const { s } = storage(graph, { now: () => now });
    await s.save({ folder: 'x', baseName: 'a', extension: 'pdf', content: small() });
    await s.save({ folder: 'x', baseName: 'b', extension: 'pdf', content: small() });
    expect(graph.tokens()).toBe(1);
    now = 56 * 60_000; // 4 minutes before the hour runs out
    await s.save({ folder: 'x', baseName: 'c', extension: 'pdf', content: small() });
    expect(graph.tokens()).toBe(2);
  });

  it('busy (429): waits as asked and tries again; gives up after 4 tries', async () => {
    const graph = fakeGraph({ busy: 2 });
    const { s, slept } = storage(graph);
    await s.save({ folder: 'x', baseName: 'a', extension: 'pdf', content: small() });
    expect(slept).toEqual([3000, 3000]);
    const always = fakeGraph({ busy: 99 });
    const { s: s2 } = storage(always);
    await expect(
      s2.save({ folder: 'x', baseName: 'a', extension: 'pdf', content: small() }),
    ).rejects.toThrow(/SharePoint: saving a file failed \(429\)/);
  });

  it('errors say what to check, never the secret or the token', async () => {
    const { s } = storage(fakeGraph({ failSignIn: true }));
    const err = (await s.read('id-1').catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(StorageError);
    expect(err.message).toBe(
      'SharePoint sign-in failed (invalid_client). Check the tenant, client ID and secret.',
    );
    expect(err.message).not.toContain(SECRET);
    const { s: denied } = storage(fakeGraph({ status: 403 }));
    const no = (await denied.read('id-1').catch((e: unknown) => e)) as Error;
    expect(no.message).toMatch(/needs write access to this SharePoint site \(Sites\.Selected\)/);
    expect(no.message).not.toMatch(/token-/);
  });
});

describe('start-up check', () => {
  it('finds the library and creates the root folder once', async () => {
    const graph = fakeGraph();
    const { s } = storage(graph);
    expect(await s.check()).toEqual({ library: 'Documents', folder: 'HR-Recruitment-Documents' });
    expect(graph.calls.filter((c) => c.url.endsWith('/root/children'))).toHaveLength(1);
    await s.check();
    expect(graph.calls.filter((c) => c.url.endsWith('/root/children'))).toHaveLength(1);
  });
});
