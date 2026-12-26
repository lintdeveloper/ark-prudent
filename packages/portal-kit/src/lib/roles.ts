/** How each role reads in a sentence ("You have been invited as …"). */
export const ROLE_LABELS: Record<string, string> = {
  prudent_admin: 'Prudent administrator',
  prudent_analyst: 'Prudent analyst',
  prudent_verifier: 'Prudent verifier',
  investor: 'investor',
  investee: 'investee',
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role.replace(/_/g, ' ');
}

export function withArticle(phrase: string): string {
  return `${/^[aeiou]/i.test(phrase) ? 'an' : 'a'} ${phrase}`;
}
