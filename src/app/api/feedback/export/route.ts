import { getTranslations } from "next-intl/server";
import { csvFormatFor, toCsv, type CsvCell } from "@/lib/books/csv";
import { logSafeError } from "@/lib/server/errors";
import { getFeedbackStore } from "@/lib/server/feedback";
import { getSession } from "@/lib/server/session";
import { localDay } from "@/features/dashboard/time";

export const dynamic = "force-dynamic";

/**
 * GET /api/feedback/export?locale=nl → all feedback as a spreadsheet (CSV), for the review
 * one month after launch (D56). Admin only; anyone else gets "not found".
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const locale = url.searchParams.get("locale") === "en" ? "en" : "nl";
  const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
  try {
    const session = await getSession();
    if (!session || session.role !== "admin") return notFound();
    const items = await getFeedbackStore().list(session);
    const t = await getTranslations({ locale, namespace: "feedback" });
    const f = csvFormatFor(locale);
    const rows: CsvCell[][] = [
      t.raw("export.header") as string[],
      ...items.map((x) => [
        localDay(x.createdAt),
        t(`statuses.${x.status}`),
        t(`kinds.${x.kind}`),
        x.message,
        x.page,
        t(`senders.${x.sender}`),
        x.device,
        x.locale,
        x.contactName,
        x.contactEmail,
        x.note,
      ]),
    ];
    return new Response(toCsv(rows, f), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${t("export.fileName")}-${localDay(Date.now())}.csv"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    logSafeError("[feedback export]", e);
    return notFound();
  }
}
