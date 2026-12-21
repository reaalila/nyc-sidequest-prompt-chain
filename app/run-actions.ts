"use server";

import { getAccess } from "@/lib/access";
import { createClient } from "@/lib/supabase-server";
import { validKey } from "@/lib/drafts";
import { execute, type Job, type Detail, type History } from "@/lib/execution";

const denied = "Superadmin access required. Check your session.";
const unavailable = "Couldn’t access run history. Check the connection and execution migration.";
const authorize = async () => getAccess(await createClient());

export async function startRun(id: string, revision: number, request: string, ticket: string) {
  const access = await authorize();
  if (access.status !== 200) return { error: denied };
  if (!validKey(id, revision) || !validKey(ticket, 1) || typeof request !== "string"
    || !request.trim() || request.includes("\0") || request.length > 6000) return { error: "Check the chain and request." };
  const { data, error } = await access.client.rpc("start_workspace_run", {
    target: id, expected: revision, prompt: request, ticket,
  });
  if (error || !data) return { error: error?.code === "PT409" ? "Duplicate submission or outdated chain. Check history and reload."
    : error?.code === "PT423" ? "Already running. Interrupted runs unlock after three minutes."
    : error?.code === "P0001" ? "Check all step prompts, models and temperatures." : unavailable };
  return { id: data as string };
}

export async function runNext(id: string, position: number) {
  const access = await authorize();
  if (access.status !== 200) return { error: denied };
  if (!validKey(id, position) || position > 30) return { error: "Invalid step." };
  const token = crypto.randomUUID();
  const { data, error } = await access.client.rpc("claim_workspace_step", { rid: id, ordinal: position, token });
  if (!data || error) return { error: error?.code === "PT409" ? "This step was already claimed or the run expired." : unavailable };
  const job = data as Job;
  const { attempt, result } = await execute(job);
  const saved = await access.client.rpc("record_workspace_step", { rid: id, token, attempt, result });
  if (saved.error) return { error: "Couldn’t confirm step storage. Check Generated Media before retrying.", attempt };
  return { attempt, result, error: attempt.error };
}

export async function readHistory(chain: string | null, page: number) {
  const access = await authorize();
  if (access.status !== 200) return { error: denied };
  if ((chain !== null && !validKey(chain, 1)) || !Number.isInteger(page) || page < 0 || page > 100000)
    return { error: "Invalid filter." };
  const { data, error } = await access.client.rpc("workspace_history", { chain, page_number: page });
  return error || !data ? { error: unavailable } : { history: data as History };
}

export async function readRun(id: string) {
  const access = await authorize();
  if (access.status !== 200) return { error: denied };
  if (!validKey(id, 1)) return { error: "Invalid run." };
  const { data, error } = await access.client.rpc("workspace_run_detail", { rid: id });
  return error || !data ? { error: unavailable } : { detail: data as Detail };
}

// The list RPC omits stop data. Send only totals for the visible results.
export async function readMediaTotals(ids: string[]) {
  const access = await authorize();
  if (access.status !== 200) return { error: denied };
  if (!Array.isArray(ids) || ids.length > 10 || ids.some(id => !validKey(id, 1)))
    return { error: "Invalid selection." };
  const rows = await Promise.all(ids.map(async id => {
    const { data, error } = await access.client.rpc("workspace_run_detail", { rid: id });
    const guide = (data as Detail | null)?.itinerary;
    return [id, error || !guide ? null : {
      cost: guide.totalCost, minutes: guide.totalMinutes, stops: guide.stops?.length,
    }] as const;
  }));
  return { totals: Object.fromEntries(rows) };
}
