"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button, ButtonLink, Icons, Notice, RadioCardGroup, TextField, Textarea } from "@/design-system";
import { FEEDBACK_KINDS, FEEDBACK_MESSAGE_MAX } from "@/lib/feedback/feedback";
import { sendFeedback, type SendFeedbackState } from "./actions";

/**
 * Feedback form (D56). Large text and one clear button (D30). It says before sending what
 * happens with the message; health details are asked not to be written here.
 */
export function FeedbackForm({ from, backHref }: { from: string | null; backHref: string }) {
  const t = useTranslations("feedback.form");
  const locale = useLocale();
  const [state, action, pending] = useActionState<SendFeedbackState, FormData>(sendFeedback, { status: "idle" });
  // Remount the form after "send another" so it starts empty.
  const [round, setRound] = useState(0);
  const [shown, setShown] = useState<SendFeedbackState>(state);
  const resultRef = useRef<HTMLDivElement>(null);
  // Controlled, so a form with a mistake keeps what was typed (React resets forms after an action).
  const empty = { kind: "problem", message: "", contactName: "", contactEmail: "" };
  const [values, setValues] = useState(empty);
  const set = (k: keyof typeof empty) => (v: string) => setValues((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    setShown(state);
    if (state.status !== "idle") resultRef.current?.focus();
  }, [state]);

  if (shown.status === "sent") {
    return (
      <div ref={resultRef} tabIndex={-1} className="outline-none">
        <Notice tone="success" role="status" title={t("sentTitle")}>
          <p className="text-lg">{t("sentText")}</p>
        </Notice>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <ButtonLink href={backHref} size="lg" leadingIcon={<Icons.ChevronLeft />}>
            {t("back")}
          </ButtonLink>
          <Button
            variant="secondary"
            size="lg"
            onClick={() => {
              setShown({ status: "idle" });
              setValues(empty);
              setRound((r) => r + 1);
            }}
          >
            {t("another")}
          </Button>
        </div>
      </div>
    );
  }

  const invalid = shown.status === "invalid" ? shown.fields : [];

  return (
    <form key={round} action={action} className="flex flex-col gap-6" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="page" value={from ?? ""} />
      {/* Spam trap: hidden from people and screen readers. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <div ref={resultRef} tabIndex={-1} className="outline-none empty:hidden">
        {invalid.length > 0 && (
          <Notice tone="danger" role="alert" title={t("fixTitle")}>
            {t("fixText")}
          </Notice>
        )}
        {shown.status === "busy" && (
          <Notice tone="warning" role="alert" title={t("busyTitle")}>
            {t("busyText")}
          </Notice>
        )}
        {shown.status === "error" && (
          <Notice tone="danger" role="alert" title={t("errorTitle")}>
            {t("errorText")}
          </Notice>
        )}
      </div>

      <div>
        <RadioCardGroup
          legend={t("kindLegend")}
          name="kind"
          value={values.kind}
          onChange={set("kind")}
          options={FEEDBACK_KINDS.map((k) => ({ value: k, title: t(`kinds.${k}.title`), description: t(`kinds.${k}.text`) }))}
        />
        {invalid.includes("kind") && <p className="mt-2 text-base text-danger">{t("kindError")}</p>}
      </div>

      <Textarea
        name="message"
        label={<span className="text-lg">{t("messageLabel")}</span>}
        hint={t("messageHint")}
        error={invalid.includes("message") ? t("messageError") : undefined}
        rows={6}
        value={values.message}
        onChange={(e) => set("message")(e.target.value)}
        maxLength={FEEDBACK_MESSAGE_MAX}
        required
      />

      <fieldset className="flex flex-col gap-4 rounded-md border border-border p-4 sm:p-5">
        <legend className="px-1 font-heading text-lg text-fg">{t("contactLegend")}</legend>
        <p className="text-base text-fg-muted">{t("contactText")}</p>
        <TextField
          name="contactName"
          label={t("nameLabel")}
          optional
          autoComplete="name"
          value={values.contactName}
          onChange={(e) => set("contactName")(e.target.value)}
          maxLength={100}
          error={invalid.includes("contactName") ? t("nameError") : undefined}
        />
        <TextField
          name="contactEmail"
          type="email"
          label={t("emailLabel")}
          optional
          autoComplete="email"
          inputMode="email"
          value={values.contactEmail}
          onChange={(e) => set("contactEmail")(e.target.value)}
          maxLength={254}
          error={invalid.includes("contactEmail") ? t("emailError") : undefined}
        />
      </fieldset>

      <p className="text-base text-fg-muted">{t("privacy")}</p>

      <div>
        <Button type="submit" size="lg" disabled={pending} leadingIcon={<Icons.MessageCircle />}>
          {pending ? t("sending") : t("send")}
        </Button>
      </div>
    </form>
  );
}
