/**
 * Fingerprints of stored documents (S1A, D-037).
 *
 * SharePoint writes its own properties into Office files (.xlsx, .docx, .pptx) when they
 * are uploaded: it adds `customXml/…`, `docProps/custom.xml` and `[trash]/…` parts, edits
 * `docProps/core.xml` and `app.xml`, and adds relationships and content types for them.
 * The content (sheets, cells, text) is not touched. A fingerprint of the whole file would
 * then call every stored Office file "changed".
 *
 * So for Office files the fingerprint covers the content only: every part except the
 * properties, with relationships and content types that point at properties left out.
 * Any change to the content is still found. Other files (PDF, CSV): the whole file.
 */
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';

const OFFICE = /\.(xlsx|xlsm|docx|pptx)$/i;
/** Parts that hold properties only. */
const PROPERTIES = /^(docProps\/|customXml\/|\[trash\]\/)/;
/** A relationship or content type that points at a properties part. */
const POINTS_AT_PROPERTIES = /(customXml\/|docProps\/|\[trash\])/i;

export const isOfficeFile = (fileName: string) => OFFICE.test(fileName);

const wholeFile = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');

/** Attribute order and spacing do not matter: each tag is rebuilt from sorted attributes. */
function tags(xml: string, name: RegExp) {
  return [...xml.matchAll(new RegExp(`<(${name.source})\\b([^>]*?)/?>`, 'g'))].map((m) => {
    const attributes = [...m[2]!.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)]
      .map((a) => `${a[1]}="${a[2]}"`)
      .sort();
    return `<${m[1]} ${attributes.join(' ')}/>`;
  });
}

/**
 * The fingerprint saved with a document and checked whenever it is read: the content
 * parts of an Office file (see above), otherwise the whole file. A file that is not a
 * readable Office file is fingerprinted whole.
 */
export function documentFingerprint(content: Uint8Array, fileName: string): string {
  if (!isOfficeFile(fileName)) return wholeFile(content);
  let parts: Record<string, Uint8Array>;
  try {
    parts = unzipSync(content);
  } catch {
    return wholeFile(content);
  }
  const names = Object.keys(parts)
    .filter((n) => !PROPERTIES.test(n) && !n.endsWith('/'))
    .sort();
  const extensions = new Set(names.map((n) => n.split('.').pop()!.toLowerCase()));
  const hash = createHash('sha256');
  for (const name of names) {
    const bytes = parts[name]!;
    let kept: string | Uint8Array = bytes;
    if (name.endsWith('.rels')) {
      kept = tags(new TextDecoder().decode(bytes), /Relationship/)
        .filter((t) => !POINTS_AT_PROPERTIES.test(t))
        .sort()
        .join('\n');
    } else if (name === '[Content_Types].xml') {
      kept = tags(new TextDecoder().decode(bytes), /Default|Override/)
        .filter((t) => !POINTS_AT_PROPERTIES.test(t))
        // A default for a kind of file only the properties use (e.g. ".dat").
        .filter((t) => {
          const ext = /Extension="([^"]*)"/.exec(t)?.[1];
          return ext === undefined || extensions.has(ext.toLowerCase());
        })
        .sort()
        .join('\n');
    }
    // Name and length first, so parts cannot run into each other.
    const data = typeof kept === 'string' ? Buffer.from(kept) : kept;
    hash.update(`${name}\0${data.length}\0`).update(data);
  }
  return hash.digest('hex');
}

/**
 * Whether stored content is the document that was uploaded. Accepts the fingerprint of
 * the whole file too: documents saved before S1A have that one.
 */
export function sameDocument(content: Uint8Array, fileName: string, saved: string): boolean {
  return wholeFile(content) === saved || documentFingerprint(content, fileName) === saved;
}
