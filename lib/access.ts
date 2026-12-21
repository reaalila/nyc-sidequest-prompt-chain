import "server-only";
import type { createClient } from "./supabase-server";

// Check at each protected entry point. Only return a user-scoped client on success.
export async function getAccess(client: Awaited<ReturnType<typeof createClient>>) {
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return { status: 401 } as const;

  const result = await client.from("profiles").select("is_superadmin")
    .eq("id", user.id).single();
  if (result.error || result.data?.is_superadmin !== true) {
    return { status: 403 } as const;
  }
  return { status: 200, client, user } as const;
}
