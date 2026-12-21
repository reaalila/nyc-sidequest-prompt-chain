import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase-server";
import { getAccess } from "@/lib/access";
import { availability } from "@/lib/execution";
import type { WorkspaceData } from "@/lib/drafts";
import Workspace from "./workspace";

export const maxDuration = 60;

export default async function Home() {
  const access = await getAccess(await createClient());
  if (access.status === 401) redirect("/login");
  if (access.status === 403) redirect("/login?error=unauthorized");

  const { data, error } = await access.client.rpc("chain_workspace");
  const issues = Object.fromEntries(((data as WorkspaceData | null)?.models ?? []).map(m =>
    [m.id, availability(m.provider, m.identifier)]));
  return <Workspace issues={issues} email={access.user.email} initial={error ? null : data} />;
}
