import Link from "next/link";
import { reviewIncident } from "@/app/app/actions";
import { SubmitButton } from "@/components/submit-button";
import { Badge, Empty, Flash, PageHeader, Panel, Table } from "@/components/ui";
import { CATEGORIES, day, money } from "@/lib/format";
import { requireUser } from "@/lib/session";

const PAGE = 25;
const options = Object.entries(CATEGORIES).map(([value, label]) => <option key={value} value={value}>{label}</option>);

export default async function Incidents({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { supabase, profile } = await requireUser();
  const params = await searchParams;
  const review = params.view === "review";
  const page = Math.max(1, Number(params.page) || 1);

  let query = supabase.from("incidents").select("*", { count: "exact" }).eq("user_id", profile.id);
  if (review) query = query.eq("needs_review", true).eq("review_status", "pending");
  if (params.category && params.category in CATEGORIES) query = query.eq("category", params.category);
  if (params.sku) query = query.eq("sku", params.sku);
  const { data: rows, count, error } = await query.order("created_at", { ascending: false }).order("row_no").range((page - 1) * PAGE, page * PAGE - 1);
  if (error) throw new Error("incidents");

  const link = (p: number) => `?${new URLSearchParams({ ...(review ? { view: "review" } : {}), ...(params.category ? { category: params.category } : {}), ...(params.sku ? { sku: params.sku } : {}), page: String(p) })}`;
  const tab = (active: boolean) => `rounded-md px-3 py-1.5 text-sm ${active ? "bg-accent-soft font-medium text-accent-strong" : "text-muted hover:text-ink"}`;

  return (
    <>
      <PageHeader title="Returns" description="Each record with the cause it was sorted into. Your decisions replace the model's." />
      <Flash params={params} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href="/app/incidents" className={tab(!review)}>All records</Link>
        <Link href="/app/incidents?view=review" className={tab(review)}>Review queue</Link>
        {!review && (
          <form className="ml-auto flex flex-wrap gap-2">
            <select name="category" aria-label="Cause" defaultValue={params.category ?? ""} className="field w-52"><option value="">All causes</option>{options}</select>
            <input name="sku" aria-label="SKU" placeholder="SKU" defaultValue={params.sku ?? ""} className="field w-36" />
            <button className="btn-quiet">Filter</button>
          </form>
        )}
      </div>

      {!rows.length ? (
        <Empty title={review ? "Nothing waiting for review" : "No records match"} body={review ? "Records the model is unsure about appear here." : "Change the filter, or upload a returns file."} />
      ) : review ? (
        <ul className="grid gap-3">
          {rows.map((r) => (
            <li key={r.id} className="panel p-4">
              <p className="text-xs text-muted"><span className="font-mono">{r.order_id ?? "no order ID"}</span> · {r.product ?? r.sku ?? "unknown product"} · {day(r.incident_date)}</p>
              <p className="mt-2 text-sm">{r.reason_raw ?? <span className="text-muted">No reason given</span>}</p>
              {r.notes_raw && <p className="mt-1 text-sm text-muted">Note: {r.notes_raw}</p>}
              <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                {r.suspicious_input && <Badge tone="danger">Text tries to instruct the AI</Badge>}
                Model suggestion: {CATEGORIES[r.category] ?? "none"} ({Math.round((r.confidence ?? 0) * 100)}% sure). {r.ai_rationale}
              </p>
              <form action={reviewIncident} className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
                <input type="hidden" name="id" value={r.id} /><input type="hidden" name="previous" value={r.category ?? ""} />
                <select name="category" aria-label="Correct cause" defaultValue={r.category ?? "unknown"} className="field w-56">{options}</select>
                <SubmitButton pending="Saving…">Save decision</SubmitButton>
              </form>
            </li>
          ))}
        </ul>
      ) : (
        <Panel flush>
          <Table head={["Order", "Product", "What was said", "Cause", "Refund", "Date"]}>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="td font-mono text-xs whitespace-nowrap">{r.order_id ?? "–"}</td>
                <td className="td"><span className="font-mono text-xs">{r.sku ?? "–"}</span><br /><span className="text-muted">{r.product}</span></td>
                <td className="td min-w-56">{r.reason_raw}{r.notes_raw && <span className="block text-muted">{r.notes_raw}</span>}</td>
                <td className="td">
                  {r.category ? CATEGORIES[r.category] : <span className="text-muted">Not classified</span>}
                  <span className="mt-1 block">{r.review_status === "pending" && r.needs_review ? <Badge tone="warn">needs review</Badge> : r.review_status === "corrected" || r.review_status === "confirmed" ? <Badge tone="ok">checked by you</Badge> : null}</span>
                </td>
                <td className="td whitespace-nowrap">{money(r.refund_amount)}</td>
                <td className="td whitespace-nowrap">{day(r.incident_date)}</td>
              </tr>
            ))}
          </Table>
        </Panel>
      )}
      {(count ?? 0) > PAGE && (
        <nav aria-label="Pages" className="mt-3 flex items-center gap-3 text-sm text-muted">
          {page > 1 && <Link href={link(page - 1)} className="btn-quiet">Previous</Link>}
          Page {page} of {Math.ceil((count ?? 0) / PAGE)}
          {page * PAGE < (count ?? 0) && <Link href={link(page + 1)} className="btn-quiet">Next</Link>}
        </nav>
      )}
    </>
  );
}
