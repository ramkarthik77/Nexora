import { redirect } from "next/navigation";
import { currentUser } from "@/server/auth";
import { AppShell } from "@/components/shell/app-shell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  return <AppShell user={{ name: user.name, email: user.email, role: user.role, workspaceName: user.workspaceName }}>{children}</AppShell>;
}
