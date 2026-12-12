"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { clientUUID } from "@/lib/client-uuid";

export function WorkshopContributionForm({ label, submitLabel, maxLength, pending, onSubmit, submissionScope }: {
  label: string;
  submitLabel: string;
  maxLength: number;
  pending: boolean;
  onSubmit: (id: string, body: string) => Promise<boolean>;
  submissionScope?: string;
}) {
  const [body, setBody] = useState("");
  const attempt = useRef<{ id: string; scope?: string } | null>(null);
  return (
    <form className="grid gap-2" onSubmit={async (event) => {
      event.preventDefault();
      if (pending || !body.trim()) return;
      if (!attempt.current || attempt.current.scope !== submissionScope) {
        attempt.current = { id: clientUUID(), scope: submissionScope };
      }
      if (await onSubmit(attempt.current.id, body)) {
        attempt.current = null;
        setBody("");
      }
    }}>
      <label className="grid gap-1">
        <span className="font-medium">{label}</span>
        <Textarea maxLength={maxLength} value={body} disabled={pending} onChange={(event) => {
          attempt.current = null;
          setBody(event.target.value);
        }} required />
      </label>
      <Button type="submit" className="justify-self-start" disabled={pending || !body.trim()}>{submitLabel}</Button>
    </form>
  );
}
