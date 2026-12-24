import { notFound } from "next/navigation";
import { UserDashboard } from "../../components/user-dashboard";
export function generateStaticParams() {
  return [{ workspace: "worker" }, { workspace: "publisher" }];
}
export default async function Workspace({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  if (workspace !== "worker" && workspace !== "publisher") notFound();
  return <UserDashboard workspace={workspace} />;
}
