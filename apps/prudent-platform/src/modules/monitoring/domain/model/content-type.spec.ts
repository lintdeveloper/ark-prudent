import { describe, expect, it } from 'vitest';
import { cleanFileName, sniffContentType } from './content-type';

const bytes = (...b: number[]) => Uint8Array.from([...b, ...new Array<number>(16).fill(0)]);

describe('sniffContentType', () => {
  it('recognises the four accepted types by their first bytes', () => {
    expect(sniffContentType(Buffer.from('%PDF-1.7\n'))).toBe('application/pdf');
    expect(sniffContentType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(sniffContentType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png');
    expect(
      sniffContentType(
        Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 ')]),
      ),
    ).toBe('image/webp');
  });

  it('refuses everything else, however it is named', () => {
    expect(sniffContentType(Buffer.from('MZ\x90\x00'))).toBeNull(); // a Windows executable
    expect(sniffContentType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffContentType(Buffer.from('RIFF\x00\x00\x00\x00WAVE'))).toBeNull(); // RIFF, but audio
    expect(sniffContentType(new Uint8Array())).toBeNull();
  });
});

describe('cleanFileName', () => {
  it('keeps only the last path segment, without control characters or quotes', () => {
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('C:\\Users\\ada\\bay 3.jpg')).toBe('bay 3.jpg');
    expect(cleanFileName('a"b\r\nc.pdf')).toBe('abc.pdf');
    expect(cleanFileName('   ')).toBe('evidence');
  });
});
