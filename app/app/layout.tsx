import { signOut } from "@/app/auth-actions";
import { Nav } from "@/components/nav";
import { Wordmark } from "@/components/site";
import { requireUser, type Usage } from "@/lib/session";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase, profile } = await requireUser();
  const [usageResult, review, drafts] = await Promise.all([
    supabase.rpc("usage_summary"),
    supabase.from("incidents").select("id", { count: "exact", head: true }).eq("user_id", profile.id).eq("needs_review", true).eq("review_status", "pending"),
    supabase.from("drafts").select("id", { count: "exact", head: true }).eq("user_id", profile.id).eq("status", "pending"),
  ]);
  const usage = usageResult.data as Usage | null;
  const items = [
    { href: "/app", label: "Dashboard" },
    { href: "/app/uploads", label: "Uploads" },
    { href: "/app/incidents", label: "Returns", count: review.count ?? 0 },
    { href: "/app/findings", label: "Findings" },
    { href: "/app/scorecards", label: "Scorecards" },
    { href: "/app/approvals", label: "Approvals", count: drafts.count ?? 0 },
    { href: "/app/digests", label: "Weekly summaries" },
    { href: "/app/settings", label: "Plan and settings" },
    ...(profile.role === "owner" ? [{ href: "/admin", label: "Owner admin" }] : []),
  ];
  return (
    <div className="md:flex md:min-h-screen">
      <aside className="border-b border-line bg-surface p-3 md:w-60 md:shrink-0 md:border-r md:border-b-0">
        <div className="mb-3 flex items-center justify-between px-1 md:mb-5">
          <Wordmark href="/app" />
          <form action={signOut} className="md:hidden"><button className="text-sm text-muted">Sign out</button></form>
        </div>
        <Nav items={items} />
        <div className="mt-6 hidden border-t border-line px-1 pt-4 text-xs text-muted md:block">
          <p className="truncate font-medium text-ink">{profile.company || profile.email}</p>
          {usage && (
            <>
              <p className="mt-2">{usage.label}: {usage.used} of {usage.limit} records this month</p>
              <div className="mt-1.5 h-1 rounded bg-line"><div className="h-1 rounded bg-accent" style={{ width: `${Math.min(100, (usage.used / usage.limit) * 100)}%` }} /></div>
            </>
          )}
          <form action={signOut} className="mt-4"><button className="text-sm hover:text-ink">Sign out</button></form>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-8"><div className="mx-auto max-w-5xl">{children}</div></main>
    </div>
  );
}
