import { notFound } from 'next/navigation';

/**
 * Any address no page answers, inside the signed-in shell: it renders this group's not-found page
 * rather than Next's bare default. Named routes always win over this catch-all.
 */
export default function Missing(): never {
  notFound();
}
