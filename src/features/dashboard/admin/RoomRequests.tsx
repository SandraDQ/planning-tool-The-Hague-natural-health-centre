"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Badge, Button, ButtonLink, Card, EmptyState, Icons, Sheet, Textarea, dayToDate } from "@/design-system";
import type { Room } from "@/lib/domain/types";
import type { RoomRequest } from "@/lib/server/extensions";
import { decideRoomRequest } from "../actions/admin";
import { localDay, localTime } from "../time";
import { useRunAction } from "../useRunAction";
import { roomTitle } from "../rooms";

/**
 * The owner's list of room requests: each one says who, which room, when and what for,
 * with one clear "Approve" button and a "Say no" that asks for an optional reason.
 */
export function RoomRequests({ requests, rooms }: { requests: RoomRequest[]; rooms: Room[] }) {
  const t = useTranslations("admin.requests");
  const tr = useTranslations("admin.rooms");
  const [declining, setDeclining] = useState<RoomRequest | null>(null);
  const roomOf = new Map(rooms.map((r) => [r.id, r]));
  const roomName = (id: string) => {
    const r = roomOf.get(id);
    return r ? roomTitle(r.number, r.name, tr("roomNumber", { number: r.number })) : "—";
  };
  const waiting = requests.filter((r) => r.status === "requested");
  const decided = requests.filter((r) => r.status !== "requested");
  const approvalRooms = rooms.filter((r) => r.active && r.kind === "shared" && r.requiresApproval);

  return (
    <div className="mt-8 flex flex-col gap-10">
      <section aria-labelledby="waiting-title">
        <h2 id="waiting-title" className="text-lg">
          {t("waitingTitle", { count: waiting.length })}
        </h2>
        {waiting.length === 0 ? (
          <Card className="mt-4">
            <EmptyState
              icon={<Icons.Check />}
              title={t("emptyTitle")}
              description={approvalRooms.length ? t("emptyText", { rooms: approvalRooms.map((r) => roomName(r.id)).join(", ") }) : t("emptyNoRooms")}
              action={
                approvalRooms.length ? undefined : (
                  <ButtonLink href="/admin/rooms" variant="secondary">
                    {t("toRooms")}
                  </ButtonLink>
                )
              }
            />
          </Card>
        ) : (
          <ul className="mt-4 flex flex-col gap-4">
            {waiting.map((r) => (
              <li key={r.id}>
                <WaitingCard request={r} roomName={roomName(r.roomId)} onDecline={() => setDeclining(r)} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {decided.length > 0 && (
        <section aria-labelledby="decided-title">
          <h2 id="decided-title" className="text-lg">
            {t("decidedTitle")}
          </h2>
          <p className="mt-1 text-base text-fg-muted">{t("decidedText")}</p>
          <ul className="mt-4 divide-y divide-border rounded-lg border border-border bg-surface">
            {decided.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4">
                <div className="min-w-0 flex-1">
                  <p className="text-base">
                    <When request={r} /> · {r.therapistName}
                  </p>
                  <p className="text-sm text-fg-muted">
                    {roomName(r.roomId)}
                    {r.note ? ` · ${r.note}` : ""}
                  </p>
                  {r.status === "declined" && r.declineReason && <p className="text-sm text-fg-muted">{t("reasonShown", { reason: r.declineReason })}</p>}
                </div>
                <Badge tone={r.status === "reserved" ? "success" : "neutral"}>{t(`status.${r.status === "reserved" ? "approved" : r.status === "declined" ? "declined" : "released"}`)}</Badge>
              </li>
            ))}
          </ul>
        </section>
      )}

      {declining && <DeclineSheet request={declining} roomName={roomName(declining.roomId)} onClose={() => setDeclining(null)} />}
    </div>
  );
}

function When({ request }: { request: RoomRequest }) {
  const format = useFormatter();
  const day = localDay(request.period.start);
  return (
    <>
      <span className="first-letter:uppercase">{format.dateTime(dayToDate(day), { weekday: "long", day: "numeric", month: "long" })}</span>
      {", "}
      <span className="tabular-nums">
        {localTime(request.period.start)}–{localTime(request.period.end)}
      </span>
    </>
  );
}

function WaitingCard({ request, roomName, onDecline }: { request: RoomRequest; roomName: string; onDecline: () => void }) {
  const t = useTranslations("admin.requests");
  const format = useFormatter();
  const { pending, exec } = useRunAction("admin");
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-heading text-lg">
            <When request={request} />
          </p>
          <p className="mt-1 text-base">{t("who", { name: request.therapistName, room: roomName })}</p>
        </div>
        <Badge tone="warning">{t("status.waiting")}</Badge>
      </div>
      <div className="rounded-md bg-surface-2/60 p-4">
        <p className="text-sm font-medium text-fg-muted">{t("whatFor")}</p>
        <p className="mt-0.5 text-base">{request.note || t("noNote")}</p>
      </div>
      {request.requestedAt && (
        <p className="text-sm text-fg-muted">{t("askedOn", { date: format.dateTime(new Date(request.requestedAt), { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) })}</p>
      )}
      <p className="text-base text-fg-muted">{t("approveExplains", { name: request.therapistName })}</p>
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onDecline} disabled={pending}>
          {t("decline")}
        </Button>
        <Button
          leadingIcon={<Icons.Check />}
          disabled={pending}
          onClick={() => exec(() => decideRoomRequest(request.id, true), { success: t("approved"), successText: t("approvedText", { name: request.therapistName }) })}
        >
          {t("approve")}
          <span className="sr-only"> {request.therapistName}</span>
        </Button>
      </div>
    </Card>
  );
}

function DeclineSheet({ request, roomName, onClose }: { request: RoomRequest; roomName: string; onClose: () => void }) {
  const t = useTranslations("admin.requests");
  const { pending, exec } = useRunAction("admin");
  const [reason, setReason] = useState("");
  return (
    <Sheet
      open
      onClose={onClose}
      title={t("declineTitle", { name: request.therapistName })}
      description={roomName}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            disabled={pending}
            onClick={() => exec(() => decideRoomRequest(request.id, false, reason), { success: t("declined"), onSuccess: onClose })}
          >
            {t("declineConfirm")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 pb-2">
        <p className="text-base">
          <When request={request} />
        </p>
        <p className="text-base text-fg-muted">{t("declineExplains")}</p>
        <Textarea label={t("reasonLabel")} hint={t("reasonHint")} optional maxLength={300} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
    </Sheet>
  );
}
