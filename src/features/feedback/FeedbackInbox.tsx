"use client";

import { useState } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Badge, Button, buttonClasses, Card, EmptyState, Icons, Notice, RadioCardGroup, SegmentedControl, Sheet, Textarea, type BadgeTone } from "@/design-system";
import { FEEDBACK_NOTE_MAX, FEEDBACK_STATUSES, type Feedback, type FeedbackKind, type FeedbackStatus } from "@/lib/feedback/feedback";
import { PageHeading } from "@/features/dashboard/components/Page";
import { useRunAction } from "@/features/dashboard/useRunAction";
import { updateFeedback } from "./actions";

type Filter = "open" | "all" | FeedbackStatus;

const statusTone: Record<FeedbackStatus, BadgeTone> = { new: "accent", to_fix: "warning", fixed: "success", no_change: "neutral" };
const kindTone: Record<FeedbackKind, BadgeTone> = { problem: "danger", unclear: "warning", idea: "accent", other: "neutral" };

/** Admin list of feedback (D49): read, mark what to fix, note what was done, download for the review. */
export function FeedbackInbox({ items, kept }: { items: Feedback[]; kept: boolean }) {
  const t = useTranslations("feedback.admin");
  const tf = useTranslations("feedback");
  const locale = useLocale();
  const [filter, setFilter] = useState<Filter>("open");
  const [editing, setEditing] = useState<Feedback | null>(null);

  const count = (s: FeedbackStatus) => items.filter((x) => x.status === s).length;
  const shown = items.filter((x) =>
    filter === "all" ? true : filter === "open" ? x.status === "new" || x.status === "to_fix" : x.status === filter,
  );

  return (
    <>
      <PageHeading
        title={t("title")}
        description={t("lead")}
        actions={
          <a
            href={`/api/feedback/export?locale=${locale}`}
            className={buttonClasses({ variant: "secondary", className: "whitespace-nowrap" })}
          >
            <Icons.Download />
            {t("download")}
          </a>
        }
      />

      <Notice tone="info" title={t("reviewTitle")} className="mt-6">
        <p>{t("reviewText")}</p>
      </Notice>
      {!kept && (
        <Notice tone="warning" title={t("notKeptTitle")} className="mt-4">
          <p>{t("notKeptText")}</p>
        </Notice>
      )}

      <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {FEEDBACK_STATUSES.map((s) => (
          <div key={s} className="rounded-md border border-border bg-surface p-4">
            <dt className="text-base text-fg-muted">{tf(`statuses.${s}`)}</dt>
            <dd className="mt-1 font-heading text-xl text-fg tabular-nums">{count(s)}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-6 overflow-x-auto">
        <SegmentedControl<Filter>
          label={t("filterLabel")}
          value={filter}
          onChange={setFilter}
          segments={[
            { value: "open", label: t("filters.open") },
            { value: "fixed", label: tf("statuses.fixed") },
            { value: "no_change", label: tf("statuses.no_change") },
            { value: "all", label: t("filters.all") },
          ]}
        />
      </div>

      {shown.length === 0 ? (
        <Card className="mt-6" padded={false}>
          <EmptyState icon={<Icons.MessageCircle />} title={t("emptyTitle")} description={t("emptyText")} />
        </Card>
      ) : (
        <ul className="mt-6 flex flex-col gap-4">
          {shown.map((x) => (
            <li key={x.id}>
              <FeedbackCard item={x} onEdit={() => setEditing(x)} />
            </li>
          ))}
        </ul>
      )}

      {editing && <EditSheet item={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function FeedbackCard({ item, onEdit }: { item: Feedback; onEdit: () => void }) {
  const t = useTranslations("feedback.admin");
  const tf = useTranslations("feedback");
  const format = useFormatter();
  return (
    <Card as="article" aria-labelledby={`fb-${item.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={statusTone[item.status]}>{tf(`statuses.${item.status}`)}</Badge>
        <Badge tone={kindTone[item.kind]}>{tf(`kinds.${item.kind}`)}</Badge>
        <span id={`fb-${item.id}`} className="text-base text-fg-muted">
          {format.dateTime(new Date(item.createdAt), { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}
          {" · "}
          {tf(`senders.${item.sender}`)}
        </span>
      </div>
      <p className="mt-3 text-lg whitespace-pre-wrap text-fg">{item.message}</p>
      <dl className="mt-3 grid gap-x-6 gap-y-1 text-base sm:grid-cols-[auto_1fr]">
        {item.page && (
          <>
            <dt className="text-fg-muted">{t("page")}</dt>
            <dd className="break-all text-fg">{item.page}</dd>
          </>
        )}
        {item.device && (
          <>
            <dt className="text-fg-muted">{t("device")}</dt>
            <dd className="text-fg">{item.device}</dd>
          </>
        )}
        <dt className="text-fg-muted">{t("language")}</dt>
        <dd className="text-fg">{item.locale === "nl" ? "Nederlands" : "English"}</dd>
        {item.contactEmail && (
          <>
            <dt className="text-fg-muted">{t("contact")}</dt>
            <dd className="text-fg">
              {item.contactName ? `${item.contactName} · ` : ""}
              <a href={`mailto:${item.contactEmail}`} className="text-accent underline underline-offset-4">
                {item.contactEmail}
              </a>
            </dd>
          </>
        )}
        {item.note && (
          <>
            <dt className="text-fg-muted">{t("note")}</dt>
            <dd className="whitespace-pre-wrap text-fg">{item.note}</dd>
          </>
        )}
      </dl>
      <div className="mt-4">
        <Button variant="secondary" leadingIcon={<Icons.Pencil />} onClick={onEdit} aria-label={t("updateNamed", { date: format.dateTime(new Date(item.createdAt), { day: "numeric", month: "long" }) })}>
          {t("update")}
        </Button>
      </div>
    </Card>
  );
}

function EditSheet({ item, onClose }: { item: Feedback; onClose: () => void }) {
  const t = useTranslations("feedback.admin");
  const tf = useTranslations("feedback");
  const { pending, exec } = useRunAction("admin");
  const [status, setStatus] = useState<FeedbackStatus>(item.status);
  const [note, setNote] = useState(item.note);
  return (
    <Sheet
      open
      onClose={onClose}
      title={t("editTitle")}
      description={item.message.length > 140 ? `${item.message.slice(0, 140)}…` : item.message}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button disabled={pending} onClick={() => exec(() => updateFeedback(item.id, { status, note }), { success: t("saved"), onSuccess: onClose })}>
            {t("save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 pb-2">
        <RadioCardGroup
          legend={t("statusLegend")}
          name="status"
          value={status}
          onChange={(v) => setStatus(v as FeedbackStatus)}
          options={FEEDBACK_STATUSES.map((s) => ({ value: s, title: tf(`statuses.${s}`), description: t(`statusHelp.${s}`) }))}
        />
        <Textarea label={t("noteLabel")} hint={t("noteHint")} optional value={note} maxLength={FEEDBACK_NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
      </div>
    </Sheet>
  );
}
