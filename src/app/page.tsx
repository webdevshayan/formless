import type { Metadata } from 'next';

// QA MED (SEO): canonical + Open Graph for the only indexable page in v0.1.
export const metadata: Metadata = {
  title: 'Formless — one script tag, forms in your Telegram',
  description:
    'Paste one script tag on your site. Submissions land in your Telegram with a spam filter in front.',
  alternates: { canonical: '/' },
  openGraph: {
    title: 'Formless — one script tag, forms in your Telegram',
    description:
      'Paste one script tag on your site. Submissions land in your Telegram with a spam filter in front.',
    url: '/',
    siteName: 'Formless',
    type: 'website',
  },
};

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 px-6">
      <h1 className="text-4xl font-semibold tracking-tight">Formless</h1>
      <p className="text-lg text-neutral-300">
        One script tag on your site. Submissions land in your Telegram behind a
        spam filter. No backend to wire, no dashboard to babysit.
      </p>
      <div className="flex gap-4">
        <a
          href="/register"
          className="rounded-md bg-emerald-500 px-4 py-2 font-medium text-neutral-950 hover:bg-emerald-400"
        >
          Create an account
        </a>
        <a
          href="/login"
          className="rounded-md border border-neutral-700 px-4 py-2 font-medium hover:bg-neutral-900"
        >
          Log in
        </a>
      </div>
    </main>
  );
}
