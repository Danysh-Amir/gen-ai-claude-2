import type { Metadata } from "next";
import Link from "next/link";
import { signIn } from "@/app/auth-actions";
import { SiteHeader } from "@/components/site";
import { SubmitButton } from "@/components/submit-button";
import { Flash } from "@/components/ui";

export const metadata: Metadata = { title: "Sign in" };

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-sm px-4 py-12">
        <h1 className="mb-5 text-xl font-semibold tracking-tight">Sign in</h1>
        <Flash params={params} />
        <form action={signIn} className="panel grid gap-4 p-5">
          <input type="hidden" name="next" value={params.next ?? ""} />
          <label><span className="label">Email</span><input className="field" type="email" name="email" autoComplete="email" required /></label>
          <label><span className="label">Password</span><input className="field" type="password" name="password" autoComplete="current-password" required /></label>
          <SubmitButton pending="Signing in…">Sign in</SubmitButton>
        </form>
        <p className="mt-4 text-sm text-muted">No account yet? <Link href="/signup" className="link">Create one</Link></p>
      </main>
    </>
  );
}
