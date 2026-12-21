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

## Proposed next changes (no SQL applied)

1. Add superadmin-only chain drafts and draft steps with model foreign keys,
   revision checks, audit fields and transactional reordering. Permit deletion
   of draft steps and archive used chains. Never edit referenced versions.
2. For testing, validate at least two prompts, compatible input/output types,
   templates and model capabilities. Snapshot to a new immutable chain version
   and isolated test mix with a slot. Explicitly distinguish test requests and
   exclude them from production reporting and activation before enabling runs.
3. Execute sequentially on the server with explicit previous-output binding,
   record each attempt, validate the final itinerary and keep its snapshot
   unpublished. Reuse the existing history relationships for inspection.

Future remote name for private GitHub and separate Vercel projects is
nyc-sidequest-prompt-chain. Configure the same two environment variables
and allow the exact deployed callback URL when deployment is authorized.
