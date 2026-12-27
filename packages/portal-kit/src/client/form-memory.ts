/**
 * What a person typed into a form, kept for the moment the form is refused.
 *
 * Every form action answers by redirecting back to the form with an error code (form-actions.ts),
 * and the page renders the form afresh: without this, one mistaken date empties a form of thirteen
 * fields. So, in the browser only, a form's fields are written to sessionStorage as it is
 * submitted, read back into the same form when the page returns with `?error=`, and dropped when it
 * returns with anything else.
 *
 * Kept OUT: hidden fields (the server renders those, and they carry ids and the return path), files
 * (a browser never lets a script set one), passwords and anything named like a secret or token.
 * Nothing here is sent anywhere: sessionStorage is this tab's, and is gone when the tab closes.
 */

export type RememberedField = { name: string; value: string; checked?: boolean };
export type RememberedForm = { path: string; form: string; at: number; fields: RememberedField[] };

/** The key a form is kept under: the page it returns to, without its query. */
export const memoryKey = (path: string) => `ark:form:${path.split('?')[0]}`;

/** How long a kept form stays usable: a refusal comes back in seconds, not minutes. */
export const MEMORY_TTL_MS = 10 * 60 * 1000;

const NEVER_KEPT_TYPES = new Set(['hidden', 'password', 'file', 'submit', 'button', 'reset', 'image']);
const SECRET_NAME = /pass(word)?|secret|token|otp|code$/i;

/** Whether a field's value may be kept, from its name and type alone. */
export function isRememberable(name: string, type: string): boolean {
  if (!name || name.startsWith('$ACTION') || name === 'back') return false;
  if (NEVER_KEPT_TYPES.has(type.toLowerCase())) return false;
  return !SECRET_NAME.test(name);
}

/** The part of a form element this module reads and writes. A real input, select or textarea fits. */
export type FieldLike = { name: string; type: string; value: string; checked?: boolean };

const isToggle = (type: string) => type === 'checkbox' || type === 'radio';

/**
 * Which form this is, among several on one page: its field names, and its HIDDEN fields' values,
 * which the server renders and which tell apart, say, the reversal forms of two repayments. A
 * refused form's values go back into the form with the same signature, never a sibling that
 * happens to share a field name ("reference", "reason").
 */
export function formSignature(elements: Iterable<FieldLike>): string {
  const parts: string[] = [];
  for (const el of elements) {
    if (!el.name || el.name.startsWith('$ACTION')) continue;
    parts.push(el.type === 'hidden' ? `${el.name}=${el.value}` : el.name);
  }
  return parts.join('|');
}

/** The fields worth keeping, in page order, as they stand now. */
export function snapshot(path: string, elements: Iterable<FieldLike>, now: number): RememberedForm {
  const all = [...elements];
  const fields: RememberedField[] = [];
  for (const el of all) {
    if (!isRememberable(el.name, el.type)) continue;
    fields.push(
      isToggle(el.type)
        ? { name: el.name, value: el.value, checked: Boolean(el.checked) }
        : { name: el.name, value: el.value },
    );
  }
  return { path: path.split('?')[0]!, form: formSignature(all), at: now, fields };
}

/** A kept form read back, or undefined if it is not one, is stale, or belongs to another page. */
export function parseRemembered(raw: string | null, path: string, now: number): RememberedForm | undefined {
  if (!raw) return undefined;
  try {
    const kept = JSON.parse(raw) as RememberedForm;
    if (!kept || !Array.isArray(kept.fields) || typeof kept.at !== 'number' || typeof kept.form !== 'string')
      return undefined;
    if (kept.path !== path.split('?')[0] || now - kept.at > MEMORY_TTL_MS || kept.at > now) return undefined;
    return kept;
  } catch {
    return undefined;
  }
}

/**
 * Write a kept form back into the page's elements. A name seen several times (several visit dates)
 * is filled in order; a checkbox or radio takes the checked state kept for ITS value. Returns how
 * many elements changed. A form whose signature differs is left untouched (0).
 */
export function restore(kept: RememberedForm, elements: Iterable<FieldLike>): number {
  const all = [...elements];
  if (formSignature(all) !== kept.form) return 0;
  const queues = new Map<string, RememberedField[]>();
  for (const f of kept.fields) {
    if (f.checked === undefined) queues.set(f.name, [...(queues.get(f.name) ?? []), f]);
  }
  const toggles = kept.fields.filter((f) => f.checked !== undefined);
  let changed = 0;
  for (const el of all) {
    if (!isRememberable(el.name, el.type)) continue;
    if (isToggle(el.type)) {
      const k = toggles.find((t) => t.name === el.name && t.value === el.value);
      if (k && el.checked !== k.checked) {
        el.checked = k.checked;
        changed++;
      }
      continue;
    }
    const next = queues.get(el.name)?.shift();
    if (next && el.value !== next.value) {
      el.value = next.value;
      changed++;
    }
  }
  return changed;
}

/** The earliest date an end date may take, for a date input that follows another (`data-min-from`). */
export function followingMin(startValue: string): string | undefined {
  return /^\d{4}-\d{2}-\d{2}$/.test(startValue) ? startValue : undefined;
}
