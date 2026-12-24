/**
 * Better Auth sessions slide: each use extends them, with no ceiling. OWASP also asks for an
 * ABSOLUTE limit, so a stolen token cannot be kept alive forever by using it (ADR-013 §4).
 */
export function exceedsAbsoluteLifetime(createdAt: Date, now: Date, absoluteHours: number): boolean {
  return now.getTime() - createdAt.getTime() >= absoluteHours * 60 * 60 * 1000;
}
