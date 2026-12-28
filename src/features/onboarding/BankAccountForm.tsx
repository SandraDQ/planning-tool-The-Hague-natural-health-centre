"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Card, Notice, TextField } from "@/design-system";
import { formatIban, isValidIban } from "@/lib/iban";
import type { PayoutMasked } from "@/lib/server/extensions";
import { saveMyPayout } from "@/features/dashboard/actions/therapist";
import { useRunAction } from "@/features/dashboard/useRunAction";

/**
 * Bank account step (D61). The IBAN is checked as it's typed (mod-97), saved on the server,
 * and only ever shown back masked. Big fields, one main button (D30).
 */
export function BankAccountForm({
  current,
  defaultHolder,
}: {
  current: PayoutMasked | null;
  defaultHolder: string;
}) {
  const t = useTranslations("onboarding.bank");
  const { pending, exec } = useRunAction("therapist");
  const [saved, setSaved] = useState<PayoutMasked | null>(current);
  const [editing, setEditing] = useState(!current);
  const [holder, setHolder] = useState(current?.accountHolder ?? defaultHolder);
  const [iban, setIban] = useState("");
  const [tried, setTried] = useState(false);
  const ibanOk = isValidIban(iban);
  const holderOk = holder.trim().length > 0;

  if (saved && !editing) {
    return (
      <Card as="section" className="mt-6">
        <Notice tone="success" title={t("savedTitle")}>
          <span className="text-lg">{t("savedText")}</span>
        </Notice>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-base text-fg-muted">{t("holder")}</dt>
            <dd className="text-lg">{saved.accountHolder}</dd>
          </div>
          <div>
            <dt className="text-base text-fg-muted">{t("iban")}</dt>
            <dd className="text-lg tabular-nums">{saved.ibanMasked}</dd>
          </div>
        </dl>
        <Button
          size="lg"
          variant="secondary"
          className="mt-5"
          onClick={() => {
            setIban("");
            setTried(false);
            setEditing(true);
          }}
        >
          {t("change")}
        </Button>
      </Card>
    );
  }

  return (
    <Card as="section" className="mt-6">
      <form
        className="flex flex-col gap-4"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (!ibanOk || !holderOk) return;
          exec(() => saveMyPayout({ iban, accountHolder: holder.trim() }), {
            success: t("savedTitle"),
            onSuccess: (data) => {
              setSaved(data);
              setIban("");
              setEditing(false);
            },
          });
        }}
      >
        <TextField
          label={t("holder")}
          value={holder}
          onChange={(e) => setHolder(e.target.value)}
          hint={t("holderHint")}
          error={tried && !holderOk ? t("holderError") : undefined}
        />
        <TextField
          label={t("iban")}
          value={iban}
          inputMode="text"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="NL00 BANK 0123 4567 89"
          onChange={(e) => setIban(e.target.value)}
          onBlur={() => ibanOk && setIban(formatIban(iban))}
          hint={iban && ibanOk ? t("ibanOk") : t("ibanHint")}
          error={tried && !ibanOk ? t("ibanError") : undefined}
        />
        <p className="text-lg">{t("privacy")}</p>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" size="lg" disabled={pending}>
            {t("save")}
          </Button>
          {saved && (
            <Button size="lg" variant="ghost" onClick={() => setEditing(false)}>
              {t("cancel")}
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}
