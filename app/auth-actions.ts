"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/supabase";

const back = (page: string, message: string, kind = "error") => redirect(`/${page}?${kind}=${encodeURIComponent(message)}`);

const credentials = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(8, "The password needs at least 8 characters."),
});

const safeNext = (value: FormDataEntryValue | null) =>
  typeof value === "string" && /^\/(app|admin)(\/|$)/.test(value) ? value : "/app";

export async function signIn(form: FormData) {
  const parsed = credentials.safeParse(Object.fromEntries(form));
  if (!parsed.success) return back("login", parsed.error.issues[0].message);
  const supabase = await db();
  const { error } = await supabase.auth.signInWithPassword(parsed.data).catch(() => ({ error: { message: "unreachable" } }));
  if (error) {
    return back("login", error.message === "Invalid login credentials"
      ? "That email and password do not match."
      : "Sign-in failed. Please try again in a moment.");
  }
  redirect(safeNext(form.get("next")));
}

export async function signUp(form: FormData) {
  const parsed = credentials.safeParse(Object.fromEntries(form));
  if (!parsed.success) return back("signup", parsed.error.issues[0].message);
  const company = String(form.get("company") ?? "").trim().slice(0, 80);
  const supabase = await db();
  const result = await supabase.auth.signUp({ ...parsed.data, options: { data: { company } } }).catch(() => null);
  if (!result) return back("signup", "Sign-up failed. Please try again in a moment.");
  if (result.error) return back("signup", result.error.message);
  if (!result.data.session) return back("login", "Account created. Confirm the link sent to your email, then sign in.", "notice");
  redirect("/app/onboarding");
}

export async function signOut() {
  const supabase = await db();
  await supabase.auth.signOut();
  redirect("/");
}
