export const CATEGORIES: Record<string, string> = {
  size_fit: "Size or fit mismatch",
  not_as_described: "Not as described",
  defect_quality: "Defect or quality",
  damaged_delivery: "Damaged in delivery",
  wrong_missing: "Wrong or missing item",
  delivery_delay: "Delay or failed delivery",
  change_of_mind: "Change of mind",
  unusual_activity: "Unusual activity",
  unknown: "Unknown or conflicting",
};

export const FIELDS: { key: string; label: string; hint: string }[] = [
  { key: "order_id", label: "Order ID", hint: "Needed with or instead of SKU" },
  { key: "sku", label: "SKU", hint: "Product code" },
  { key: "product", label: "Product name", hint: "" },
  { key: "reason", label: "Return reason", hint: "Needed with or instead of notes" },
  { key: "notes", label: "Support notes", hint: "" },
  { key: "refund_amount", label: "Refund amount", hint: "" },
  { key: "date", label: "Date", hint: "" },
  { key: "customer_ref", label: "Customer", hint: "For repeat-claim patterns" },
  { key: "vendor_ref", label: "Vendor", hint: "For vendor scorecards" },
  { key: "rider_ref", label: "Rider or courier", hint: "For delivery scorecards" },
];

export const money = (n: number | string | null | undefined) =>
  n == null ? "–" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(Number(n));

export const num = (n: number | string | null | undefined, digits = 0) =>
  n == null ? "–" : new Intl.NumberFormat("en-US", { maximumFractionDigits: digits }).format(Number(n));

export const day = (value: string | null | undefined) =>
  value ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Karachi" }).format(new Date(value)) : "–";

export const dateTime = (value: string | null | undefined) =>
  value ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Karachi" }).format(new Date(value)) : "–";
