import Link from "next/link";
import { Badge, Empty, PageHeader, Panel, Table } from "@/components/ui";
import { CATEGORIES, money, num } from "@/lib/format";
import { requireUser } from "@/lib/session";

const TABS = [["sku", "Products"], ["vendor", "Vendors"], ["rider", "Riders and couriers"], ["customer", "Customers"]] as const;

export default async function Scorecards({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { supabase, profile } = await requireUser();
  const params = await searchParams;
  const type = TABS.find(([key]) => key === params.type)?.[0] ?? "sku";
  const { data, error } = await supabase.from("scorecards").select("*").eq("user_id", profile.id).eq("party_type", type)
    .order("score", { ascending: true, nullsFirst: false }).order("incidents", { ascending: false }).limit(100);
  if (error) throw new Error("scorecards");
  return (
    <>
      <PageHeader title="Scorecards" description="Lower scores mean more of the records are in causes linked to that party. A score reflects reports, not proven fault." />
      <div className="mb-4 flex flex-wrap gap-1">
        {TABS.map(([key, label]) => <Link key={key} href={`?type=${key}`} className={`rounded-md px-3 py-1.5 text-sm ${key === type ? "bg-accent-soft font-medium text-accent-strong" : "text-muted hover:text-ink"}`}>{label}</Link>)}
      </div>
      {data.length ? (
        <Panel flush>
          <Table head={["Name", "Score", "Records", "Orders", "Refund value", "Main causes", "How it was worked out"]}>
            {data.map((s) => (
              <tr key={s.id}>
                <td className="td font-mono text-xs whitespace-nowrap">{s.ref}</td>
                <td className="td whitespace-nowrap">{s.score == null ? <Badge>insufficient data</Badge> : <Badge tone={s.score < 40 ? "danger" : s.score < 70 ? "warn" : "ok"}>{s.score} / 100</Badge>}</td>
                <td className="td">{num(s.incidents)}</td>
                <td className="td">{num(s.orders)}</td>
                <td className="td whitespace-nowrap">{money(s.refund_total)}</td>
                <td className="td min-w-44">{Object.entries(s.category_mix as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, n]) => <span key={c} className="block whitespace-nowrap">{CATEGORIES[c]}: {n}</span>)}</td>
                <td className="td min-w-64"><details><summary className="cursor-pointer text-accent">Show factors</summary><ul className="mt-1 list-disc pl-4 text-muted">{(s.factors as string[]).map((f) => <li key={f}>{f}</li>)}<li>Period: {s.period_start ?? "unknown"} to {s.period_end ?? "unknown"}</li></ul></details></td>
              </tr>
            ))}
          </Table>
        </Panel>
      ) : <Empty title="Nothing to score here" body="Either no records have been analysed, or your files do not include this column." href="/app/uploads" cta="Go to uploads" />}
    </>
  );
}
