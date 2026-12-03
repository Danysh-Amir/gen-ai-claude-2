import Link from "next/link";

export function Wordmark({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2 font-semibold tracking-tight">
      <span aria-hidden className="grid h-6 w-6 place-items-center rounded bg-accent font-mono text-xs text-white">RS</span>
      ReturnSignal
    </Link>
  );
}

export function SiteHeader() {
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
        <Wordmark />
        <nav className="flex items-center gap-1 text-sm whitespace-nowrap sm:gap-3">
          <Link href="/pricing" className="px-1.5 py-1.5 text-muted hover:text-ink">Pricing</Link>
          <Link href="/login" className="px-1.5 py-1.5 text-muted hover:text-ink">Sign in</Link>
          <Link href="/signup" className="btn"><span className="sm:hidden">Sign up</span><span className="hidden sm:inline">Create account</span></Link>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-16 border-t border-line">
      <div className="mx-auto max-w-5xl px-4 py-6 text-xs text-muted">
        ReturnSignal is a student project. It supports decisions; it never refuses refunds, accuses anyone or sends messages on its own.
      </div>
    </footer>
  );
}
