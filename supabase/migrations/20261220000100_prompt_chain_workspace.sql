-- Apply once as the project database owner. No Week 8 writes or grant changes.
begin;

create table public.prompt_chain_drafts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name ~ '[^[:space:]]' and length(name) <= 120),
  description text not null check (length(description) <= 2000),
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid not null
);

create table public.prompt_chain_draft_steps (
  draft_id uuid not null references public.prompt_chain_drafts on delete cascade,
  id uuid not null,
  position integer not null check (position between 1 and 30),
  name text not null check (length(name) <= 120),
  system_template text not null check (length(system_template) <= 12000),
  user_template text not null check (length(user_template) <= 12000),
  model_id uuid references public.llm_models on delete restrict,
  temperature numeric check (temperature is null or (temperature between 0 and 2 and model_id is not null)),
  primary key (draft_id, id),
  unique (draft_id, position)
);
create index prompt_chain_draft_model_idx on public.prompt_chain_draft_steps(model_id);

-- Intentionally no draft FK. Deletion must preserve the original identifier and content.
create table public.prompt_chain_test_runs (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null,
  snapshot jsonb not null,
  started_at timestamptz not null default now(),
  started_by uuid not null,
  attempts jsonb not null default '[]' check (jsonb_typeof(attempts) = 'array'),
  itinerary jsonb,
  finished_at timestamptz,
  error_message text
);
create index prompt_chain_test_history_idx on public.prompt_chain_test_runs(draft_id, started_at desc);

-- Default deny (no client policies). Only the checked functions below can access rows.
alter table public.prompt_chain_drafts enable row level security;
alter table public.prompt_chain_draft_steps enable row level security;
alter table public.prompt_chain_test_runs enable row level security;
revoke all on public.prompt_chain_drafts, public.prompt_chain_draft_steps,
  public.prompt_chain_test_runs from public, anon, authenticated, service_role;

create function public.guard_chain_snapshot() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.finished_at is not null or
    (new.id,new.draft_id,new.snapshot,new.started_at,new.started_by) is distinct from
    (old.id,old.draft_id,old.snapshot,old.started_at,old.started_by) then
    raise exception 'Frozen test run';
  end if;
  return new;
end $$;
create trigger freeze_chain_snapshot before update on public.prompt_chain_test_runs
for each row execute function public.guard_chain_snapshot();

create function public.chain_editor_actor() returns uuid
language plpgsql stable set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if not exists (select from public.profiles where id = actor and is_superadmin is true)
    then raise insufficient_privilege; end if;
  return actor;
end $$;

-- Provider identity always comes from the registered model.
create function public.chain_workspace(models_only boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.chain_editor_actor();
  return jsonb_build_object(
    'models', coalesce((
      select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,
        'provider',p.provider_key,'provider_name',p.name,'identifier',m.provider_model_id,
        'supports_temperature',m.supports_temperature is true) order by p.name,m.name,m.id)
      from public.llm_models m join public.llm_providers p on p.id=m.provider_id
    ), '[]'),
    'drafts', case when models_only then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id',d.id,'revision',d.revision,'name',d.name,
        'description',d.description,'steps',coalesce((
          select jsonb_agg(to_jsonb(s) - 'draft_id' - 'position' order by s.position)
          from public.prompt_chain_draft_steps s where s.draft_id=d.id
        ), '[]')) order by d.updated_at desc,d.id)
      from public.prompt_chain_drafts d
    ), '[]') end
  );
end $$;

