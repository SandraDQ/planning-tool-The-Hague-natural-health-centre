"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button, Card, Checkbox } from "@/design-system";
import type { Id, Locale, Therapy } from "@/lib/domain/types";
import { saveMyTherapies } from "@/features/dashboard/actions/therapist";
import { useRunAction } from "@/features/dashboard/useRunAction";

/**
 * The therapist ticks their own therapies (D53). Big tick boxes, one main button, and
 * the setup's "next step" card below (D30, D55). A therapy used by a live treatment stays ticked.
 */
export function TherapiesPicker({
  therapies,
  chosen,
  inUse,
}: {
  therapies: Therapy[];
  chosen: Id[];
  /** therapyId → name of a live treatment that uses it. */
  inUse: Record<Id, string>;
}) {
  const t = useTranslations("onboarding.therapies");
  const locale = useLocale() as Locale;
  const { pending, exec } = useRunAction("therapist");
  const [ids, setIds] = useState<Id[]>(chosen);
  const [tried, setTried] = useState(false);
  const none = ids.length === 0;

  const toggle = (id: Id, on: boolean) => {
    setIds(on ? [...ids, id] : ids.filter((x) => x !== id));
  };

  return (
    <Card as="section" className="mt-6">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (none) return;
          exec(() => saveMyTherapies(ids), { success: t("saved") });
        }}
      >
        <fieldset
          aria-describedby={tried && none ? "therapies-error" : undefined}
        >
          <legend className="text-lg">{t("legend")}</legend>
          <div className="mt-2 grid gap-x-6 sm:grid-cols-2">
            {therapies.map((x) => {
              const usedBy = inUse[x.id];
              const on = ids.includes(x.id);
              return (
                <Checkbox
                  key={x.id}
                  label={x.name[locale]}
                  checked={on}
                  disabled={Boolean(usedBy) && on}
                  description={
                    usedBy ? t("inUse", { name: usedBy }) : undefined
                  }
                  onChange={(e) => toggle(x.id, e.target.checked)}
                />
              );
            })}
          </div>
        </fieldset>
        {tried && none && (
          <p
            id="therapies-error"
            role="alert"
            className="mt-3 text-lg text-danger"
          >
            {t("noneError")}
          </p>
        )}
        <Button type="submit" size="lg" className="mt-5" disabled={pending}>
          {t("save")}
        </Button>
      </form>
    </Card>
  );
}
