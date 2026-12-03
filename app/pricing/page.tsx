import type { Metadata } from "next";
import { PricingTable } from "@/components/pricing-table";
import { SiteFooter, SiteHeader } from "@/components/site";

export const metadata: Metadata = { title: "Pricing" };

export default function Pricing() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 py-12">
        <h1 className="text-2xl font-semibold tracking-tight">Pricing</h1>
        <p className="mt-2 mb-8 text-sm text-muted">
          A record is one return row imported into your account. The limit resets on the 1st of each month. Re-uploading a row you already
          imported does not count again. This is a test checkout: upgrading changes your plan, and no money is taken.
        </p>
        <PricingTable />
      </main>
      <SiteFooter />
    </>
  );
}
