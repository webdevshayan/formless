import Link from 'next/link';
import { AuthForm } from '../login/auth-form';

export default function RegisterPage() {
  return (
    <main className="mx-auto max-w-sm px-6 py-16">
      <h1 className="text-2xl font-semibold">Create your account</h1>
      <div className="mt-6">
        <AuthForm mode="register" />
      </div>
      <p className="mt-4 text-sm text-neutral-400">
        Already registered? <Link className="text-emerald-400 hover:underline" href="/login">Log in</Link>
      </p>
    </main>
  );
}
