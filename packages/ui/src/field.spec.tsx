import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SelectField } from './field.js';

describe('SelectField', () => {
  const html = renderToStaticMarkup(
    <SelectField
      label="Investor"
      name="investorOrganizationId"
      placeholder="Choose the investor"
      options={[{ value: 'b', label: 'Investor B' }]}
    />,
  );
  const select = /<select\b[^>]*>/.exec(html)![0];

  it("hides the browser's arrow, which ignores padding and sits against the border", () => {
    expect(select).toMatch(/\bappearance-none\b/);
  });

  it('leaves room on the right for its own chevron, inset like the text of every other control', () => {
    expect(select).toMatch(/\bpr-9\b/);
    const chevron = /<\/select>\s*(<svg\b[^>]*>)/.exec(html)?.[1];
    expect(chevron, 'a chevron drawn after the select').toBeDefined();
    expect(chevron).toMatch(/aria-hidden="true"/);
    expect(chevron).toMatch(/\bright-3\b/);
    expect(chevron).toMatch(/\bpointer-events-none\b/);
  });

  it('still renders the placeholder and the options', () => {
    expect(html).toContain('<option value="">Choose the investor</option>');
    expect(html).toContain('<option value="b">Investor B</option>');
  });
});
