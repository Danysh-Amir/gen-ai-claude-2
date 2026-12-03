// Mirrors the plan_limits table; the database is what actually enforces these.
export const PLANS = [
  {
    id: "starter", name: "Starter", price: 0, records: 100,
    summary: "For checking whether the patterns are useful to you.",
    includes: ["100 return records a month", "Cause classification with a review queue", "Scorecards, findings and draft follow-ups", "Weekly summary"],
  },
  {
    id: "growth", name: "Growth", price: 29, records: 2000,
    summary: "For shops that process returns every day.",
    includes: ["2,000 return records a month", "Everything in Starter", "Room for large monthly exports", "Full history across uploads"],
  },
] as const;
