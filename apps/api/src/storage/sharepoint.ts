/**
 * Documents in a SharePoint document library, through Microsoft Graph (S1, CR-001).
 *
 * The server signs in as its own app registration (client credentials: tenant, client
 * ID, secret) with the permission to write to this one site (Sites.Selected). Files go
 * to <library>/<root folder>/<folder>/<name>; a name is never overwritten (_2, _3 …,
 * D-006). Nobody gets a SharePoint link: files are read through the API only.
 *
 * Up to 4 MB a file is sent at once; above that in pieces (Graph's upload session).
 * Busy or briefly unavailable (429, 503, 504): wait (Retry-After) and try again.
 * The secret and the access token never appear in errors or logs.
 */
import type { FileStorage, StoredFile } from './storage';

export interface SharePointOptions {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  siteId: string;
  /** Empty: the site's main document library ("Documents"). */
  driveId?: string | undefined;
  rootFolder: string;
  /** For tests. */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class StorageError extends Error {
  override name = 'StorageError';
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

const GRAPH = 'https://graph.microsoft.com/v1.0';
const LOGIN = 'https://login.microsoftonline.com';
/** Graph: one request up to 4 MB; pieces must be multiples of 320 KiB. */
const SIMPLE_LIMIT = 4 * 1024 * 1024;
const PIECE = 10 * 320 * 1024;
const RETRIES = 4;

/** Each part of a path encoded on its own, so "/" still separates folders. */
const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export class SharePointStorage implements FileStorage {
  readonly provider = 'SHAREPOINT' as const;
  private token: { value: string; expires: number } | null = null;
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly drive: string;

  constructor(private readonly o: SharePointOptions) {
    this.fetch = o.fetch ?? globalThis.fetch.bind(globalThis);
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = o.now ?? Date.now;
    this.drive = o.driveId
      ? `${GRAPH}/drives/${encodeURIComponent(o.driveId)}`
      : `${GRAPH}/sites/${encodeURIComponent(o.siteId)}/drive`;
  }

  // ---- signing in ----------------------------------------------------------
  private async accessToken(force = false): Promise<string> {
    if (!force && this.token && this.token.expires > this.now() + 5 * 60_000) {
      return this.token.value;
    }
    const res = await this.fetch(
      `${LOGIN}/${encodeURIComponent(this.o.tenantId)}/oauth2/v2.0/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: this.o.clientId,
          client_secret: this.o.clientSecret,
          scope: 'https://graph.microsoft.com/.default',
          grant_type: 'client_credentials',
        }),
      },
    );
    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (!res.ok || !body.access_token) {
      // Only Microsoft's error code: its description can repeat request details.
      throw new StorageError(
        `SharePoint sign-in failed (${body.error ?? res.status}). Check the tenant, client ID and secret.`,
        res.status,
      );
    }
    this.token = {
      value: body.access_token,
      expires: this.now() + (body.expires_in ?? 3600) * 1000,
    };
    return this.token.value;
  }

  /** A Graph call: signs in, waits and retries when busy, signs in again once on 401. */
  private async graph(
    url: string,
    init: { method: string; body?: RequestInit['body']; headers?: Record<string, string> },
    auth = true,
  ): Promise<Response> {
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = { ...(init.headers ?? {}) };
      if (auth) headers['Authorization'] = `Bearer ${await this.accessToken(refreshed)}`;
      const res = await this.fetch(url, { ...init, headers });
      if (res.status === 401 && auth && !refreshed) {
        refreshed = true;
        attempt--;
        continue;
      }
      if ([429, 503, 504].includes(res.status) && attempt < RETRIES) {
        const after = Number(res.headers.get('Retry-After'));
        await this.sleep(
          Math.min(30, Number.isFinite(after) && after > 0 ? after : 2 ** attempt) * 1000,
        );
        continue;
      }
      return res;
    }
  }

  private async fail(res: Response, what: string): Promise<never> {
    const body = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
    const code = body.error?.code ?? String(res.status);
    const hint =
      res.status === 403
        ? ' The app needs write access to this SharePoint site (Sites.Selected).'
        : res.status === 404
          ? ' Check SHAREPOINT_SITE_ID and the document library.'
          : '';
    throw new StorageError(`SharePoint: ${what} failed (${code}).${hint}`, res.status);
  }

  // ---- FileStorage ---------------------------------------------------------
  async save(file: {
    folder: string;
    baseName: string;
    extension: string;
    content: Buffer;
  }): Promise<StoredFile> {
    for (let n = 1; n <= 1000; n++) {
      const fileName = `${file.baseName}${n === 1 ? '' : `_${n}`}.${file.extension}`;
      const path = encodePath(`${this.o.rootFolder}/${file.folder}/${fileName}`);
      const id =
        file.content.length <= SIMPLE_LIMIT
          ? await this.putSmall(path, file.content)
          : await this.putLarge(path, file.content);
      if (id) return { itemId: id, fileName };
    }
    throw new StorageError('SharePoint: too many files with the same name');
  }

  /** null = the name is taken. */
  private async putSmall(path: string, content: Buffer): Promise<string | null> {
    const res = await this.graph(
      `${this.drive}/root:/${path}:/content?@microsoft.graph.conflictBehavior=fail`,
      {
        method: 'PUT',
        body: new Uint8Array(content),
        headers: { 'Content-Type': 'application/octet-stream' },
      },
    );
    if (res.status === 409) return null;
    if (!res.ok) return this.fail(res, 'saving a file');
    return ((await res.json()) as { id: string }).id;
  }

  private async putLarge(path: string, content: Buffer): Promise<string | null> {
    const session = await this.graph(`${this.drive}/root:/${path}:/createUploadSession`, {
      method: 'POST',
      body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'fail' } }),
      headers: { 'Content-Type': 'application/json' },
    });
    if (session.status === 409) return null;
    if (!session.ok) return this.fail(session, 'starting an upload');
    const { uploadUrl } = (await session.json()) as { uploadUrl: string };
    for (let start = 0; start < content.length; start += PIECE) {
      const end = Math.min(start + PIECE, content.length) - 1;
      // The upload address carries its own permission: no sign-in header (Graph's rule).
      const res = await this.graph(
        uploadUrl,
        {
          method: 'PUT',
          body: new Uint8Array(content.subarray(start, end + 1)),
          headers: {
            'Content-Length': String(end - start + 1),
            'Content-Range': `bytes ${start}-${end}/${content.length}`,
          },
        },
        false,
      );
      if (res.status === 409) {
        await this.fetch(uploadUrl, { method: 'DELETE' }).catch(() => undefined);
        return null;
      }
      if (!res.ok) {
        await this.fetch(uploadUrl, { method: 'DELETE' }).catch(() => undefined);
        return this.fail(res, 'uploading a file');
      }
      if (end === content.length - 1) return ((await res.json()) as { id: string }).id;
    }
    throw new StorageError('SharePoint: the upload did not finish');
  }

  async read(itemId: string): Promise<Buffer> {
    // Graph answers with a short-lived download address; fetch follows it.
    const res = await this.graph(`${this.drive}/items/${encodeURIComponent(itemId)}/content`, {
      method: 'GET',
    });
    if (!res.ok) return this.fail(res, 'reading a file');
    return Buffer.from(await res.arrayBuffer());
  }

  async remove(itemId: string): Promise<void> {
    const res = await this.graph(`${this.drive}/items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    });
    if (res.status === 404) return;
    if (!res.ok) return this.fail(res, 'removing a file');
  }

  /** At start-up: signs in, finds the library and creates the root folder if needed. */
  async check(): Promise<{ library: string; folder: string }> {
    const drive = await this.graph(`${this.drive}?$select=name`, { method: 'GET' });
    if (!drive.ok) return this.fail(drive, 'opening the document library');
    const library = ((await drive.json()) as { name: string }).name;
    const folder = await this.graph(`${this.drive}/root:/${encodePath(this.o.rootFolder)}`, {
      method: 'GET',
    });
    if (folder.status === 404) {
      const made = await this.graph(`${this.drive}/root/children`, {
        method: 'POST',
        body: JSON.stringify({
          name: this.o.rootFolder,
          folder: {},
          '@microsoft.graph.conflictBehavior': 'fail',
        }),
        headers: { 'Content-Type': 'application/json' },
      });
      if (!made.ok && made.status !== 409) return this.fail(made, 'creating the folder');
    } else if (!folder.ok) {
      return this.fail(folder, 'opening the folder');
    }
    return { library, folder: this.o.rootFolder };
  }
}
