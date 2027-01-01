import { findOwnedForm } from '@/lib/forms/repo';
import { listSubmissionsPage, SPAM_BUCKET_MIN } from '@/lib/submissions/repo';

/** Renders the submissions table. React escapes all interpolated strings —
 *  submission content is hostile by definition (ARCHITECTURE.md §3). */
export async function SubmissionsTable({ formId, userId, status }: {
  formId: string;
  userId: string;
  status: string;
}) {
  const form = await findOwnedForm(formId, userId);
  if (!form) return <p className="text-neutral-400">Form not found.</p>;
  const fields = JSON.parse(form.fieldsJson) as { id: string; label: string }[];
  const page = await listSubmissionsPage(form.id, status, undefined);
  return (
    <div className="overflow-x-auto">
      <table className="mt-4 w-full text-sm">
        <thead className="text-left text-neutral-400">
          <tr>
            {fields.map((f) => (
              <th key={f.id} className="py-2 pr-4">{f.label}</th>
            ))}
            <th className="py-2 pr-4">score</th>
            <th className="py-2 pr-4">flags</th>
            <th className="py-2 pr-4">delivery</th>
            <th className="py-2 pr-4">received</th>
          </tr>
        </thead>
        <tbody>
          {page.items.map((row) => {
            const data = JSON.parse(row.dataJson) as Record<string, string>;
            const flags = JSON.parse(row.spamFlags) as string[];
            return (
              <tr key={row.id} className="border-t border-neutral-800">
                {fields.map((f) => (
                  <td key={f.id} className="py-2 pr-4 align-top">{data[f.id] ?? ''}</td>
                ))}
                <td className="py-2 pr-4 align-top">
                  {row.spamScore}
                  {row.spamScore >= SPAM_BUCKET_MIN ? ' (spam)' : ''}
                </td>
                <td className="py-2 pr-4 align-top">{flags.join(', ') || '—'}</td>
                <td className="py-2 pr-4 align-top">
                  {row.notifiedAt === null ? (
                    <span className="rounded bg-amber-500/15 px-2 py-0.5 text-amber-400">
                      delivery pending
                    </span>
                  ) : (
                    'notified'
                  )}
                </td>
                <td className="py-2 pr-4 align-top text-neutral-400">
                  {new Date(row.createdAt * 1000).toISOString()}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {page.items.length === 0 && <p className="mt-4 text-neutral-400">No submissions yet.</p>}
      {page.nextCursor && <p className="mt-2 text-sm text-neutral-500">More pages available via the API.</p>}
    </div>
  );
}
