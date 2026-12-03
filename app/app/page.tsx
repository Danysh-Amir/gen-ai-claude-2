import Link from "next/link";
import { Columns, HorizontalBars } from "@/components/charts";
import { Badge, Empty, Flash, Notice, PageHeader, Panel, Stats, Table } from "@/components/ui";
import { CATEGORIES, money, num } from "@/lib/format";
import { requireUser } from "@/lib/session";

type Dashboard = {
  totals: { incidents: number; refunds: number; review: number; unclassified: number; suspicious: number };
  orders: number; returned_orders: number; findings_open: number; drafts_pending: number;
  categories: { category: string; count: number; refunds: number }[];
  months: { month: string; count: number; refunds: number }[];
  skus: { sku: string; product: string | null; count: number; refunds: number }[];
};

const monthLabel = (m: string) => new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit" }).format(new Date(`${m}-01T00:00:00Z`));

export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { supabase, profile } = await requireUser();
  const { data, error } = await supabase.rpc("dashboard_data");
  if (error) throw new Error("dashboard");
  const d = data as Dashboard;
  const { data: findings } = await supabase.from("findings").select("id, title, severity").eq("user_id", profile.id)
    .in("status", ["open", "investigating"]).order("severity").limit(5);

  if (!d.totals.incidents) {
    return (
      <>
        <PageHeader title="Dashboard" />
        <Flash params={await searchParams} />
        <Empty title="No returns analysed yet" body="Upload a returns export, or try the labelled sample file, and your figures appear here."
          href={profile.onboarded_at ? "/app/uploads" : "/app/onboarding"} cta={profile.onboarded_at ? "Upload returns" : "Start set-up"} />
      </>
    );
  }

  const rate = d.orders ? (d.returned_orders / d.orders) * 100 : null;
  return (
    <>
      <PageHeader title="Dashboard" description="Everything imported into your account so far."><Link href="/app/uploads" className="btn">Upload returns</Link></PageHeader>
      <Flash params={await searchParams} />
      {d.totals.unclassified > 0 && <Notice tone="warn">{d.totals.unclassified} records have no category yet. Open the upload and run the analysis again.</Notice>}
      <Stats items={[
        { label: "Return records", value: num(d.totals.incidents), href: "/app/incidents" },
        { label: "Refund value", value: money(d.totals.refunds), note: "Exposure, not proven loss" },
        { label: "Return rate", value: rate == null ? "–" : `${num(rate, 1)}%`, note: rate == null ? "Upload an orders file to get this" : `${num(d.returned_orders)} of ${num(d.orders)} orders` },
        { label: "Waiting for review", value: num(d.totals.review), href: "/app/incidents?view=review", note: `${d.drafts_pending} drafts to approve` },
      ]} />
      <div className="grid grid-cols-1 gap-x-4 lg:grid-cols-2">
        <Panel title="Returns by cause">
          <HorizontalBars name="Returns" data={d.categories.map((c) => ({ label: CATEGORIES[c.category] ?? c.category, value: c.count }))} />
        </Panel>
        <Panel title="Refund value by cause">
          <HorizontalBars name="Refunds" kind="money" data={[...d.categories].sort((a, b) => b.refunds - a.refunds).map((c) => ({ label: CATEGORIES[c.category] ?? c.category, value: Math.round(Number(c.refunds)) }))} />
        </Panel>
      </div>
      <Panel title="Returns by month">
        <Columns name="Returns" data={d.months.map((m) => ({ label: monthLabel(m.month), value: m.count }))} />
      </Panel>
      <Panel title="Priority findings" flush action={<Link href="/app/findings" className="link text-sm">All findings ({d.findings_open})</Link>}>
        {findings?.length ? (
          <ul className="divide-y divide-line">
            {findings.map((f) => (
              <li key={f.id} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
                <Link href={`/app/findings/${f.id}`} className="hover:text-accent">{f.title}</Link>
                <Badge tone={f.severity === "high" ? "danger" : f.severity === "medium" ? "warn" : "neutral"}>{f.severity}</Badge>
              </li>
            ))}
          </ul>
        ) : <p className="p-4 text-sm text-muted">No repeating pattern has enough records behind it yet.</p>}
      </Panel>
      <Panel title="Most returned products" flush>
        {d.skus.length ? (
          <Table head={["SKU", "Product", "Returns", "Refund value"]}>
            {d.skus.map((s) => (
              <tr key={s.sku}><td className="td font-mono text-xs"><Link className="link" href={`/app/incidents?sku=${encodeURIComponent(s.sku)}`}>{s.sku}</Link></td><td className="td">{s.product ?? "–"}</td><td className="td">{s.count}</td><td className="td">{money(s.refunds)}</td></tr>
            ))}
          </Table>
        ) : <p className="p-4 text-sm text-muted">Your files have no SKU column.</p>}
      </Panel>
    </>
  );
}
