# NYC SideQuest | Prompt Chain Tool

Run npm ci, then npm run dev on Node 24. Open http://localhost:3003.
Use npm test, npm run lint, npx tsc --noEmit and npm run build for verification.

Keep NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in ignored
.env.local, using the shared project. Allow http://localhost:3003/auth/callback
in Supabase Auth redirect URLs. Keep the consumer and admin URLs intact.
The tool uses the existing Google provider and its own cookie name because
localhost cookies span ports. Sign-out targets only the current session.

The root page and OAuth callback check getAccess in lib/access.ts.
Repeat that check inside each future protected handler, action and data
operation. Use the verified user's client and superadmin RLS policies or
narrowly scoped database functions. Never trust a role from form data.
The proxy refreshes sessions and does not grant access.

## Week 9 design notes

Based on the admin Week 8 migrations, lib/llm-observability.ts and the
consumer lib/itinerary configuration, candidate pipeline and observability
modules. Confirm deployed schema and grants before planning migrations.

- prompt_chains versions are unique by slug and version. prompt_chain_steps
  stores ordered LLM and code steps, templates, types, provider_key,
  model_identifier and configured_temperature. Resolve model identifiers
  against llm_models and its llm_providers parent. Require supports_temperature
  to be true for an explicit temperature. Preserve null as the model default.
- itinerary_styles references chains. itinerary_mix_entries pins styles,
  versions and counts. prompt_chain_mix_slots schedules individual runs
  in prompt_chain_mixes. active_prompt_chain_mix selects production traffic.
- generation_requests references a mix. prompt_chain_runs links each request
  to a slot and chain. prompt_chain_step_runs records executions of each step.
  llm_responses records attempts, prompts, settings, response and model identity
  including an optional llm_model_id. generated_outputs holds one itinerary
  snapshot per successful run, linked to its response and optionally sidequests.
  Query by chain through runs to include unsaved itineraries.
- The consumer validates a specific Google draft and review sequence followed
  by code validation and formatting. Arbitrary order and providers need a
  separate executor. Do not relax the production checks.

## Workspace and test execution

The [workspace migration](supabase/migrations/20261220000100_prompt_chain_workspace.sql)
is already installed on the shared project. Do not run it again. See the
[original profile review](supabase/phase2.md). Apply only
[the execution migration](supabase/migrations/20261221000100_chain_execution.sql)
as one transaction in the Supabase SQL Editor as the project owner.

### Local and deployed configuration

Keep NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY. Add
GEMINI_API_KEY for the Gemini Developer API, GROQ_API_KEY for Groq and
OPENAI_API_KEY for OpenAI as needed. Never use NEXT_PUBLIC_ for provider keys.
Restart npm run dev after editing .env.local. Configure the same variables
for the tool's Vercel environment and add the exact production origin
followed by /auth/callback to Supabase Auth redirect URLs. Preserve all
existing entries. Deploy the verified revision after setting variables.

### Prompt contract

Use Prompt Chains to edit shared drafts. Save before running. The saved
revision must have 2–30 named steps, each with a user template and registered
model. System instructions are optional. Null temperature omits the setting.
The database rejects explicit temperatures on unsupported models.

Both templates support {{request}} (also {{user_request}} or
{{original_request}}) and {{previous_output}} (also {{input}} or
{{previous_step_output}}). On step one, input is the request. Missing context
is appended to the user prompt automatically, so plain instructions work.
Replacement happens once. The previous response is passed verbatim, even
when it is JSON. The last user prompt adds a JSON format contract. Only
that response is parsed as an itinerary. The app sums stop costs in cents
and activity plus incoming walk minutes, with zero walking for the first stop.
No Maps or venue verification is performed.

Provider keys google, gemini, google_ai and google_gemini select Gemini
generateContent. Groq (provider key groq) and OpenAI use their respective
chat/completions endpoints. Groq model IDs retain any namespace, including
the openai/ prefix for GPT-OSS. The registry determines the
model identifier. The provider must support text generation and JSON output
on the final step. Missing keys and unrecognized providers block the UI.
The provider can still reject a model, its permissions or its settings.

### Run lifecycle and verification

Select the saved chain under Run Chain and enter a request. A live run
sends data to the configured providers and may incur charges. Leave the
page open until completion. Switching tabs keeps the runner mounted.
Each server action claims just the next frozen step and waits up to 45
seconds for its provider. The original request, prompts, returned text,
elapsed time and final itinerary or failure are visible to all superadmins.
Avoid sensitive information. A closed page or failed database write may
leave an interrupted record. Check Generated Media before retrying. After
three minutes of inactivity the next start can replace the lock. No paid
call is retried automatically.

After a successful run, filter Generated Media by chain, open the result
and compare the revision, expanded prompts, outputs and totals. Use a
disposable chain for destructive manual tests. Check anonymous access in a
private window and ordinary access with a non-superadmin test account.

npm test runs in-memory SQL and mocked provider tests. Run npm run build
-- --webpack followed by npm run test:browser for the isolated desktop and
phone UI tests. Set CHROME_BIN outside the default macOS Chrome location.
The browser fixture replaces server actions and uses no database or LLM.
