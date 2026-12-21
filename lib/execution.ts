import "server-only";
import type { Step } from "./drafts";

export type Frozen = Step & { position: number; provider_key: string; model_identifier: string };
export type Job = { step: Frozen; request: string; previous: string | null; last: boolean };
export type Attempt = { system: string; user: string; response: string; ms: number; error: string | null };
export type Stop = { destination: string; neighborhood: string; activity: string; cost: number; minutes: number; walk: number };
export type Itinerary = { title: string; description: string; stops: Stop[]; totalCost: number; totalMinutes: number };
export type Detail = {
  snapshot: { name: string; revision: number; steps: Frozen[] }; request: string;
  attempts: Attempt[]; itinerary: Itinerary | null; error: string | null; started_at: string;
};
export type History = {
  chains: { id: string; name: string }[];
  runs: { id: string; draft_id: string; started_at: string; name: string; revision: number;
    title: string | null; status: "Succeeded" | "Failed" | "Interrupted" | "Running" }[];
};

const contract = `Final output format (overrides any earlier formatting directions): return only a JSON object with title, description and an ordered nonempty stops array. Each stop must contain destination, neighborhood, activity (nonempty strings), cost (estimated USD number), minutes (integer activity duration), walk (integer walking minutes to this stop from the previous stop, zero for the first). Do not claim independent verification.`;

export function render({ step, request, previous, last }: Job) {
  let hasRequest = false, hasPrevious = false;
  const fill = (text: string) => text.replace(/\{\{?\s*(request|user_?request|original_?request|input|previous_?(?:step_?)?output)\s*\}\}?/gi,
    (_, key: string) => {
      if (/^(previous|input)/i.test(key) && previous !== null) {
        hasPrevious = true;
        return previous;
      }
      hasRequest = true;
      return request;
    });
  const system = fill(step.system_template);
  let user = fill(step.user_template);
  if (!hasRequest) user += "\n\nOriginal request:\n" + request;
  if (previous !== null && !hasPrevious)
    user += "\n\nPrevious step output:\n" + previous;
  if (last) user += "\n\n" + contract;
  return { system, user };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function text(value: unknown) {
  if (typeof value !== "string" || !value.trim()) throw new Error();
  return value.trim();
}
function minutes(value: unknown, min: number) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > 1440) throw new Error();
  return value;
}
export function parseItinerary(raw: string): Itinerary {
  const data: unknown = JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\x60{3}$/, ""));
  if (!record(data) || !Array.isArray(data.stops) || !data.stops.length) throw new Error();
  let cents = 0, totalMinutes = 0;
  const stops = data.stops.map((s: unknown, i: number) => {
    if (!record(s) || typeof s.cost !== "number" || !Number.isFinite(s.cost) || s.cost < 0 || s.cost > 1000000) throw new Error();
    const cost = Math.round(s.cost * 100);
    const duration = minutes(s.minutes, 1), walk = minutes(s.walk, 0);
    if (!i && walk !== 0) throw new Error();
    cents += cost;
    totalMinutes += duration + walk;
    return { destination: text(s.destination), neighborhood: text(s.neighborhood),
      activity: text(s.activity), cost: cost / 100, minutes: duration, walk };
  });
  return { title: text(data.title), description: text(data.description ?? data.tagline), stops, totalMinutes, totalCost: cents / 100 };
}

