"use client";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-lg px-4 py-16">
      <h1 className="text-xl font-semibold">This page could not be loaded</h1>
      <p className="mt-2 text-sm text-muted">Something failed on our side or the database did not answer. Your saved data is not affected.</p>
      <button onClick={() => retry()} className="btn mt-4">Try again</button>
    </div>
  );
}
