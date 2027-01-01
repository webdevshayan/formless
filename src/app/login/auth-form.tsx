'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** Shared login/register form; posts to the real API routes. */
export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? 'Something went wrong');
        return;
      }
      router.push('/dashboard');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <label className="block text-sm">
        Email
        <input
          className="mt-1 w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-2"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </label>
      <label className="block text-sm">
        Password
        <input
          className="mt-1 w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-2"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={mode === 'register' ? 10 : 1}
        />
        {mode === 'register' && <span className="mt-1 block text-xs text-neutral-500">At least 10 characters.</span>}
      </label>
      {error && <p className="text-sm text-red-400">{error}</p>}
      <button
        className="rounded bg-emerald-500 px-4 py-2 font-medium text-neutral-950 hover:bg-emerald-400 disabled:opacity-50"
        type="submit"
        disabled={busy}
      >
        {mode === 'login' ? 'Log in' : 'Create account'}
      </button>
    </form>
  );
}
