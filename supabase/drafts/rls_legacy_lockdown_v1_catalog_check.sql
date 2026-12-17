-- READ-ONLY verification for rls_legacy_lockdown_v1.sql (+ account_deletion_service_grant_v1.sql). Run after applying.
-- Every query must return the "expected" shown. No data is read or changed.

-- 1. Legacy tables with ANY client policy or privilege (expected: 0 rows)
select p.tablename as table_name, 'policy' as kind from pg_policies p
where p.schemaname='public' and p.tablename not in ('profiles','subscriptions','case_completions','mcq_answers','ecg_competency_attempts','echo_competency_events','ward_practice_checkpoints','apple_subscription_events','leaderboard','user_progress','cases','kg_nodes','kg_edges')
union all
select g.table_name, 'grant:'||g.grantee from information_schema.role_table_grants g
where g.table_schema='public' and g.grantee in ('anon','authenticated','PUBLIC') and g.table_name not in ('profiles','subscriptions','case_completions','mcq_answers','ecg_competency_attempts','echo_competency_events','ward_practice_checkpoints','apple_subscription_events','leaderboard','user_progress','cases','kg_nodes','kg_edges');

-- 2. RLS disabled anywhere in public (expected: 0 rows)
select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity;

-- 3. Anon privileges anywhere in public (expected: 0 rows)
select table_name, string_agg(privilege_type, ',') from information_schema.role_table_grants where table_schema='public' and grantee='anon' group by 1;

-- 4. Knowledge graph (expected: 2 rows, both SELECT to authenticated only)
select tablename, policyname, cmd, roles::text from pg_policies where schemaname='public' and tablename in ('kg_nodes','kg_edges');

-- 5. Account deletion prerequisite (expected: true)
select has_table_privilege('service_role','public.ecg_competency_attempts','DELETE') as service_can_delete_ecg;
