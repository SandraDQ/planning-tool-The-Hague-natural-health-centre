import { setRequestLocale } from "next-intl/server";
import { feedbackIsKept, getFeedbackStore } from "@/lib/server/feedback";
import { requireRole } from "@/lib/server/session";
import { DashboardPage } from "@/features/dashboard/components/Page";
import { FeedbackInbox } from "@/features/feedback/FeedbackInbox";

export default async function AdminFeedbackPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await requireRole("admin", locale);
  const items = await getFeedbackStore().list(session);
  return (
    <DashboardPage narrow>
      <FeedbackInbox items={items} kept={feedbackIsKept()} />
    </DashboardPage>
  );
}
