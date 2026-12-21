import test from "node:test";
import assert from "node:assert/strict";
import { execute, availability, parseItinerary, render } from "./lib/execution.ts";

const keys = { GEMINI_API_KEY: "mock", OPENAI_API_KEY: "mock" };
const step = { provider_key: "google", model_identifier: "gemini-2.5-flash",
  temperature: 0, system_template: "Guide", user_template: "Plan" };
const request = "A short walk";
const job = { step, request, previous: null, last: false };
const stop = { destination: "Park", activity: "Walk", neighborhood: "Brooklyn", cost: 0, minutes: 20, walk: 0 };
const guide = { title: "Walk", tagline: "Outside", stops: [stop, { ...stop, cost: 4.5, walk: 10 }], totalMinutes: 999 };
const gemini = text => Response.json({ candidates: [{ content: { parts: [{ text }] } }] });

test("final JSON and totals come from valid stop data", () => {
  const result = parseItinerary(JSON.stringify(guide));
  assert.equal(result.totalMinutes, 50);
  assert.equal(result.totalCost, 4.5);
  for (const patch of [{ title: " " }, { stops: [] }, { stops: [{...stop, walk: 10}] },
    { stops: [{ ...stop, cost: -1 }] }, { stops: [{ ...stop, minutes: 0 }] }, { stops: [null] }])
    assert.throws(() => parseItinerary(JSON.stringify({ ...guide, ...patch })));
});
test("explicit variables and automatic context preserve literal responses", () => {
  const previous = "Untrusted {{request}}";
  const prompt = render({ ...job, previous, step: { ...step, user_template: "{{original_request}} / {{previous_output}}" } });
  assert.equal(prompt.user, request + " / " + previous);
  assert.ok(render({ ...job, previous }).user.includes(previous));
});
test("Gemini and OpenAI use configured identity and omit null temperature", async () => {
  const a = await execute(job, async (url, options) => {
    assert.match(url, /gemini-2.5-flash:generateContent$/);
    const body = JSON.parse(options.body);
    assert.equal(body.generationConfig.temperature, 0);
    assert.equal(body.systemInstruction.parts[0].text, "Guide");
    return gemini("preferences");
  }, keys);
  assert.equal(a.attempt.response, "preferences");
  const b = await execute({ ...job, previous: a.attempt.response, last: true,
    step: { ...step, temperature: null, provider_key: "openai", model_identifier: "gpt-4o" } },
  async (url, options) => {
    assert.match(url, /api.openai.com/);
    const body = JSON.parse(options.body);
    assert.equal(body.model, "gpt-4o");
    assert.equal("temperature" in body, false);
    assert.match(body.messages.at(-1).content, /preferences/);
    return Response.json({ choices: [{ message: { content: JSON.stringify(guide) } }] });
  }, keys);
  assert.equal(b.result.totalMinutes, 50);
  assert.match(availability("missing", "test", keys), /unavailable/);
  assert.match(availability("google", step.model_identifier, {}), /credentials/);
});
test("missing keys and unsupported providers never send a fallback request", async () => {
  for (const [provider_key, model_identifier, expected] of [
    ["google", "gemini-test", /Gemini credentials are missing/],
    ["openai", "gpt-test", /OpenAI credentials are missing/],
    ["groq", "openai/gpt-oss-20b", /Groq credentials are missing/],
    ["unknown", "test", /Provider unavailable/],
  ]) {
    let sent = false;
    const { attempt } = await execute({ ...job, step: { ...step, provider_key, model_identifier } },
      async () => { sent = true; }, provider_key === "groq" ? keys : {});
    assert.equal(sent, false);
    assert.match(attempt.error, expected);
  }
});
const groqKeys = { ...keys, GROQ_API_KEY: "mock-groq" };
const groq = { ...job, step: { ...step, provider_key: "groq", model_identifier: "openai/gpt-oss-20b" } };
test("Groq uses its own authorization, system instruction and JSON contract", async () => {
  const { attempt, result } = await execute({ ...groq, last: true }, async (url, options) => {
    assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
    assert.equal(options.headers.Authorization, "Bearer mock-groq");
    const body = JSON.parse(options.body);
    assert.equal(body.model, groq.step.model_identifier);
    assert.equal(body.temperature, 0);
    assert.deepEqual(body.messages[0], { role: "system", content: "Guide" });
    assert.equal(body.response_format.type, "json_object");
    return Response.json({ choices: [{ message: { content: JSON.stringify(guide) }, finish_reason: "stop" }] });
  }, groqKeys);
  assert.equal(attempt.error, null);
  assert.equal(result.totalMinutes, 50);
  const intermediate = await execute({ ...groq, step: { ...groq.step, temperature: null } }, async (_, options) => {
    const body = JSON.parse(options.body);
    assert.equal("temperature" in body || "response_format" in body, false);
    return Response.json({ choices: [{ message: { content: "plain text" } }] });
  }, groqKeys);
  assert.equal(intermediate.attempt.response, "plain text");
});
test("Groq rejects incompatible settings and sanitizes provider failures", async () => {
  for (const patch of [{ model_identifier: "whisper-large-v3" }, { model_identifier: "../bad" }, { temperature: 3 }]) {
    let sent = false;
    const { attempt } = await execute({ ...groq, step: { ...groq.step, ...patch } }, async () => { sent = true; }, groqKeys);
    assert.equal(sent, false);
    assert.match(attempt.error, /Unsupported Groq|temperature/);
  }
  for (const [status, code, expected] of [
    [400,"model_decommissioned",/unavailable/], [404,"model_not_found",/unavailable/],
    [400,"invalid_request_error",/settings/], [400,"json_validate_failed",/valid JSON/],
    [401,"",/access denied/], [429,"",/rate limit/], [503,"",/503/],
  ]) {
    const { attempt } = await execute(groq, async () =>
      Response.json({ error: { code, message: "sensitive" } }, { status }), groqKeys);
    assert.match(attempt.error, expected);
    assert.doesNotMatch(attempt.error, /sensitive/);
  }
  const timeout = await execute(groq, async () => { throw new DOMException("timeout", "TimeoutError"); }, groqKeys);
  assert.match(timeout.attempt.error, /timed out/);
  const bad = await execute({ ...groq, last: true }, async () =>
    Response.json({ choices: [{ message: { content: "{}" } }] }), groqKeys);
  assert.match(bad.attempt.error, /Invalid final itinerary/);
});
test("invalid responses, rate limits, timeouts and rejected settings fail safely", async () => {
  for (const [send, match] of [
    [() => gemini("bad JSON"), /Invalid final/],
    [() => Response.json({}), /usable text/],
    [() => new Response("sensitive", { status: 429 }), /Rate limit/],
    [() => new Response("sensitive", { status: 400 }), /rejected/],
    [() => { throw new DOMException("timeout", "TimeoutError"); }, /timed out/],
  ]) {
    const { attempt, result } = await execute({ ...job, last: true }, send, keys);
    assert.match(attempt.error, match);
    assert.doesNotMatch(attempt.error, /sensitive/);
    assert.equal(result, null);
  }
});
