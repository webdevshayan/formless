import type { Metadata } from 'next';
import { siteUrl } from '@/lib/site-url';
import './globals.css';

export const metadata: Metadata = {
  // QA MED (SEO): metadataBase resolves canonical/OG URLs against APP_URL.
  metadataBase: new URL(siteUrl()),
  title: 'Formless — one script tag, forms in your Telegram',
  description:
    'Paste one script tag on your site. Submissions land in your Telegram with a spam filter in front.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-neutral-950 text-neutral-100 antialiased">
        {children}
      </body>
    </html>
  );
}
