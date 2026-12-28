import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { requireRole } from "@/lib/server/session";
import { getStore } from "@/lib/server/data";
import { DashboardShell } from "@/features/dashboard/components/DashboardShell";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AdminLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await requireRole("admin", locale);
  const waiting = await getStore()
    .admin.listRoomRequests(session)
    .then((list) => list.filter((r) => r.status === "requested").length)
    .catch(() => 0);
  return (
    <DashboardShell area="admin" displayName={session.displayName} waitingRequests={waiting}>
      {children}
    </DashboardShell>
  );
}
