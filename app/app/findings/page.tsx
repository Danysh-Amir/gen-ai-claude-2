import Link from "next/link";
import { Badge, Empty, Flash, PageHeader, Panel, Table } from "@/components/ui";
import { day, money } from "@/lib/format";
import { requireUser } from "@/lib/session";

const RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

export default async function Findings({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { supabase, profile } = await requireUser();
  const { data, error } = await supabase.from("findings").select("*").eq("user_id", profile.id).limit(200);
  if (error) throw new Error("findings");
  const rows = [...data].sort((a, b) => Number(a.status !== "open") - Number(b.status !== "open") || RANK[a.severity] - RANK[b.severity]);
  return (
    <>
      <PageHeader title="Findings" description="Repeating patterns found by fixed rules over your records. Each links to its evidence." />
      <Flash params={await searchParams} />
      {rows.length ? (
        <Panel flush>
          <Table head={["Pattern", "Severity", "Confidence", "Refund value", "Status", "Updated"]}>
            {rows.map((f) => (
              <tr key={f.id}>
                <td className="td min-w-64"><Link href={`/app/findings/${f.id}`} className="link">{f.title}</Link></td>
                <td className="td"><Badge tone={f.severity === "high" ? "danger" : f.severity === "medium" ? "warn" : "neutral"}>{f.severity}</Badge></td>
                <td className="td">{f.confidence}</td>
                <td className="td whitespace-nowrap">{money(f.metrics?.refunds)}</td>
                <td className="td">{f.status}</td>
                <td className="td whitespace-nowrap">{day(f.updated_at)}</td>
              </tr>
            ))}
          </Table>
        </Panel>
      ) : <Empty title="No findings yet" body="A pattern is reported only when at least four records support it." href="/app/uploads" cta="Upload returns" />}
    </>
  );
}
