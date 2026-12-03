import { Nav } from "@/components/nav";
import { Wordmark } from "@/components/site";
import { requireOwner } from "@/lib/session";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  return (
    <div className="md:flex md:min-h-screen">
      <aside className="border-b border-line bg-surface p-3 md:w-60 md:shrink-0 md:border-r md:border-b-0">
        <div className="mb-3 px-1 md:mb-5"><Wordmark href="/app" /></div>
        <Nav items={[{ href: "/admin", label: "Customers and failures" }, { href: "/admin/economics", label: "The numbers" }, { href: "/app", label: "Back to app" }]} />
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-8"><div className="mx-auto max-w-5xl">{children}</div></main>
    </div>
  );
}
