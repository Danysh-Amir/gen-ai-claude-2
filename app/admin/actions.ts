"use server";

import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/session";

export async function toggleDrill(form: FormData) {
  const { supabase } = await requireOwner();
  const on = form.get("on") === "true";
  const { error } = await supabase.rpc("set_setting", { p_key: "failure_drill", p_value: on });
  redirect(`/admin?${error ? "error=" + encodeURIComponent("Could not change the drill.") : "notice=" + encodeURIComponent(on ? "Failure drill is ON. The next analysis or investigation will fail on purpose." : "Failure drill is off.")}`);
}

export async function saveEconomics(form: FormData) {
  const { supabase } = await requireOwner();
  const values: [string, unknown][] = [
    ["usd_pkr", Number(form.get("usd_pkr"))],
    ["fixed_costs_usd", Number(form.get("fixed_costs_usd"))],
    ["reference_price", { input_per_m: Number(form.get("input_per_m")), output_per_m: Number(form.get("output_per_m")) }],
  ];
  if ([form.get("usd_pkr"), form.get("fixed_costs_usd"), form.get("input_per_m"), form.get("output_per_m")].some((v) => !(Number(v) >= 0))) {
    redirect("/admin/economics?error=" + encodeURIComponent("Enter numbers of zero or more."));
  }
  for (const [key, value] of values) {
    const { error } = await supabase.rpc("set_setting", { p_key: key, p_value: value });
    if (error) redirect("/admin/economics?error=" + encodeURIComponent("Could not save."));
  }
  redirect("/admin/economics?notice=Saved.");
}
