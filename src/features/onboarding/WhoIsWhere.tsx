import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import {
  Avatar,
  Badge,
  ButtonLink,
  Card,
  Icons,
  cn,
  dayToDate,
} from "@/design-system";
import { Link } from "@/i18n/navigation";
import type { BlockTemplate, Locale, Therapy } from "@/lib/domain/types";
import type { CentreOverview } from "@/lib/server/extensions";
import {
  addDays,
  localToIso,
  localTime,
  overlaps,
} from "@/features/dashboard/time";
import { roomTitle } from "@/features/dashboard/rooms";

/**
 * "Who is where" (D54): one card per room for the chosen day (private room: whose it is;
 * shared room: who holds each block), then everyone at the centre with their therapies.
 * Big text, a simple day strip, no client details anywhere.
 */
export async function WhoIsWhere({
  view,
  templates,
  therapies,
  day,
  today,
  days,
}: {
  view: CentreOverview;
  templates: BlockTemplate[];
  therapies: Therapy[];
  day: string;
  today: string;
  days: string[];
}) {
  const [t, format, locale] = await Promise.all([
    getTranslations("onboarding.centre"),
    getFormatter(),
    getLocale(),
  ]);
  const loc = locale as Locale;
  const people = new Map(view.colleagues.map((c) => [c.id, c]));
  const therapyName = new Map(therapies.map((x) => [x.id, x.name[loc]]));
  const roomNumber = new Map(view.rooms.map((r) => [r.id, r.number]));
  const nameOf = (id: string | null) => (id ? people.get(id) : undefined);
  const longDay = (d: string) =>
    format.dateTime(dayToDate(d), {
      weekday: "long",
      day: "numeric",
      month: "long",
    });
  const href = (d: string) => `/therapist/centre?day=${d}`;

  return (
    <div className="mt-6 flex flex-col gap-8">
      {/* Day strip: one tap per day, plus previous / next week */}
      <nav aria-label={t("dayLabel")} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <ButtonLink
            href={href(addDays(days[0], -7))}
            variant="secondary"
            leadingIcon={<Icons.ChevronLeft />}
          >
            {t("prevWeek")}
          </ButtonLink>
          {day !== today && (
            <ButtonLink href={href(today)} variant="ghost">
              {t("today")}
            </ButtonLink>
          )}
          <ButtonLink
            href={href(addDays(days[0], 7))}
            variant="secondary"
            trailingIcon={<Icons.ChevronRight />}
          >
            {t("nextWeek")}
          </ButtonLink>
        </div>
        <ul className="grid grid-cols-7 gap-1 sm:gap-2">
          {days.map((d) => {
            const current = d === day;
            return (
              <li key={d}>
                <Link
                  href={href(d)}
                  aria-current={current ? "date" : undefined}
                  aria-label={longDay(d)}
                  className={cn(
                    "flex min-h-16 flex-col items-center justify-center rounded-md border px-1 text-center transition-colors duration-150",
                    current
                      ? "border-accent bg-accent text-on-accent"
                      : "border-border bg-surface hover:border-accent",
                  )}
                >
                  <span className="text-sm">
                    {format
                      .dateTime(dayToDate(d), { weekday: "short" })
                      .replace(".", "")}
                  </span>
                  <span className="text-lg font-bold">
                    {format.dateTime(dayToDate(d), { day: "numeric" })}
                  </span>
                  {d === today && (
                    <span
                      className={cn("text-xs", current ? "" : "text-accent")}
                    >
                      {t("today")}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <section aria-labelledby="rooms-title">
        <h2 id="rooms-title" className="text-lg first-letter:uppercase">
          {t("roomsTitle", { day: longDay(day) })}
        </h2>
        <ul className="mt-3 grid gap-4 md:grid-cols-2">
          {view.rooms.map((room) => {
            const title = roomTitle(
              room.number,
              room.name,
              t("roomNumber", { number: room.number }),
            );
            if (room.kind === "private") {
              const holder = nameOf(room.privateTherapistId);
              return (
                <li key={room.id}>
                  <Card className="h-full">
                    <h3 className="font-heading text-lg">{title}</h3>
                    {holder ? (
                      <div className="mt-3 flex items-center gap-3">
                        <Avatar name={holder.displayName} />
                        <div>
                          <p className="text-lg">
                            {holder.me
                              ? t("ownRoomYou")
                              : t("ownRoom", { name: holder.displayName })}
                          </p>
                          <p className="text-base text-fg-muted">
                            {t("everyDay")}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-3 text-lg">{t("free")}</p>
                    )}
                  </Card>
                </li>
              );
            }
            const dayRange = {
              start: localToIso(day, "00:00"),
              end: localToIso(addDays(day, 1), "00:00"),
            };
            const blocks = view.blocks.filter(
              (b) => b.roomId === room.id && overlaps(b.period, dayRange),
            );
            const rows = templates.map((tpl) => {
              const slot = {
                start: localToIso(day, tpl.startTime),
                end: localToIso(day, tpl.endTime),
              };
              return {
                key: tpl.id,
                start: tpl.startTime,
                end: tpl.endTime,
                block: blocks.find((b) => overlaps(b.period, slot)),
              };
            });
            // Blocks at other times than the standard ones.
            for (const b of blocks) {
              if (!rows.some((r) => r.block?.id === b.id))
                rows.push({
                  key: b.id,
                  start: localTime(b.period.start),
                  end: localTime(b.period.end),
                  block: b,
                });
            }
            rows.sort((a, b) => a.start.localeCompare(b.start));
            return (
              <li key={room.id}>
                <Card className="h-full">
                  <h3 className="font-heading text-lg">{title}</h3>
                  <p className="text-base text-fg-muted">{t("shared")}</p>
                  {rows.length === 0 ? (
                    <p className="mt-3 text-lg">{t("noBlockTimes")}</p>
                  ) : (
                    <ul className="mt-3 flex flex-col divide-y divide-border">
                      {rows.map((r) => {
                        const holder = nameOf(r.block?.therapistId ?? null);
                        return (
                          <li
                            key={r.key}
                            className="flex min-h-14 items-center gap-3 py-2"
                          >
                            <span className="w-28 shrink-0 text-base tabular-nums">
                              {r.start}–{r.end}
                            </span>
                            {r.block ? (
                              <span className="flex min-w-0 flex-1 items-center gap-2">
                                <Avatar
                                  name={holder?.displayName ?? "?"}
                                  size="sm"
                                />
                                <span className="min-w-0 text-lg">
                                  {holder?.displayName ?? "—"}
                                </span>
                                {holder?.me && (
                                  <Badge tone="accent">{t("you")}</Badge>
                                )}
                              </span>
                            ) : (
                              <Badge tone="success">{t("free")}</Badge>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="colleagues-title">
        <h2 id="colleagues-title" className="text-lg">
          {t("colleaguesTitle")}
        </h2>
        <p className="mt-1 text-lg text-fg-muted">{t("colleaguesLead")}</p>
        <ul className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {view.colleagues.map((c) => (
            <li key={c.id}>
              <Card className="flex h-full items-start gap-4">
                <Avatar name={c.displayName} />
                <div className="min-w-0">
                  <p className="text-lg">
                    {c.displayName}{" "}
                    {c.me && <Badge tone="accent">{t("you")}</Badge>}
                  </p>
                  <p className="text-base">
                    {c.therapyIds
                      .map((id) => therapyName.get(id))
                      .filter(Boolean)
                      .join(", ") || t("noTherapies")}
                  </p>
                  <p className="mt-1 flex items-center gap-1.5 text-base text-fg-muted">
                    <Icons.Door className="size-5 shrink-0" />
                    {c.privateRoomIds.length
                      ? t("hasRoom", {
                          rooms: c.privateRoomIds
                            .map((id) =>
                              t("roomNumber", {
                                number: roomNumber.get(id) ?? "?",
                              }),
                            )
                            .join(", "),
                        })
                      : t("usesShared")}
                  </p>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
