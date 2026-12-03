import Link from "next/link";
import { PLANS } from "@/lib/plans";

export function PricingTable() {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {PLANS.map((plan) => (
        <div key={plan.id} className="panel flex flex-col p-5">
          <h3 className="text-base font-semibold">{plan.name}</h3>
          <p className="mt-1 text-sm text-muted">{plan.summary}</p>
          <p className="mt-4 text-3xl font-semibold tracking-tight">${plan.price}<span className="text-sm font-normal text-muted"> / month</span></p>
          <ul className="mt-4 flex-1 divide-y divide-line border-y border-line text-sm">
            {plan.includes.map((line) => <li key={line} className="py-2">{line}</li>)}
          </ul>
          <Link href="/signup" className={`${plan.price ? "btn-quiet" : "btn"} mt-4`}>
            {plan.price ? "Create account, then upgrade" : "Start free"}
          </Link>
        </div>
      ))}
    </div>
  );
}
