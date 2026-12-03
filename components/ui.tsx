import Link from "next/link";

export function PageHeader({ title, description, children }: { title: string; description?: string; children?: React.ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="max-w-2xl">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </header>
  );
}

const TONES = {
  neutral: "border-line bg-canvas text-ink",
  info: "border-accent/30 bg-accent-soft text-accent-strong",
  danger: "border-danger/30 bg-danger-soft text-danger",
  warn: "border-warn/30 bg-warn-soft text-warn",
  ok: "border-ok/30 bg-ok-soft text-ok",
};
export type Tone = keyof typeof TONES;

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={`inline-block rounded border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ${TONES[tone]}`}>{children}</span>;
}

export function Notice({ tone = "info", children }: { tone?: Tone; children: React.ReactNode }) {
  return <div role={tone === "danger" ? "alert" : "status"} className={`mb-4 rounded-md border px-3.5 py-2.5 text-sm ${TONES[tone]}`}>{children}</div>;
}

/** Messages passed back from a server action in the URL. */
export function Flash({ params }: { params: Record<string, string | string[] | undefined> }) {
  return (
    <>
      {typeof params.error === "string" && <Notice tone="danger">{params.error}</Notice>}
      {typeof params.notice === "string" && <Notice tone="ok">{params.notice}</Notice>}
    </>
  );
}

export function Panel({ title, action, children, flush }: { title?: string; action?: React.ReactNode; children: React.ReactNode; flush?: boolean }) {
  return (
    <section className="panel mb-4 min-w-0">
      {title && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          {action}
        </div>
      )}
      <div className={flush ? "" : "p-4"}>{children}</div>
    </section>
  );
}

export function Stats({ items }: { items: { label: string; value: string; note?: string; href?: string }[] }) {
  return (
    <dl className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line lg:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="bg-surface p-4">
          <dt className="text-xs text-muted">{item.label}</dt>
          <dd className="mt-1 text-2xl font-semibold tracking-tight">
            {item.href ? <Link href={item.href} className="hover:text-accent">{item.value}</Link> : item.value}
          </dd>
          {item.note && <dd className="mt-0.5 text-xs text-muted">{item.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead><tr>{head.map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Empty({ title, body, href, cta }: { title: string; body: string; href?: string; cta?: string }) {
  return (
    <div className="panel mb-4 p-8">
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="mt-1 max-w-xl text-sm text-muted">{body}</p>
      {href && <Link href={href} className="btn mt-4">{cta}</Link>}
    </div>
  );
}
