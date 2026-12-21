"use server";

import { getAccess } from "@/lib/access";
import { createClient } from "@/lib/supabase-server";
import { validKey, validateDraft, type Draft, type WorkspaceData } from "@/lib/drafts";

const denied = "Superadmin access required. Check your session.";
const failure = "Changes could not be saved. Check your connection and try again.";
function message(code: string) {
  if (code === "PT409") return "This chain changed elsewhere. Copy your edits before reloading.";
  if (code === "42501") return denied;
  if (code === "22023" || code === "23503") return "Model settings changed. Check the model and temperature.";
  return failure;
}

export async function saveDraft(draft: Draft) {
  const access = await getAccess(await createClient());
  if (access.status !== 200) return { error: denied };
  const registry = await access.client.rpc("chain_workspace", { models_only: true });
  if (registry.error || !registry.data) return { error: failure };
  const invalid = validateDraft(draft, (registry.data as WorkspaceData).models);
  if (invalid) return { error: invalid };
  const { data, error } = await access.client.rpc("save_chain_draft", { payload: draft });
  if (error || !data) return { error: message(error?.code ?? "") };
  return { saved: { ...draft, name: draft.name.trim(), id: data.id as string, revision: data.revision as number } };
}

export async function deleteDraft(id: string, revision: number) {
  const access = await getAccess(await createClient());
  if (access.status !== 200) return { error: denied };
  if (!validKey(id, revision)) return { error: "Invalid chain reference." };
  const { error } = await access.client.rpc("delete_chain_draft", { target: id, expected: revision });
  return { error: error ? message(error.code) : null };
}
