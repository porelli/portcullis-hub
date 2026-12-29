import type { Metadata } from 'next';
import '@portcullis/ui/styles.css';
import { PeopleShell } from './people-shell';

export const metadata: Metadata = {
  title: 'Portcullis People',
  description: 'Self-hosted YubiKey authentication gateway - People',
  // The logo set in public/ (ui/scripts/branding.mjs pins each file), as the old pages linked it.
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '48x48' },
      { url: '/favicon.svg', type: 'image/svg+xml' },
    ],
    apple: '/apple-touch-icon.png',
  },
  manifest: '/site.webmanifest',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // suppressHydrationWarning: /theme-init.js sets <html data-theme> before
  // React hydrates (one level deep: it covers only this element's attributes).
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* The fresh-auth popup callback, before any other script: it drops ?code&state from the URL
            (packages/ui/src/freshauth/callback.ts). A same-origin file under script-src 'self'. It must block. */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts */}
        <script src="/freshauth-callback.js" />
        {/* The theme before paint: a same-origin file under script-src 'self' (no CSP hash). It must block. */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts */}
        <script src="/theme-init.js" />
      </head>
      <body>
        <PeopleShell>{children}</PeopleShell>
      </body>
    </html>
  );
}
