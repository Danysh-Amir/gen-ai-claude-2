import { toggleDrill } from "@/app/admin/actions";
import { SubmitButton } from "@/components/submit-button";
import { Badge, Flash, Notice, PageHeader, Panel, Stats, Table } from "@/components/ui";
import { dateTime, day, num } from "@/lib/format";
import { requireOwner } from "@/lib/session";

type Overview = {
  customers: { id: string; email: string; company: string | null; plan: string; role: string; created_at: string; records_this_month: number; uploads: number; tokens: number; cost_usd: number; reference_cost_usd: number; failures: number }[];
  errors: { created_at: string; source: string; node: string | null; message: string; execution_id: string | null; email: string | null }[];
  failed_jobs: number; running_jobs: number;
};

export default async function Admin({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { supabase } = await requireOwner();
  const [overview, drill] = await Promise.all([supabase.rpc("admin_overview"), supabase.from("app_settings").select("value").eq("key", "failure_drill").single()]);
  if (overview.error) throw new Error("admin");
  const d = overview.data as Overview;
  const drillOn = drill.data?.value === true;
  const usd = (n: number) => `$${Number(n).toFixed(4)}`;
  return (
    <>
      <PageHeader title="Customers and failures" description="Visible only to the owner account." />
      <Flash params={await searchParams} />
      {drillOn && <Notice tone="danger">Failure drill is on. Every analysis and investigation fails until you turn it off.</Notice>}
      <Stats items={[
        { label: "Accounts", value: num(d.customers.length) },
        { label: "Records this month", value: num(d.customers.reduce((s, c) => s + c.records_this_month, 0)) },
        { label: "Failed runs", value: num(d.failed_jobs) },
        { label: "Running now", value: num(d.running_jobs) },
      ]} />
      <Panel title="Accounts" flush>
        <Table head={["Account", "Plan", "Signed up", "Records (month)", "Uploads", "Tokens", "AI cost billed", "At reference price", "Failures"]}>
          {d.customers.map((c) => (
            <tr key={c.id}>
              <td className="td">{c.email}<span className="block text-muted">{c.company}</span>{c.role === "owner" && <Badge tone="info">owner</Badge>}</td>
              <td className="td">{c.plan}</td><td className="td whitespace-nowrap">{day(c.created_at)}</td>
              <td className="td">{num(c.records_this_month)}</td><td className="td">{num(c.uploads)}</td><td className="td">{num(c.tokens)}</td>
              <td className="td">{usd(c.cost_usd)}</td><td className="td">{usd(c.reference_cost_usd)}</td><td className="td">{num(c.failures)}</td>
            </tr>
          ))}
        </Table>
      </Panel>
      <Panel title="Recent failures" flush>
        {d.errors.length ? (
          <Table head={["When", "Where", "Account", "Technical message", "Execution"]}>
            {d.errors.map((e, i) => (
              <tr key={i}><td className="td whitespace-nowrap">{dateTime(e.created_at)}</td><td className="td">{e.source}<span className="block text-muted">{e.node}</span></td><td className="td">{e.email ?? "–"}</td><td className="td min-w-64 break-words">{e.message}</td><td className="td font-mono text-xs">{e.execution_id ?? "–"}</td></tr>
            ))}
          </Table>
        ) : <p className="p-4 text-sm text-muted">No failures recorded.</p>}
      </Panel>
      <Panel title="Failure drill">
        <p className="mb-3 max-w-xl text-sm text-muted">For the demo: makes the next runs fail inside n8n, so you can show the customer message, the retry, and the entry in the table above.</p>
        <form action={toggleDrill}><input type="hidden" name="on" value={String(!drillOn)} /><SubmitButton quiet={!drillOn}>{drillOn ? "Turn the drill off" : "Turn the drill on"}</SubmitButton></form>
      </Panel>
    </>
  );
}
