/**
 * Node.js-only helper for reading legacy (MySQL era) backup archives.
 *
 * The legacy format used `archiver-zip-encrypted` (ZipCrypto) which requires
 * Node.js `zlib`/`stream` and therefore cannot run inside Cloudflare Workers.
 * Archives created by the current serverless build are encrypted with
 * AES-GCM (see `src/server/backup-crypto.ts`) and are parsed with the pure JS
 * `uzip` library, so this module is only needed for backwards compatibility
 * with backups produced by the legacy Express deployment.
 */
import unzipperPkg from 'unzipper';

const unzipper: any = (unzipperPkg as any).default || unzipperPkg;

export async function parseLegacyZipEntries(
  zipBytes: Uint8Array,
  password: string
): Promise<Record<string, Uint8Array>> {
  let zip = await unzipper.Open.buffer(Buffer.from(zipBytes));

  // Legacy backups nested a plain zip inside the encrypted outer archive.
  if (zip.files.length === 1 && zip.files[0].path === 'backup_data.zip') {
    let innerZipBuffer: Buffer;
    try {
      innerZipBuffer = await zip.files[0].buffer();
    } catch {
      innerZipBuffer = await zip.files[0].buffer(password);
    }
    zip = await unzipper.Open.buffer(innerZipBuffer);
  }

  const entries: Record<string, Uint8Array> = {};
  for (const file of zip.files) {
    if (file.type === 'Directory') continue;
    let buf: Buffer;
    try {
      buf = await file.buffer();
    } catch {
      buf = await file.buffer(password);
    }
    entries[file.path] = new Uint8Array(buf);
  }
  return entries;
}
