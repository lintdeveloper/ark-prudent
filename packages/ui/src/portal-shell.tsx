import type { ReactNode } from 'react';

export type PortalShellProps = {
  /** Product name shown in the header, e.g. "Investor Portal". */
  portalName: string;
  /** Environment badge; anything other than production is shown so screenshots cannot be mistaken for live. */
  environment: string;
  children: ReactNode;
};

/** Page frame shared by the three portals. Layout only: no navigation model, no business content. */
export function PortalShell({ portalName, environment, children }: PortalShellProps) {
  return (
    <div
      style={{
        fontFamily: 'system-ui, sans-serif',
        color: '#1f2328',
        minHeight: '100vh',
        background: '#f6f8fa',
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '14px 24px',
          background: '#ffffff',
          borderBottom: '1px solid #d0d7de',
        }}
      >
        <strong style={{ fontSize: 16 }}>ARK Prudent</strong>
        <span style={{ color: '#57606a' }}>{portalName}</span>
        {environment !== 'production' ? (
          <span
            data-testid="environment-badge"
            style={{
              marginLeft: 'auto',
              fontSize: 12,
              padding: '2px 8px',
              borderRadius: 999,
              background: '#fff8c5',
              border: '1px solid #d4a72c',
            }}
          >
            {environment}
          </span>
        ) : null}
      </header>
      <main style={{ maxWidth: 960, margin: '0 auto', padding: 24 }}>{children}</main>
    </div>
  );
}