type Keys = { GEMINI_API_KEY?: string; OPENAI_API_KEY?: string; GROQ_API_KEY?: string };
function provider(key: string) {
  if (/^(google|google[-_]gemini|gemini|google[-_]ai)$/i.test(key)) return "gemini";
  if (/^openai$/i.test(key)) return "openai";
  if (/^groq$/i.test(key)) return "groq";
}
export function availability(key: string, model: string, keys: Keys = process.env as Keys) {
  const api = provider(key);
  if (!api) return "Provider unavailable: " + key;
  if (api === "groq") {
    // Groq chat models include namespaced IDs such as openai/gpt-oss-20b.
    if (!/^[a-z0-9][a-z0-9._:-]*(?:\/[a-z0-9][a-z0-9._:-]*)?$/i.test(model) ||
      /^(whisper-|distil-whisper-|playai-tts|canopylabs\/orpheus-|meta-llama\/llama-(?:prompt-)?guard-)/i.test(model))
      return "Unsupported Groq chat model: " + model;
    return keys.GROQ_API_KEY?.trim() ? null : "Groq credentials are missing.";
  }
  if (!/^[a-z0-9][a-z0-9._:-]*$/i.test(model.replace(/^models\//, "")) ||
    (api === "gemini" && !/^(models\/)?gemini-/i.test(model))) return "Unsupported model: " + model;
  if (api === "gemini" && !keys.GEMINI_API_KEY) return "Gemini credentials are missing.";
  if (api === "openai" && !keys.OPENAI_API_KEY) return "OpenAI credentials are missing.";
  return null;
}

class ProviderError extends Error {}
async function groqError(res: Response, model: string) {
  // Never forward provider messages, which can include request data.
  const code = (await res.json().catch(() => null))?.error?.code;
  if (res.status === 404 || code === "model_not_found" || code === "model_decommissioned")
    return `Groq model ${model} is unavailable. Check the model ID and account access.`;
  if (code === "json_validate_failed") return "Groq could not generate valid JSON. Check the final prompt.";
  if (res.status === 401 || res.status === 403) return "Groq access denied. Check credentials and model permissions.";
  if (res.status === 429) return "Groq rate limit reached. Try again later.";
  if (res.status === 408 || res.status === 504) return "Groq timed out. Try again later.";
  if (res.status === 413) return "The prompt is too long for this Groq request.";
  if (res.status === 400 || res.status === 422)
    return `Groq rejected the prompt or settings for ${model}. Check temperature and JSON mode support.`;
  return `Groq request failed (${res.status}). Try again later.`;
}

export async function execute(job: Job, send = fetch, keys: Keys = process.env as Keys) {
  const { step, last } = job;
  const { system, user } = render(job);
  const start = Date.now();
  let response = "", error: string | null = null, result: Itinerary | null = null;
  const signal = AbortSignal.timeout(45000);
  try {
    const issue = availability(step.provider_key, step.model_identifier, keys);
    if (issue) throw new ProviderError(issue);
    const api = provider(step.provider_key);
    const gemini = api === "gemini";
    if (api === "groq" && step.temperature !== null &&
      (!Number.isFinite(step.temperature) || step.temperature < 0 || step.temperature > 2))
      throw new ProviderError("Groq temperature must be between 0 and 2.");
    const model = step.model_identifier;
    const settings = step.temperature === null ? {} : { temperature: step.temperature };
    const url = gemini
      ? "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model.replace(/^models\//, "")) + ":generateContent"
      : api === "groq" ? "https://api.groq.com/openai/v1/chat/completions"
      : "https://api.openai.com/v1/chat/completions";
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (gemini) headers["x-goog-api-key"] = keys.GEMINI_API_KEY!;
    else headers.Authorization = "Bearer " + (api === "groq" ? keys.GROQ_API_KEY : keys.OPENAI_API_KEY);
    const body = gemini ? {
      ...(system && { systemInstruction: { parts: [{ text: system }] } }),
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { ...settings, ...(last && { responseMimeType: "application/json" }) },
    } : {
      model, ...settings, ...(last && { response_format: { type: "json_object" } }),
      messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: user }],
    };
    const res = await send(url, { method: "POST", headers, body: JSON.stringify(body), signal, cache: "no-store" });
    if (!res.ok) {
      if (api === "groq") throw new ProviderError(await groqError(res, model));
      if (res.status === 429) throw new ProviderError("Rate limit reached. Try again later.");
      if ([401,403].includes(res.status)) throw new ProviderError("Provider access denied. Check credentials and model permissions.");
      if ([400,404,422].includes(res.status)) throw new ProviderError("Provider rejected this model, prompt or settings.");
      throw new ProviderError("Provider unavailable (" + res.status + ").");
    }
    const data = await res.json();
    const choice = gemini ? data?.candidates?.[0] : data?.choices?.[0];
    const parts = choice?.content?.parts;
    const output = gemini ? (Array.isArray(parts) ? parts.filter(p => !p?.thought && typeof p?.text === "string").map(p => p.text).join("") : null)
      : choice?.message?.content;
    if (typeof output !== "string" || !output.trim()) throw new ProviderError("The model returned no usable text.");
    response = output;
    if (gemini ? choice.finishReason && choice.finishReason !== "STOP" : choice.finish_reason && choice.finish_reason !== "stop")
      throw new ProviderError("The model stopped before completing its response.");
    if (last) {
      try { result = parseItinerary(response); }
      catch { error = "Invalid final itinerary. Inspect the raw response and check the last prompt."; }
    }
  } catch (e) {
    error = e instanceof ProviderError ? e.message : signal.aborted || (e instanceof Error && e.name === "TimeoutError")
      ? "Provider timed out." : e instanceof SyntaxError ? "Invalid provider response." : "Could not reach the provider.";
  }
  return { attempt: { system, user, response, error, ms: Date.now() - start }, result };
}
