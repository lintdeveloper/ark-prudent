import { describe, expect, it } from 'vitest';
import { lagosToday, milestoneDueDates, visitNotePdf } from './history';

describe('the history written on any day', () => {
  it.each(['2026-12-26', '2027-02-01', '2027-06-30', '2028-02-28'])(
    'keeps the milestones still to come upcoming when written on %s',
    (today) => {
      const due = milestoneDueDates(today);
      expect(due.procurement > today).toBe(true);
      expect(due.repayment > due.procurement).toBe(true);
    },
  );

  it('keeps the permit milestone overdue whenever it is written', () => {
    expect(milestoneDueDates('2026-12-26').permit < '2026-12-26').toBe(true);
    expect(milestoneDueDates('2030-01-01').permit).toBe('2026-12-20');
  });

  it("dates it by Lagos's calendar, an hour ahead of UTC", () => {
    expect(lagosToday(new Date('2026-12-31T22:59:59Z'))).toBe('2026-12-31');
    expect(lagosToday(new Date('2026-12-31T23:00:00Z'))).toBe('2027-01-01');
  });
});

describe('the evidence a site visit leaves', () => {
  const pdf = visitNotePdf('alpha-november-visit');

  it('is a one-page PDF whose cross-reference table points at every object', () => {
    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdf).toContain('/Type /Pages /Kids [3 0 R] /Count 1');
    const xrefAt = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)?.[1]);
    expect(pdf.slice(xrefAt, xrefAt + 5)).toBe('xref\n');
    const offsets = [...pdf.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((at, i) => expect(pdf.slice(at, at + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });

  it('gives its content stream the length it has', () => {
    const m = /<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/.exec(pdf);
    expect(Number(m?.[1])).toBe(m?.[2]?.length);
    expect(m?.[2]).toContain('(Site visit note: alpha-november-visit) Tj');
  });

  it('says first that it is illustrative, not real-world verification', () => {
    const m = /stream\n([\s\S]*?)\nendstream/.exec(pdf);
    expect(m?.[1]).toMatch(
      /^BT \/F1 14 Tf 56 780 Td 18 TL \(Illustrative demo evidence - not real-world verification\) Tj/,
    );
  });
});
