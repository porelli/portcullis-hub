import type { Metadata } from 'next';
import '@portcullis/ui/styles.css';
import { VPNProviders } from './vpn-providers';

export const metadata: Metadata = {
  title: 'VPN devices',
  description: 'Self-hosted YubiKey authentication gateway - VPN devices',
  icons: '/vpn/favicon.svg',
};

/**
 * The VPN page's root layout (Plan 9g): its own export under /vpn/, so
 * every script, style and font it loads is under /vpn/ (the one prefix
 * core's gate opens off the VPN).
 */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // suppressHydrationWarning: /vpn/theme-init.js sets <html data-theme> before
  // React hydrates (one level deep: it covers only this element's attributes).
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* The fresh-auth popup callback, before any other script: it drops ?code&state from the URL
            (packages/ui/src/freshauth/callback.ts). A same-origin file under script-src 'self'. It must block. */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts */}
        <script src="/vpn/freshauth-callback.js" />
        {/* The theme before paint: a same-origin file under script-src 'self' (no CSP hash). It must block. */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts */}
        <script src="/vpn/theme-init.js" />
      </head>
      <body>
        <VPNProviders>{children}</VPNProviders>
      </body>
    </html>
  );
}
