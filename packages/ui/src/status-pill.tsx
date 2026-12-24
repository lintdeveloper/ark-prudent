const STYLES = {
  ok: { background: '#dafbe1', border: '#1a7f37', label: 'Operational' },
  unavailable: { background: '#ffebe9', border: '#cf222e', label: 'Unavailable' },
  unknown: { background: '#eaeef2', border: '#57606a', label: 'Unknown' },
} as const;

/** Status with a text label, so state is never conveyed by colour alone. */
export function StatusPill({ status }: { status: keyof typeof STYLES }) {
  const s = STYLES[status];
  return (
    <span
      role="status"
      style={{
        display: 'inline-block',
        fontSize: 13,
        padding: '2px 10px',
        borderRadius: 999,
        background: s.background,
        border: `1px solid ${s.border}`,
      }}
    >
      {s.label}
    </span>
  );
}
