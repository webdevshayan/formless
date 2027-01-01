import Link from 'next/link';
import { listOwnedForms } from '@/lib/forms/repo';
import { requirePageUser } from '@/lib/auth/pages';
import { effectiveQuota } from '@/lib/quota';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const user = await requirePageUser();
  const forms = await listOwnedForms(user.id);
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Your forms</h1>
        <span className="text-sm text-neutral-400">{user.email}</span>
      </div>
      {forms.length === 0 ? (
        <p className="mt-6 text-neutral-400">
          No forms yet — create one via <code>POST /api/forms</code> (M1 API).
        </p>
      ) : (
        <ul className="mt-6 space-y-3">
          {forms.map((form) => {
            const quota = effectiveQuota(form);
            return (
              <li key={form.id} className="rounded-lg border border-neutral-800 p-4">
                <div className="flex items-center justify-between">
                  <Link className="font-medium hover:underline" href={`/dashboard/forms/${form.id}`}>
                    {form.name}
                  </Link>
                  <span className="text-sm text-neutral-400">
                    quota {quota.used}/{quota.limit} · {quota.period}
                  </span>
                </div>
                <p className="mt-1 text-sm text-neutral-500">{form.slug}</p>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
