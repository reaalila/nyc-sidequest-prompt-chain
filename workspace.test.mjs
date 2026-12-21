import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { execute } from "./lib/execution.ts";
import { validateDraft } from "./lib/drafts.ts";

const id = () => crypto.randomUUID();
const admin = id(), member = id(), model = id(), fixed = id(), production = id();
const first = { id: id(), name: "Plan", system_template: "", user_template: "Plan stops", model_id: model, temperature: 0 };
const second = { ...first, id: id(), name: "Review", model_id: fixed, temperature: null };
const draft = { id: null, revision: 0, name: "Trip", description: "", steps: [] };

test("server validation permits partial steps and rejects malformed or unsupported settings", () => {
  const models = [{ id: model, supports_temperature: true }, { id: fixed, supports_temperature: false }];
  const validate = patch => validateDraft({ ...draft, steps: [{ ...first, ...patch }] }, models);
  assert.equal(validate({ name: "", user_template: "", model_id: null, temperature: null }), null);
  assert.equal(validate({ temperature: 2 }), null);
  for (const patch of [{ model_id: fixed }, { model_id: id() }, { temperature: -1 }, { temperature: 2.1 },
    { temperature: NaN }, { temperature: "1" }, { user_template: 7 }, { system_template: "a".repeat(12001) }])
    assert.ok(validate(patch));
  assert.ok(validateDraft({ ...draft, steps: [first, first] }, models));
});

