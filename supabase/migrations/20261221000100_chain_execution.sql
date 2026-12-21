-- Run after 20261220000100, as project owner. Only isolated workspace objects.
begin;
alter table public.prompt_chain_test_runs
  add column request_text text check (length(request_text) between 1 and 6000),
  add column submission uuid,
  add column claim uuid,
  add column touched_at timestamptz not null default now(),
  add unique (started_by, submission);
create index chain_test_recent on public.prompt_chain_test_runs(started_at desc, id desc);

-- Replay protection across HTTP retries. Serialize starts per user and chain.
create function public.start_workspace_run(target uuid, expected integer, prompt text, ticket uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare actor uuid := public.chain_editor_actor(); rid uuid;
begin
  if ticket is null or prompt is null or prompt !~ '[^[:space:]]' or length(prompt)>6000
    then raise exception 'Invalid request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text || target::text,0));
  if exists (select from public.prompt_chain_test_runs where started_by=actor and submission=ticket)
    then raise exception 'Already submitted' using errcode='PT409'; end if;
  update public.prompt_chain_test_runs set finished_at=now(),error_message='Run interrupted',claim=null
    where started_by=actor and draft_id=target and submission is not null and finished_at is null
      and touched_at <= now()-interval '3 minutes';
  if exists (select from public.prompt_chain_test_runs where started_by=actor and draft_id=target
    and submission is not null and finished_at is null)
    then raise exception 'Run in progress' using errcode='PT423'; end if;
  rid := public.begin_chain_test(target,expected);
  update public.prompt_chain_test_runs set request_text=prompt,submission=ticket where id=rid;
  return rid;
end $$;

-- Claims are private to one server invocation. Never return the token in history.
create function public.claim_workspace_step(rid uuid, ordinal integer, token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid := public.chain_editor_actor(); r public.prompt_chain_test_runs;
begin
  update public.prompt_chain_test_runs set claim=token,touched_at=now()
    where id=rid and started_by=actor and submission is not null and finished_at is null
      and token is not null and claim is null and touched_at>now()-interval '3 minutes'
      and ordinal=jsonb_array_length(attempts)+1 and ordinal<=jsonb_array_length(snapshot->'steps')
    returning * into r;
  if not found then raise exception 'Inactive step' using errcode='PT409'; end if;
  return jsonb_build_object('step',r.snapshot->'steps'->(ordinal-1),
    'request',r.request_text,'previous',r.attempts->-1->>'response',
    'last',ordinal=jsonb_array_length(r.snapshot->'steps'));
end $$;

-- One append and (when terminal) finalization in the same transaction.
create function public.record_workspace_step(rid uuid, token uuid, attempt jsonb, result jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := public.chain_editor_actor(); r public.prompt_chain_test_runs;
  step jsonb; final_step boolean; failure text := attempt->>'error';
begin
  select * into r from public.prompt_chain_test_runs where id=rid and started_by=actor
    and claim=token and finished_at is null and touched_at>now()-interval '3 minutes' for update;
  if not found then raise exception 'Inactive step' using errcode='PT409'; end if;
  step := r.snapshot->'steps'->jsonb_array_length(r.attempts);
  final_step := jsonb_array_length(r.attempts)+1=jsonb_array_length(r.snapshot->'steps');
  if (jsonb_typeof(attempt)='object' and jsonb_typeof(attempt->'system')='string'
    and jsonb_typeof(attempt->'user')='string' and jsonb_typeof(attempt->'response')='string'
    and jsonb_typeof(attempt->'ms')='number' and (attempt->>'ms')::numeric>=0
    and (failure is not null or length(attempt->>'response')>0)
    and ((result is not null)=(final_step and failure is null))
    and (result is null or (jsonb_typeof(result->'stops')='array' and jsonb_array_length(result->'stops')>0)))
    is not true then raise exception 'Invalid attempt'; end if;
  update public.prompt_chain_test_runs set
    attempts=attempts || jsonb_build_array(attempt || jsonb_build_object(
      'position',step->'position','provider_key',step->'provider_key','model_identifier',step->'model_identifier')),
    claim=null,touched_at=now(),error_message=failure,itinerary=result,
    finished_at=case when failure is not null or final_step then now() end
    where id=rid;
end $$;

create function public.workspace_history(chain uuid default null, page_number integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.chain_editor_actor();
  if page_number is null or page_number not between 0 and 100000 then raise exception 'Invalid page'; end if;
  return jsonb_build_object('chains',coalesce((
    select jsonb_agg(c order by c.name) from (
      select distinct on (draft_id) draft_id as id,snapshot->>'name' as name
      from public.prompt_chain_test_runs order by draft_id,started_at desc,id desc
    ) c),'[]'),
    'runs',coalesce((select jsonb_agg(s order by s.started_at desc,s.id desc) from (
      select id,draft_id,started_at,snapshot->>'name' as name,snapshot->'revision' as revision,
        itinerary->>'title' as title,case when itinerary is not null then 'Succeeded'
          when error_message is not null then 'Failed'
          when touched_at<=now()-interval '3 minutes' then 'Interrupted' else 'Running' end as status
      from public.prompt_chain_test_runs where chain is null or draft_id=chain
      order by started_at desc,id desc limit 21 offset page_number*20
    ) s),'[]'));
end $$;

create function public.workspace_run_detail(rid uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.chain_editor_actor();
  return (select jsonb_build_object('snapshot',snapshot,'request',request_text,'attempts',attempts,
    'itinerary',itinerary,'error',coalesce(error_message,case when finished_at is null
      and touched_at<=now()-interval '3 minutes' then 'Run interrupted' end),'started_at',started_at)
    from public.prompt_chain_test_runs where id=rid);
end $$;

revoke all on function public.start_workspace_run(uuid,integer,text,uuid),
  public.claim_workspace_step(uuid,integer,uuid),public.record_workspace_step(uuid,uuid,jsonb,jsonb),
  public.workspace_history(uuid,integer),public.workspace_run_detail(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.start_workspace_run(uuid,integer,text,uuid),
  public.claim_workspace_step(uuid,integer,uuid),public.record_workspace_step(uuid,uuid,jsonb,jsonb),
  public.workspace_history(uuid,integer),public.workspace_run_detail(uuid) to authenticated;
commit;
