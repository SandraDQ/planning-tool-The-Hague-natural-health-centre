import { getTranslations } from "next-intl/server";
import { ButtonLink, Card, Icons } from "@/design-system";
import type { Session } from "@/lib/domain/types";
import { therapistSetup, type SetupStepId } from "./setup";

/**
 * At the bottom of each setup screen while setup isn't finished: one big button to the next
 * open step, so a new therapist can fill in everything in one go (D55) instead of going back
 * to the list each time.
 */
export async function SetupNext({
  session,
  current,
}: {
  session: Session;
  current: SetupStepId;
}) {
  const { steps, done, total } = await therapistSetup(session);
  if (done >= total) return null;
  const t = await getTranslations("setup");
  const at = steps.findIndex((s) => s.id === current);
  const open = (s: (typeof steps)[number]) =>
    !s.done && !s.later && s.href && s.id !== "tour";
  const next =
    steps.slice(at + 1).find(open) ??
    steps.slice(0, Math.max(at, 0)).find(open);
  return (
    <Card
      as="section"
      aria-labelledby="setup-next"
      className="mt-8 border-accent bg-surface-2"
    >
      <p id="setup-next" className="text-lg font-bold">
        {t("progress", { done, total })}
      </p>
      <p className="mt-1 text-lg">
        {next
          ? t("nextIs", { step: t(`steps.${next.id}.title`) })
          : t("nextNone")}
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        {next && (
          <ButtonLink
            href={next.href!}
            size="lg"
            trailingIcon={<Icons.ChevronRight />}
          >
            {t("nextButton")}
          </ButtonLink>
        )}
        <ButtonLink href="/therapist/setup" size="lg" variant="secondary">
          {t("backToList")}
        </ButtonLink>
      </div>
    </Card>
  );
}
