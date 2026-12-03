"use client";

import { useFormStatus } from "react-dom";

export function SubmitButton({ children, pending = "Working…", quiet, name, value }: {
  children: React.ReactNode; pending?: string; quiet?: boolean; name?: string; value?: string;
}) {
  const status = useFormStatus();
  return (
    <button type="submit" name={name} value={value} disabled={status.pending} className={quiet ? "btn-quiet" : "btn"}>
      {status.pending ? pending : children}
    </button>
  );
}
