# Prompt chain workspace

## Manual installation

In the shared project's Supabase SQL Editor, review and run
[migrations/20261220000100_prompt_chain_workspace.sql](migrations/20261220000100_prompt_chain_workspace.sql)
once as the project owner. Run the entire transaction together. It assumes
the inspected public schema, Supabase roles and auth.uid(). It intentionally
fails on naming collisions. No existing objects are replaced. Keep the
inspection CSV local and ignored.

With the migration installed, sign in at http://localhost:3003 as a
superadmin. Save an incomplete draft, reload, edit, reorder and save two
steps, reload again, then delete only the new draft. Test a stale revision
using two tabs. Verify ordinary users cannot load the page or call the
RPCs. These checks require an authorized environment. The automated tests
use a disposable in-memory PostgreSQL fixture only.

## Why these tables

The deployed generation path links requests to mixes, runs to composite
mix slots, and outputs to responses and runs. The existing definitions are
versioned and referenced by history. Editing them or creating experimental
requests there risks production traffic and reporting.

- prompt_chain_drafts holds revisioned names and descriptions.
- prompt_chain_draft_steps holds ordered text prompts with a nullable
  llm_models reference. Provider identity comes from llm_providers. A
  registered model referenced by a draft cannot be deleted until detached.
  Null temperature uses model defaults. Explicit temperatures require
  supports_temperature and the existing 0–2 range.
- prompt_chain_test_runs holds independent snapshots with space for
  attempts and final results. No cascade or reference to live generation
  tables. A trigger freezes snapshot identity and finalized rows.

The project owner runs the narrowly scoped security-definer functions
with a fixed search path. Each checks the authenticated profile. RLS has
no permissive policies and client roles receive no direct table privileges.
Chain drafts are shared among superadmins. Saves replace the ordered list
atomically after a revision check. Step IDs are scoped to one draft.
Limits are 30 steps, 120 characters per name, 2,000 per description, 12,000
per template and 750 KB per application payload.

## Profile review

The export shows own-row SELECT, INSERT and UPDATE policies. Neither anon
nor authenticated can insert or update is_superadmin. Authenticated column
writes cover names and avatar, plus id on insert. Both roles have broad
TRUNCATE, TRIGGER, REFERENCES and MAINTAIN grants. Review these separately
with the application owners, especially TRUNCATE, which bypasses row
policies. Review the privileged handle_new_user() body and the flag default
before concluding that account creation cannot promote a user. The export
does not include either definition. No profile grants or policies changed.

## Execution follow-up

begin_chain_test freezes a revision after checking every step and the
two-step minimum. It does not execute models. Before enabling runs, implement
provider adapters, provider-specific bounds, explicit previous-output
binding, attempt recording, final itinerary validation, run completion,
and superadmin-only history queries by draft ID. Keep test outputs unpublished.