test("migration on isolated in-memory PostgreSQL", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.value;
  const rpc = (call, args) => query("select public." + call + " as value", args);
  const save = d => rpc("save_chain_draft($1)", [JSON.stringify(d)]);
  const load = () => rpc("chain_workspace()");
  const begin = d => rpc("begin_chain_test($1,$2)", [d.id, d.revision]);
  const remove = d => rpc("delete_chain_draft($1,$2)", [d.id, d.revision]);
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table profiles(id uuid primary key,is_superadmin boolean);
    insert into profiles values ('${admin}',true),('${member}',false);
    create table llm_providers(id uuid primary key,provider_key text,name text);
    create table llm_models(id uuid primary key,provider_id uuid,name text,provider_model_id text,supports_temperature boolean);
    insert into llm_providers values ('${id()}','provider','Provider');
    insert into llm_models select '${model}',id,'Flexible','a',true from llm_providers;
    insert into llm_models select '${fixed}',id,'Fixed','b',false from llm_providers;
    create table prompt_chains(id uuid primary key);
    insert into prompt_chains values ('${production}');
    create table active_prompt_chain_mix(mix_id uuid);
    insert into active_prompt_chain_mix values ('${production}');
    create table generated_outputs(title text);
    insert into generated_outputs values ('Original');
  `);
  await db.exec(await readFile("supabase/migrations/20261220000100_prompt_chain_workspace.sql", "utf8"));
  await db.exec(await readFile("supabase/migrations/20261221000100_chain_execution.sql", "utf8"));
  const start = (d, ticket = id()) => rpc("start_workspace_run($1,$2,$3,$4)", [d.id,d.revision,"Find parks",ticket]);
  const claim = (run,n,token) => rpc("claim_workspace_step($1,$2,$3)", [run,n,token]);
  const record = (run,token,a,result) => rpc("record_workspace_step($1,$2,$3,$4)", [run,token,JSON.stringify(a),result && JSON.stringify(result)]);
  const history = chain => rpc("workspace_history($1,0)",[chain]);
  const detail = run => rpc("workspace_run_detail($1)", [run]);
  const asAdmin = () => db.exec(`set role authenticated; set test.uid = '${admin}';`);
  await t.test("anonymous, missing identity, ordinary user and direct requests denied", async () => {
    await db.exec("set role anon");
    await assert.rejects(load(), { code: "42501" });
    await assert.rejects(history(null), { code: "42501" });
    await db.exec("set role authenticated");
    await assert.rejects(load(), { code: "42501" });
    await db.exec(`set test.uid = '${member}'`);
    const ref = { id: production, revision: 1 };
    for (const call of [load, () => save(draft), () => remove(ref), () => begin(ref), () => start(ref),
      () => claim(id(),1,id()), () => history(null), () => detail(id()), () => record(id(),id(),{},null)])
      await assert.rejects(call(), { code: "42501" });
    await asAdmin();
    for (const name of ["prompt_chain_drafts","prompt_chain_draft_steps","prompt_chain_test_runs","llm_models"])
      await assert.rejects(query("select * from " + name), { code: "42501" });
    await assert.rejects(query("delete from prompt_chain_drafts"), { code: "42501" });
  });

  await asAdmin();
  let current = { ...draft, ...await save(draft) };
  const update = async patch => {
    const next = { ...current, ...patch };
    current = { ...next, ...await save(next) };
  };
  await t.test("edit chain and incomplete steps, reject premature runs and stale overwrites", async () => {
    const registry = await rpc("chain_workspace(true)");
    assert.deepEqual(registry.drafts, []);
    assert.equal(registry.models.length, 2);
    const stale = current;
    await update({ name: "Brooklyn", description: "Walk", steps: [{ ...first, model_id: null, temperature: null }] });
    assert.deepEqual((await load()).drafts, [current]);
    await assert.rejects(begin(current), /Incomplete/);
    await assert.rejects(save(stale), { code: "PT409" });
    await assert.rejects(remove(stale), { code: "PT409" });
    await update({ steps: [first, { ...second, user_template: " " }] });
    await assert.rejects(begin(current), /Incomplete/);
    await update({ steps: [first, second] });
  });
  await t.test("invalid writes roll back the parent revision and every step", async () => {
    for (const patch of [{ id: second.id }, { temperature: -1 }, { temperature: 3 },
      { model_id: fixed }, { model_id: id() }, { temperature: "1" }])
      await assert.rejects(save({ ...current, steps: [{ ...first, ...patch }, second] }));
    assert.deepEqual((await load()).drafts, [current]);
  });
  await t.test("frozen sequential runs, idempotency, failure, filtering and deleted-chain history", async () => {
    await db.exec("reset role; update llm_providers set provider_key='google'; update llm_models set provider_model_id='gemini-test'");
    await asAdmin();
    for (const length of [2,3,5]) {
      const steps = Array.from({ length }, () => ({ ...first, id: id() }));
      const d = await save({ ...draft, steps });
      const ticket = id(), run = await start(d,ticket);
      await assert.rejects(start(d,ticket), { code: "PT409" });
      await assert.rejects(start(d), { code: "PT423" });
      const edited = await save({ ...draft, ...d, name: "New", steps: [] });
      const fail = length === 3;
      const raw = JSON.stringify({ title: "Parks", description: "Walk",
        stops: [{ destination: "Park", neighborhood: "Midtown", activity: "Walk", cost: 0, minutes: 15, walk: 0 }] });
      for (let n=1; n<=length; n++) {
        const token = id();
        const job = await claim(run,n,token);
        assert.equal(job.step.id, steps[n-1].id);
        assert.equal(job.previous, n===1 ? null : "answer " + (n-1));
        await assert.rejects(claim(run,n,id()), { code: "PT409" });
        const { attempt, result } = await execute(job, async (_url, opts) => {
          const sent = JSON.parse(opts.body).contents[0].parts[0].text;
          assert.ok(sent.includes("Find parks"));
          if (n>1) assert.ok(sent.includes(job.previous));
          if (fail && n===2) return new Response("", { status: 429 });
          return Response.json({ candidates: [{ content: { parts: [{ text: n===length ? raw : "answer "+n }] } }] });
        }, { GEMINI_API_KEY: "mock" });
        await assert.rejects(record(run,id(),attempt,result), { code: "PT409" });
        await record(run,token,attempt,result);
        await assert.rejects(record(run,token,attempt,result), { code: "PT409" });
        if (attempt.error) break;
      }
      await assert.rejects(claim(run,3,id()), { code: "PT409" });
      await remove(edited);
      const data = await detail(run);
      assert.equal(data.snapshot.revision, 1);
      assert.equal(data.snapshot.name, draft.name);
      assert.equal(data.attempts.length, fail ? 2 : length);
      assert.equal(data.attempts[0].provider_key, "google");
      if (fail) assert.match(data.error,/Rate limit/);
      else assert.equal(data.itinerary.totalMinutes,15);
      const filtered = (await history(d.id)).runs;
      assert.equal(filtered.length,1);
      assert.equal(filtered[0].status,fail ? "Failed" : "Succeeded");
    }
    assert.equal((await history(null)).runs.length,3);
    await db.exec("reset role; update llm_models set provider_model_id=case when supports_temperature then 'a' else 'b' end");
    await asAdmin();
  });
  await t.test("swap, edit, delete and preserve immutable history without production changes", async () => {
    await update({ steps: [second, first] });
    assert.deepEqual((await load()).drafts, [current]);
    const run = await begin(current);
    await update({ steps: [{ ...first, user_template: "Changed" }] });
    assert.deepEqual((await load()).drafts, [current]);
    await remove(current);
    assert.deepEqual((await load()).drafts, []);
    const ref = { ...current, id: production };
    await assert.rejects(save(ref), { code: "PT409" });
    await assert.rejects(remove(ref), { code: "PT409" });
    await db.exec("reset role");
    assert.equal(await query("select count(*)::int as value from prompt_chain_draft_steps"), 0);
    const snapshot = await query("select snapshot as value from prompt_chain_test_runs where id=$1", [run]);
    assert.deepEqual(snapshot.steps.map(s => [s.position, s.id, s.model_identifier]), [[1,second.id,"b"],[2,first.id,"a"]]);
    assert.equal(snapshot.steps[1].user_template, first.user_template);
    await assert.rejects(query("update prompt_chain_test_runs set snapshot='{}'"), /Frozen/);
    assert.equal(await query("select id as value from prompt_chains"), production);
    assert.equal(await query("select mix_id as value from active_prompt_chain_mix"), production);
    assert.equal(await query("select title as value from generated_outputs"), "Original");
  });
  await t.test("reordered mixed providers use the saved revision and retain the sent settings", async () => {
    const provider = id(), other = id();
    await db.exec(`
      update llm_models set provider_model_id='gemini-test' where id='${model}';
      insert into llm_providers values ('${provider}','openai','OpenAI');
      insert into llm_models values ('${other}','${provider}','Test','gpt-test',true);
    `);
    await asAdmin();
    const review = { ...second, model_id: other, temperature: 0.7, user_template: "Review" };
    const original = await save({ ...draft, steps: [first, review] });
    const reordered = await save({ ...draft, ...original, steps: [review, first] });
    const run = await start(reordered), sent = [];
    const raw = JSON.stringify({ title: "Trip", description: "Walk", stops: [
      { destination: "Park", neighborhood: "Midtown", activity: "Walk", cost: 0, minutes: 15, walk: 0 }
    ] });
    for (const n of [1, 2]) {
      const token = id(), job = await claim(run, n, token);
      const { attempt, result } = await execute(job, async (url, opts) => {
        const body = JSON.parse(opts.body);
        if (n === 1) {
          assert.match(url, /api\.openai\.com/);
          assert.equal(body.model, "gpt-test");
          assert.equal(body.temperature, 0.7);
          assert.deepEqual(body.messages.map(m => m.role), ["user"]);
          sent.push(body.messages[0].content);
          return Response.json({ choices: [{ message: { content: "preferences" } }] });
        }
        assert.match(url, /gemini-test:generateContent$/);
        assert.equal(body.generationConfig.temperature, 0);
        assert.equal("systemInstruction" in body, false);
        sent.push(body.contents[0].parts[0].text);
        return Response.json({ candidates: [{ content: { parts: [{ text: raw }] } }] });
      }, { OPENAI_API_KEY: "mock", GEMINI_API_KEY: "mock" });
      assert.equal(attempt.error, null);
      await record(run,token,attempt,result);
    }
    assert.match(sent[1], /preferences/);
    const data = await detail(run);
    assert.deepEqual(data.attempts.map(a => [a.provider_key,a.model_identifier,a.system,a.user,a.response]),
      [["openai","gpt-test","",sent[0],"preferences"],["google","gemini-test","",sent[1],raw]]);
    assert.deepEqual(data.snapshot.steps.map(s => s.temperature), [0.7,0]);
    const [media] = (await history(original.id)).runs;
    assert.deepEqual([media.id,media.draft_id,media.revision,media.title], [run,original.id,2,"Trip"]);
  });
  await t.test("Gemini and Groq exchange outputs in both orders and retain each revision", async () => {
    const provider = id(), other = id();
    await db.exec(`reset role;
      insert into llm_providers values ('${provider}','groq','Groq');
      insert into llm_models values ('${other}','${provider}','GPT OSS','openai/gpt-oss-20b',true);`);
    await asAdmin();
    const google = { ...first, id: id() };
    const groq = { ...second, id: id(), model_id: other, temperature: 0.4, user_template: "Review {{previous_output}}" };
    let chain = draft;
    const raw = JSON.stringify({ title: "Parks", description: "Walk", stops: [
      { destination: "Park", neighborhood: "Midtown", activity: "Walk", cost: 0, minutes: 15, walk: 0 }
    ] });
    for (const steps of [[google,groq],[groq,google]]) {
      chain = { ...chain, ...await save({ ...chain, steps }) };
      const run = await start(chain), sent = [];
      for (const [i, step] of steps.entries()) {
        const token = id(), job = await claim(run,i+1,token);
        const output = i ? raw : "parks near water";
        const { attempt, result } = await execute(job, async (url, opts) => {
          const body = JSON.parse(opts.body);
          if (step === groq) {
            assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
            assert.equal(body.model, "openai/gpt-oss-20b");
            assert.equal(body.temperature, 0.4);
            assert.deepEqual(body.messages.map(m => m.role), ["user"]);
            sent.push(body.messages[0].content);
            return Response.json({ choices: [{ message: { content: output } }] });
          }
          assert.match(url, /gemini-test:generateContent$/);
          assert.equal(body.generationConfig.temperature, 0);
          sent.push(body.contents[0].parts[0].text);
          return Response.json({ candidates: [{ content: { parts: [{ text: output }] } }] });
        }, { GROQ_API_KEY: "mock", GEMINI_API_KEY: "mock" });
        assert.equal(attempt.error, null);
        await record(run,token,attempt,result);
      }
      assert.ok(sent.every(prompt => prompt.includes("Find parks")));
      assert.match(sent[1], /parks near water/);
      const data = await detail(run);
      assert.deepEqual(data.attempts.map(a => a.user), sent);
      assert.deepEqual(data.attempts.map(a => a.response), ["parks near water",raw]);
      assert.deepEqual(data.attempts.map(a => [a.provider_key,a.model_identifier]),
        steps.map(s => s === groq ? ["groq","openai/gpt-oss-20b"] : ["google","gemini-test"]));
      assert.deepEqual(data.snapshot.steps.map(s => s.temperature), steps.map(s => s.temperature));
      assert.equal(data.itinerary.title,"Parks");
    }
    const media = (await history(chain.id)).runs;
    assert.deepEqual(media.map(r => [r.draft_id,r.revision,r.title]).sort(),
      [[chain.id,1,"Parks"],[chain.id,2,"Parks"]]);
  });
});
