"use client";

import { useTranslations } from "next-intl";
import { buttonClasses, Icons } from "@/design-system";
import { Link, usePathname } from "@/i18n/navigation";

/**
 * "Give feedback about the website" (D49), shown in the Help card of every signed-in area.
 * Passes the current screen so the admin knows what the message is about.
 */
export function FeedbackLink({ variant = "secondary", size = "lg" }: { variant?: "secondary" | "ghost"; size?: "sm" | "lg" }) {
  const t = useTranslations("feedback");
  const pathname = usePathname();
  return (
    <Link href={{ pathname: "/feedback", query: { from: pathname } }} className={buttonClasses({ variant, size })}>
      <Icons.MessageCircle />
      {t("link")}
    </Link>
  );
}
