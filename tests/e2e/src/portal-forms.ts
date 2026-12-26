/**
 * Reading and posting the portals' server-rendered pages as a browser without JavaScript does:
 * the forms a page carries (hidden fields, selects, checked boxes, textareas) and the session
 * cookie a sign-in sets. Shared by the portal e2e files.
 */

/** The sealed session cookie a response sets, as `name=value`, or undefined. */
export const sessionCookie = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0]!)
    .find((c) => /^ark_[a-z]+_session=./.test(c));

/** One form on a rendered page, as a browser without JavaScript would post it: its hidden fields. */
export type PageForm = { fields: Record<string, string | string[]> };

/** A field seen again (several visit dates) posts every value, in page order, as a browser does. */
function add(fields: Record<string, string | string[]>, name: string, value: string) {
  const had = fields[name];
  fields[name] = had === undefined ? value : [...(Array.isArray(had) ? had : [had]), value];
}

const decode = (html: string) =>
  html
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&');

/** The forms on a page whose fields include `field`, in page order. */
export function formsWith(html: string, field: string): PageForm[] {
  const forms: PageForm[] = [];
  for (const [, body] of html.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/g)) {
    const fields: Record<string, string> = {};
    // A select posts its selected option, or its first, as a browser does.
    for (const [, attrs, options] of body!.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)) {
      const name = /\bname="([^"]+)"/.exec(attrs!)?.[1];
      if (!name) continue;
      const all = [...options!.matchAll(/<option\b([^>]*)>/g)].map(([, o]) => o!);
      const chosen = all.find((o) => /\bselected\b/.test(o)) ?? all[0];
      add(fields, name, /\bvalue="([^"]*)"/.exec(chosen ?? '')?.[1]?.replace(/&amp;/g, '&') ?? '');
    }
    for (const [tag] of body!.matchAll(/<input\b[^>]*>/g)) {
      const name = /\bname="([^"]+)"/.exec(tag)?.[1];
      if (!name) continue;
      // An unchecked checkbox or radio posts nothing, as in a browser.
      if (/\btype="(?:checkbox|radio)"/.test(tag) && !/\bchecked\b/.test(tag)) continue;
      add(
        fields,
        name.replace(/&amp;/g, '&'),
        /\bvalue="([^"]*)"/.exec(tag)?.[1]?.replace(/&amp;/g, '&') ?? '',
      );
    }
    // A textarea posts its text, as a browser sends it.
    for (const [, attrs, text] of body!.matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/g)) {
      const name = /\bname="([^"]+)"/.exec(attrs!)?.[1];
      if (name) add(fields, name, decode(text!));
    }
    if (field in fields && Object.keys(fields).some((k) => k.startsWith('$ACTION_ID_')))
      forms.push({ fields });
  }
  return forms;
}
