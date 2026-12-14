/** Minimal magic-byte sniffer for the document types we accept (no external dep). */
export function sniffMime(buf: Buffer): string | null {
  if (buf.length < 4) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return 'application/pdf';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'image/webp'; // RIFF (webp)
  return null;
}

export const ALLOWED_DOC_MIME = new Set(['image/jpeg', 'image/png', 'application/pdf', 'image/webp']);
export const MAX_DOC_BYTES = 20 * 1024 * 1024;
