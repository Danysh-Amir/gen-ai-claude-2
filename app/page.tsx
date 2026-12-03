import Link from "next/link";
import { PricingTable } from "@/components/pricing-table";
import { SiteFooter, SiteHeader } from "@/components/site";
import { Badge, Table } from "@/components/ui";

const SAMPLE = [
  ["TEE-BLK-M", "14 of 19 returns are size or fit mismatch", "High", "Check the size chart on the listing"],
  ["MUG-CER-01", "11 of 14 returns are damaged in delivery", "High", "Ask the courier and packer for evidence"],
  ["C-1042", "5 return claims. Worth reviewing; not proof of misuse", "Low", "Compare against order records"],
];

const STEPS = [
  ["Upload an export", "A CSV or Excel file of returns, with whatever columns your store or courier gives you."],
  ["Confirm the columns", "The columns are matched for you. You check the matches and see what is missing before anything runs."],
  ["Review what it is unsure about", "Each return is sorted by cause. Vague or conflicting ones wait for a person."],
  ["Act with evidence", "Open a pattern, read the records behind it, and approve or edit the drafted follow-up."],
];

export default function Home() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-4">
        <section className="grid grid-cols-1 gap-8 py-10 sm:py-16">
          <div className="max-w-2xl">
            <p className="text-sm font-medium text-accent">For small online shops that sell physical products</p>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Find out why orders come back, and what to check first.</h1>
            <p className="mt-4 text-base text-muted">
              ReturnSignal reads your returns export, sorts every record by cause, shows which products, vendors and couriers keep recurring,
              and drafts the follow-up for you to approve. Free for 100 records a month, $29 a month for 2,000.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/signup" className="btn">Create a free account</Link>
              <Link href="/pricing" className="btn-quiet">See plans</Link>
            </div>
          </div>
          <figure className="panel min-w-0">
            <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 text-sm">
              <span className="font-semibold">Findings</span>
              <Badge tone="warn">Sample data, not a real shop</Badge>
            </figcaption>
            <Table head={["Item", "Pattern", "Severity", "Suggested check"]}>
              {SAMPLE.map(([item, pattern, severity, check]) => (
                <tr key={item}>
                  <td className="td font-mono text-xs whitespace-nowrap">{item}</td>
                  <td className="td min-w-56">{pattern}</td>
                  <td className="td"><Badge tone={severity === "High" ? "danger" : "neutral"}>{severity}</Badge></td>
                  <td className="td min-w-48 text-muted">{check}</td>
                </tr>
              ))}
            </Table>
          </figure>
        </section>

        <section className="border-t border-line py-12">
          <h2 className="text-xl font-semibold tracking-tight">From a spreadsheet to a decision</h2>
          <ol className="mt-6 grid gap-x-8 gap-y-6 sm:grid-cols-2">
            {STEPS.map(([title, body], i) => (
              <li key={title} className="border-t border-ink/80 pt-3">
                <h3 className="text-sm font-semibold"><span className="mr-2 font-mono text-muted">{i + 1}</span>{title}</h3>
                <p className="mt-1 text-sm text-muted">{body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="border-t border-line py-12">
          <h2 className="text-xl font-semibold tracking-tight">What it will not do</h2>
          <p className="mt-3 max-w-2xl text-sm text-muted">
            It does not decide who is at fault from a return reason, lower a score on an unverified complaint, refuse a refund, or send anything
            without your approval. Scores show their sample size, and when there is not enough data it says so instead of guessing.
          </p>
        </section>

        <section className="border-t border-line py-12">
          <h2 className="mb-6 text-xl font-semibold tracking-tight">Plans</h2>
          <PricingTable />
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
