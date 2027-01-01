import Link from 'next/link';
import { requirePageUser } from '@/lib/auth/pages';
import { findOwnedForm } from '@/lib/forms/repo';
import { effectiveQuota } from '@/lib/quota';
import { SubmissionsTable } from './table';

export const dynamic = 'force-dynamic';

const STATUS_FILTERS = ['all', 'ham', 'spam'] as const;

export default async function FormDetailPage({ params, searchParams }: {
  params: Promise<{ formId: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const user = await requirePageUser();
  const { formId } = await params;
  const { status } = await searchParams;
  const active = STATUS_FILTERS.includes((status ?? 'all') as 'all') ? (status ?? 'all') : 'all';
  const form = await findOwnedForm(formId, user.id);
  if (!form) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-10">
        <p className="text-neutral-400">Form not found.</p>
        <Link className="mt-4 inline-block text-emerald-400 hover:underline" href="/dashboard">Back</Link>
      </main>
    );
  }
  const quota = effectiveQuota(form);
  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <Link className="text-sm text-neutral-400 hover:underline" href="/dashboard">← Your forms</Link>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{form.name}</h1>
        <span className="text-sm text-neutral-400">
          quota {quota.used}/{quota.limit} · period {quota.period} · plan {quota.limit === 50 ? 'free' : 'paid'}
        </span>
      </div>
      <p className="mt-1 text-sm text-neutral-500">{form.slug}</p>
      <div className="mt-4 flex gap-3 text-sm">
        {STATUS_FILTERS.map((s) => (
          <Link
            key={s}
            className={`rounded px-2 py-1 ${s === active ? 'bg-neutral-800 text-neutral-100' : 'text-neutral-400 hover:text-neutral-200'}`}
            href={`/dashboard/forms/${formId}?status=${s}`}
          >
            {s}
          </Link>
        ))}
        <a
          className="ml-auto rounded border border-neutral-700 px-2 py-1 text-neutral-300 hover:bg-neutral-900"
          href={`/api/forms/${formId}/submissions/export.csv`}
        >
          Export CSV
        </a>
      </div>
      <SubmissionsTable formId={formId} userId={user.id} status={active} />
    </main>
  );
}
