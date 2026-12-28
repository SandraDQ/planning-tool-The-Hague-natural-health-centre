"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Icons, siteContact } from "@/design-system";
import { usePathname, useRouter } from "@/i18n/navigation";
import { TOUR_COOKIE } from "./tour";

/** Each step points at something on screen by its `data-tour` name; the first visible one wins. */
const STEPS = [
  { id: "welcome", targets: [] },
  { id: "calendar", targets: ["nav-calendar"] },
  { id: "blocks", targets: ["nav-blocks"] },
  { id: "centre", targets: ["nav-centre", "menu"] },
  { id: "settings", targets: ["nav-settings"] },
  { id: "help", targets: ["help"] },
] as const;

type Rect = { top: number; left: number; width: number; height: number };

function visibleTarget(names: readonly string[]): HTMLElement | null {
  for (const name of names) {
    for (const el of document.querySelectorAll<HTMLElement>(
      `[data-tour="${name}"]`,
    )) {
      const r = el.getBoundingClientRect();
      if (
        r.width > 0 &&
        r.height > 0 &&
        getComputedStyle(el).visibility !== "hidden"
      )
        return el;
    }
  }
  return null;
}

/**
 * The guided tour for therapists (8B "Welcome, 2-min overview"; D51). Opens with `?tour=1`,
 * dims the page and rings the part of the screen each step is about, with one large card:
 * Back, Next, Stop. Six steps, skippable, replayable from the welcome message (D30).
 */
export function GuidedTour() {
  const t = useTranslations("onboarding.tour");
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const open = params.get("tour") === "1";
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const step = STEPS[index];
  const last = index === STEPS.length - 1;

  // Start at the first step each time the tour opens.
  useEffect(() => {
    if (open) setIndex(0);
  }, [open]);

  const measure = useCallback(() => {
    const el = visibleTarget(step.targets);
    if (!el) return setRect(null);
    const r = el.getBoundingClientRect();
    setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
  }, [step]);

  useLayoutEffect(() => {
    if (!open) return;
    const el = visibleTarget(step.targets);
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    el?.scrollIntoView({
      block: "center",
      behavior: reduce ? "auto" : "smooth",
    });
    measure();
    const later = window.setTimeout(measure, 400); // after a smooth scroll
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    titleRef.current?.focus();
    return () => {
      window.clearTimeout(later);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open, step, measure]);

  const close = useCallback(() => {
    document.cookie = `${TOUR_COOKIE}=1; path=/; max-age=31536000; samesite=lax`;
    const rest = new URLSearchParams(params.toString());
    rest.delete("tour");
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, {
      scroll: false,
    });
    router.refresh();
  }, [params, pathname, router]);

  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "Tab" || !cardRef.current) return;
    // Keep focus inside the card.
    const items = [
      ...cardRef.current.querySelectorAll<HTMLElement>(
        "button, [href], [tabindex='0']",
      ),
    ].filter((x) => !x.hasAttribute("disabled"));
    if (!items.length) return;
    const first = items[0];
    const lastItem = items[items.length - 1];
    if (
      e.shiftKey &&
      (document.activeElement === first ||
        document.activeElement === titleRef.current)
    ) {
      e.preventDefault();
      lastItem.focus();
    } else if (!e.shiftKey && document.activeElement === lastItem) {
      e.preventDefault();
      first.focus();
    }
  };

  const pad = 8;
  const inLowerHalf = rect
    ? rect.top + rect.height / 2 > window.innerHeight / 2
    : false;
  const placement = !rect
    ? "items-center"
    : inLowerHalf
      ? "items-start"
      : "items-end";

  return (
    <div className="fixed inset-0 z-[60]" onKeyDown={onKeyDown}>
      {/* Dimmed page with a ring around the part this step is about. Clicks on it do nothing. */}
      {rect ? (
        <div
          aria-hidden
          className="pointer-events-none fixed rounded-md transition-all duration-200 motion-reduce:transition-none"
          style={{
            outline: "4px solid var(--color-accent)",
            top: rect.top - pad,
            left: rect.left - pad,
            width: rect.width + pad * 2,
            height: rect.height + pad * 2,
            boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.6)",
          }}
        />
      ) : (
        <div aria-hidden className="fixed inset-0 bg-black/60" />
      )}
      <div
        className={`fixed inset-0 flex justify-center p-4 ${placement} ${rect && inLowerHalf ? "pt-6" : ""} ${rect && !inLowerHalf ? "pb-28 lg:pb-8" : ""}`}
      >
        <div
          ref={cardRef}
          role="dialog"
          aria-modal="true"
          aria-label={t("label")}
          aria-describedby="tour-text"
          className="w-full max-w-lg rounded-lg border border-border bg-surface p-5 shadow-lg sm:p-6"
        >
          <p className="text-base text-fg-muted">
            {t("stepOf", { n: index + 1, total: STEPS.length })}
          </p>
          <div className="mt-2 flex gap-1.5" aria-hidden>
            {STEPS.map((s, i) => (
              <span
                key={s.id}
                className={`h-2 flex-1 rounded-full ${i <= index ? "bg-accent" : "bg-surface-2"}`}
              />
            ))}
          </div>
          <h2
            ref={titleRef}
            tabIndex={-1}
            className="mt-4 font-heading text-2xl outline-none"
          >
            {t(`steps.${step.id}.title`)}
          </h2>
          <p id="tour-text" className="mt-2 text-lg">
            {t(`steps.${step.id}.text`, { phone: siteContact.phone })}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button
              size="lg"
              onClick={() => (last ? close() : setIndex(index + 1))}
              trailingIcon={last ? <Icons.Check /> : <Icons.ChevronRight />}
            >
              {last ? t("done") : t("next")}
            </Button>
            {index > 0 && (
              <Button
                size="lg"
                variant="secondary"
                onClick={() => setIndex(index - 1)}
                leadingIcon={<Icons.ChevronLeft />}
              >
                {t("back")}
              </Button>
            )}
            {!last && (
              <Button variant="ghost" onClick={close} className="sm:ml-auto">
                {t("skip")}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
