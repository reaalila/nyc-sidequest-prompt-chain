-- Run as one statement in the shared project's Supabase SQL Editor.
-- Catalog metadata only. No table rows, function bodies, comments or default
-- expressions. Quoted literals are masked in policy and constraint expressions.
WITH wanted AS (
  SELECT unnest(ARRAY[
    'profiles', 'prompt_chains', 'prompt_chain_steps', 'prompt_chain_runs',
    'prompt_chain_step_runs', 'prompt_chain_mixes', 'prompt_chain_mix_slots',
    'active_prompt_chain_mix', 'generation_requests', 'generated_outputs',
    'llm_models', 'llm_providers', 'llm_responses',
    'prompt_chain_drafts', 'prompt_chain_draft_steps'
  ]) AS name
), targets AS (
  SELECT w.name, c.oid AS id, c.relkind, c.relowner, c.relacl,
         c.relrowsecurity, c.relforcerowsecurity
  FROM wanted w
  LEFT JOIN pg_catalog.pg_class c ON c.relname = w.name
    AND c.relnamespace = 'public'::regnamespace
    AND c.relkind IN ('r','p','v','m','f')
), cols AS (
  SELECT t.name, a.*
  FROM targets t JOIN pg_catalog.pg_attribute a ON a.attrelid = t.id
  WHERE a.attnum > 0 AND NOT a.attisdropped
), clients AS (
  SELECT oid, rolname, rolbypassrls, rolsuper FROM pg_catalog.pg_roles
  WHERE rolname IN ('anon','authenticated','service_role')
), routines AS (
  SELECT t.name, g.tgfoid AS fn, 'trigger ' || g.tgname AS source,
         g.tgenabled::text AS enabled
  FROM targets t JOIN pg_catalog.pg_trigger g ON g.tgrelid = t.id
  WHERE NOT g.tgisinternal
  UNION
  SELECT t.name, d.refobjid, 'policy ' || p.polname, NULL
  FROM targets t JOIN pg_catalog.pg_policy p ON p.polrelid = t.id
  JOIN pg_catalog.pg_depend d ON d.classid = 'pg_policy'::regclass
    AND d.objid = p.oid AND d.refclassid = 'pg_proc'::regclass
  UNION
  SELECT 'profiles', f.oid, 'related routine candidate', NULL
  FROM pg_catalog.pg_proc f
  WHERE f.pronamespace = 'public'::regnamespace
    AND f.proname ~* '(profile|admin|role|handle_new_user)'
), details AS (
  SELECT name, 'relation' AS section, jsonb_build_object(
    'status', CASE WHEN id IS NULL THEN 'missing in public' ELSE 'present' END,
    'kind', relkind, 'owner', pg_get_userbyid(relowner),
    'rls', relrowsecurity, 'force_rls', relforcerowsecurity
  ) AS item FROM targets
  UNION ALL
  SELECT name, 'column', jsonb_build_object(
    'position', attnum, 'column', attname, 'type', format_type(atttypid, atttypmod),
    'not_null', attnotnull, 'has_default', atthasdef,
    'identity', attidentity, 'generated', attgenerated,
    'enum', (SELECT jsonb_agg(e.enumlabel ORDER BY e.enumsortorder)
             FROM pg_catalog.pg_enum e WHERE e.enumtypid = atttypid)
  ) FROM cols
  UNION ALL
  SELECT t.name, 'constraint', jsonb_build_object(
    'name', k.conname, 'on', k.conrelid::regclass::text,
    'validated', k.convalidated, 'deferrable', k.condeferrable,
    'initially_deferred', k.condeferred,
    'definition', regexp_replace(pg_get_constraintdef(k.oid), $re$'(''|[^'])*'$re$, '<literal>', 'g')
  ) FROM targets t JOIN pg_catalog.pg_constraint k
    ON k.conrelid = t.id OR k.confrelid = t.id -- include incoming FKs
  UNION ALL
  SELECT t.name, 'index', jsonb_build_object(
    'valid', i.indisvalid, 'unique', i.indisunique,
    'definition', regexp_replace(pg_get_indexdef(i.indexrelid), $re$'(''|[^'])*'$re$, '<literal>', 'g')
  ) FROM targets t JOIN pg_catalog.pg_index i ON i.indrelid = t.id
  UNION ALL
  SELECT t.name, 'policy', jsonb_build_object(
    'name', p.policyname, 'mode', p.permissive, 'roles', p.roles, 'command', p.cmd,
    'using', regexp_replace(p.qual, $re$'(''|[^'])*'$re$, '<literal>', 'g'),
    'check', regexp_replace(p.with_check, $re$'(''|[^'])*'$re$, '<literal>', 'g')
  ) FROM targets t JOIN pg_catalog.pg_policies p
    ON p.schemaname = 'public' AND p.tablename = t.name
  UNION ALL
  SELECT t.name, 'grant', jsonb_build_object(
    'column', acl.col, 'role', CASE WHEN g.grantee = 0 THEN 'PUBLIC'
      ELSE pg_get_userbyid(g.grantee) END,
    'privilege', g.privilege_type, 'grantable', g.is_grantable
  ) FROM targets t
  CROSS JOIN LATERAL (
    SELECT NULL::text AS col, coalesce(t.relacl, acldefault('r', t.relowner)) AS permissions
    UNION ALL
    SELECT a.attname::text, a.attacl FROM cols a WHERE a.attrelid = t.id
  ) acl
  CROSS JOIN LATERAL aclexplode(acl.permissions) g
  WHERE t.id IS NOT NULL
  UNION ALL
  SELECT t.name, 'effective access before RLS', jsonb_build_object(
    'role', r.rolname, 'bypass', r.rolbypassrls OR r.rolsuper,
    'schema_usage', has_schema_privilege(r.oid, 'public', 'USAGE'),
    'table', ARRAY(SELECT priv FROM unnest(ARRAY[
      'SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'
    ]) AS x(priv) WHERE has_table_privilege(r.oid, t.id, priv)),
    'superadmin_flag', (SELECT jsonb_build_object(
      'insert', has_column_privilege(r.oid, t.id, a.attnum, 'INSERT'),
      'update', has_column_privilege(r.oid, t.id, a.attnum, 'UPDATE')
    ) FROM cols a WHERE a.attrelid = t.id AND a.attname = 'is_superadmin')
  ) FROM targets t CROSS JOIN clients r WHERE t.id IS NOT NULL
  UNION ALL
  SELECT q.name, 'routine', jsonb_build_object(
    'source', q.source, 'enabled', q.enabled, 'function', f.oid::regprocedure::text,
    'definer', f.prosecdef, 'owner', pg_get_userbyid(f.proowner),
    'execute', ARRAY(SELECT r.rolname FROM clients r
      WHERE has_function_privilege(r.oid, f.oid, 'EXECUTE'))
  ) FROM routines q JOIN pg_catalog.pg_proc f ON f.oid = q.fn
  UNION ALL
  SELECT t.name, 'dependent view', jsonb_build_object(
    'view', v.oid::regclass::text, 'owner', pg_get_userbyid(v.relowner),
    'invoker', coalesce('security_invoker=true' = ANY(v.reloptions), false),
    'readers', ARRAY(SELECT r.rolname FROM clients r
      WHERE has_table_privilege(r.oid, v.oid, 'SELECT'))
  ) FROM targets t JOIN pg_catalog.pg_depend d ON d.refclassid = 'pg_class'::regclass
    AND d.refobjid = t.id AND d.classid = 'pg_rewrite'::regclass
  JOIN pg_catalog.pg_rewrite rw ON rw.oid = d.objid
  JOIN pg_catalog.pg_class v ON v.oid = rw.ev_class
    AND v.oid <> t.id AND v.relkind IN ('v','m')
)
SELECT name AS relation, section, jsonb_agg(DISTINCT item ORDER BY item) AS metadata
FROM details GROUP BY name, section ORDER BY name, section;
