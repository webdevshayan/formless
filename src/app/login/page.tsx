import Link from 'next/link';
import { AuthForm } from './auth-form';

export default function LoginPage() {
  return (
    <main className="mx-auto max-w-sm px-6 py-16">
      <h1 className="text-2xl font-semibold">Log in</h1>
      <div className="mt-6">
        <AuthForm mode="login" />
      </div>
      <p className="mt-4 text-sm text-neutral-400">
        No account? <Link className="text-emerald-400 hover:underline" href="/register">Register</Link>
      </p>
    </main>
  );
}
