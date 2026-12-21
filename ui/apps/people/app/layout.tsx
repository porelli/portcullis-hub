import type { Metadata } from 'next';
import '@portcullis/ui/styles.css';

export const metadata: Metadata = {
  title: 'Portcullis People',
  description: 'Self-hosted YubiKey authentication gateway - People',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
