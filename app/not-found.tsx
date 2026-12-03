import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-lg px-4 py-16">
      <h1 className="text-xl font-semibold">Not found</h1>
      <p className="mt-2 text-sm text-muted">This page does not exist, or it belongs to another account.</p>
      <Link href="/app" className="btn mt-4">Go to your dashboard</Link>
    </div>
  );
}
