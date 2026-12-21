export type Model = {
  id: string; name: string; provider: string; provider_name: string;
  identifier: string; supports_temperature: boolean;
};
export type Step = {
  id: string; name: string; system_template: string; user_template: string;
  model_id: string | null; temperature: number | null;
};
export type Draft = {
  updated_at?: string;
  id: string | null; revision: number; name: string; description: string; steps: Step[];
};
export type WorkspaceData = { drafts: Draft[]; models: Model[] };

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function validKey(id: unknown, revision: unknown) {
  return typeof id === "string" && uuid.test(id) && typeof revision === "number"
    && Number.isSafeInteger(revision) && revision > 0 && revision <= 2147483647;
}
function field(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max && !value.includes("\0");
}

export function validateDraft(d: Draft, models: Model[]) {
  if (!d || !(d.id === null && d.revision === 0 || validKey(d.id, d.revision)))
    return "Invalid chain reference.";
  if (!field(d.name, 120) || !d.name.trim()) return "Enter a chain name up to 120 characters.";
  if (!field(d.description, 2000)) return "Keep the description under 2,001 characters.";
  if (!Array.isArray(d.steps) || d.steps.length > 30) return "A chain can have up to 30 steps.";
  const ids = new Set<string>();
  for (const [index, s] of d.steps.entries()) {
    if (!s || typeof s.id !== "string" || !uuid.test(s.id) || ids.has(s.id.toLowerCase()))
      return "Each step needs a unique ID.";
    ids.add(s.id.toLowerCase());
    if (!field(s.name, 120) || !field(s.system_template, 12000) || !field(s.user_template, 12000))
      return "Check the name and templates in step " + (index + 1) + ".";
    const model = models.find(m => m.id === s.model_id);
    if (s.model_id !== null && !model) return "Choose a registered model for step " + (index + 1) + ".";
    if (s.temperature !== null && (!model?.supports_temperature || !Number.isFinite(s.temperature)
      || s.temperature < 0 || s.temperature > 2))
      return "Check the temperature in step " + (index + 1) + ".";
  }
  if (new TextEncoder().encode(JSON.stringify(d)).length > 750000)
    return "Shorten the templates to keep this chain under 750 KB.";
  return null;
}