create function public.save_chain_draft(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := public.chain_editor_actor();
  target uuid := (payload->>'id')::uuid;
  version integer := (payload->>'revision')::integer;
  title text := btrim(payload->>'name');
  notes text := payload->>'description';
begin
  if (jsonb_typeof(payload->'name')='string' and jsonb_typeof(payload->'description')='string'
    and jsonb_typeof(payload->'revision')='number' and jsonb_typeof(payload->'steps')='array'
    and jsonb_array_length(payload->'steps') <= 30
    and octet_length(payload::text) <= 800000) is not true then
    raise exception 'Invalid draft';
  end if;
  if target is null and version=0 then
    insert into public.prompt_chain_drafts(name,description,updated_by)
      values(title,notes,actor) returning id,revision into target,version;
  else
    -- Conditional UPDATE serializes writers and rejects a stale revision.
    update public.prompt_chain_drafts set name=title,description=notes,
      revision=revision+1,updated_by=actor,updated_at=now()
      where id=target and revision=version returning revision into version;
    if not found then raise exception 'Stale draft' using errcode='PT409'; end if;
  end if;

  -- Replace only this revision's children in one transaction. No intermediate
  -- position collisions. The composite PK rejects duplicate step IDs.
  delete from public.prompt_chain_draft_steps where draft_id=target;
  if exists (
    select from jsonb_array_elements(payload->'steps') s
    where (jsonb_typeof(s->'name')='string' and jsonb_typeof(s->'id')='string'
      and jsonb_typeof(s->'system_template')='string' and jsonb_typeof(s->'user_template')='string'
      and jsonb_typeof(s->'model_id') in ('null','string')
      and jsonb_typeof(s->'temperature') in ('null','number')) is not true
  ) then raise exception 'Invalid step'; end if;

  insert into public.prompt_chain_draft_steps
    (draft_id,id,position,name,system_template,user_template,model_id,temperature)
  select target,(s->>'id')::uuid,n,s->>'name',s->>'system_template',s->>'user_template',
    (s->>'model_id')::uuid,(s->>'temperature')::numeric
  from jsonb_array_elements(payload->'steps') with ordinality as items(s,n);

  if exists (select from public.prompt_chain_draft_steps s
    join public.llm_models m on m.id=s.model_id where s.draft_id=target
    and s.temperature is not null and m.supports_temperature is not true)
    then raise exception 'Unsupported temperature' using errcode='22023'; end if;
  return jsonb_build_object('id',target,'revision',version);
end $$;

create function public.delete_chain_draft(target uuid, expected integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.chain_editor_actor();
  delete from public.prompt_chain_drafts where id=target and revision=expected;
  if not found then raise exception 'Stale draft' using errcode='PT409'; end if;
end $$;

-- Freeze only. A later executor will manage attempts and finalization.
create function public.begin_chain_test(target uuid, expected integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := public.chain_editor_actor();
  draft public.prompt_chain_drafts;
  steps jsonb;
  ready boolean;
  run_id uuid;
begin
  select * into draft from public.prompt_chain_drafts
    where id=target and revision=expected for update;
  if not found then raise exception 'Stale draft' using errcode='PT409'; end if;
  select jsonb_agg(to_jsonb(s) || jsonb_build_object('provider_key',p.provider_key,
      'model_identifier',m.provider_model_id) order by s.position),
    count(*) >= 2 and bool_and(s.name ~ '[^[:space:]]' and s.user_template ~ '[^[:space:]]'
      and p.id is not null and (s.temperature is null or m.supports_temperature is true))
    into steps,ready
  from public.prompt_chain_draft_steps s
    left join public.llm_models m on m.id=s.model_id
    left join public.llm_providers p on p.id=m.provider_id
  where s.draft_id=target;
  if ready is not true then raise exception 'Incomplete chain'; end if;
  insert into public.prompt_chain_test_runs(draft_id,started_by,snapshot)
    values(target,actor,to_jsonb(draft) || jsonb_build_object('steps',steps))
    returning id into run_id;
  return run_id;
end $$;

revoke all on function public.guard_chain_snapshot(), public.chain_editor_actor(),
  public.chain_workspace(boolean), public.save_chain_draft(jsonb), public.delete_chain_draft(uuid,integer),
  public.begin_chain_test(uuid,integer) from public, anon, authenticated, service_role;
grant execute on function public.chain_workspace(boolean), public.save_chain_draft(jsonb),
  public.delete_chain_draft(uuid,integer), public.begin_chain_test(uuid,integer) to authenticated;
commit;
