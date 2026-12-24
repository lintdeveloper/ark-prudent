import type { EvidenceContentType } from './types';

/**
 * What a file really is, from its first bytes. The client's declared type and file name are never
 * trusted: a renamed executable must not be stored as `photo.jpg` and later served as an image.
 * Returns null for anything that is not one of the accepted types.
 */
export function sniffContentType(bytes: Uint8Array): EvidenceContentType | null {
  const starts = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf'; // %PDF-
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp'; // RIFF....WEBP
  return null;
}

/** A file name safe to store and to put in a Content-Disposition header: no path, no control characters. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // Control characters (U+0000 to U+001F, U+007F) and quotes would break the download header.
  // eslint-disable-next-line no-control-regex
  const unsafe = /[\u0000-\u001f\u007f"]/g;
  const cleaned = base.replace(unsafe, '').trim().slice(0, 200);
  return cleaned || 'evidence';
}
