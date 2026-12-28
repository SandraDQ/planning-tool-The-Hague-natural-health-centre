import { getTranslations, setRequestLocale } from "next-intl/server";
import { getStore } from "@/lib/server/data";
import { requireRole } from "@/lib/server/session";
import { DashboardPage, PageHeading } from "@/features/dashboard/components/Page";
import { RoomRequests } from "@/features/dashboard/admin/RoomRequests";

/** Room requests waiting for the owner's yes or no (rooms that need approval, D49). */
export default async function AdminRequestsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await requireRole("admin", locale);
  const t = await getTranslations("admin.requests");
  const store = getStore().admin;
  const [requests, rooms] = await Promise.all([store.listRoomRequests(session), store.listRooms(session)]);
  return (
    <DashboardPage narrow>
      <PageHeading title={t("title")} description={t("lead")} />
      <RoomRequests requests={requests} rooms={rooms} />
    </DashboardPage>
  );
}
