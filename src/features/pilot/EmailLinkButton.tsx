"use client";

import { useState, useTransition } from "react";
import { Button } from "@/design-system";
import { emailLoginLinkAction, type EmailLinkResult } from "./actions";

/** Admin, pilot (D64): e-mails the therapist their sign-in link and says what happened. */
export function EmailLinkButton({ therapistId, label, results }: { therapistId: string; label: string; results: Record<EmailLinkResult, string> }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<EmailLinkResult | null>(null);
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        type="button"
        variant="secondary"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setResult(await emailLoginLinkAction(therapistId).catch((): EmailLinkResult => "failed"));
          })
        }
      >
        {label}
      </Button>
      <p role="status" className="text-base text-fg-muted">
        {result ? results[result] : ""}
      </p>
    </div>
  );
}
