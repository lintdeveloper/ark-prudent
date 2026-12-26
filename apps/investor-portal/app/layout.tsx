import { PORTALS } from '@ark-prudent/portal-kit/portals';
import { PORTAL_THEME_ATTRIBUTES } from '@ark-prudent/ui';
import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import type { ReactNode } from 'react';
import { PORTAL } from '../lib/portal';
import './globals.css';

// Self-hosted by next/font at build time: the browser never requests Google's servers.
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: { default: `ARK Prudent · ${PORTALS[PORTAL].name}`, template: '%s · ARK Prudent' },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" {...PORTAL_THEME_ATTRIBUTES} className={inter.variable}>
      <body>{children}</body>
    </html>
  );
}
