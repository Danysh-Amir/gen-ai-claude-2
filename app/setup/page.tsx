import { SiteHeader } from "@/components/site";

export default function Setup() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-lg px-4 py-16">
        <h1 className="text-xl font-semibold">Sign-in is temporarily unavailable</h1>
        <p className="mt-2 text-sm text-muted">The site is missing part of its configuration. Please try again later.</p>
      </main>
    </>
  );
}
