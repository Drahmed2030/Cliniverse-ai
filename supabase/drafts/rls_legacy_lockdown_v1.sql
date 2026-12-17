-- Cliniverse narrow release: legacy table lockdown (v1)
-- Status: DRAFT. Proven only on a local replica of the production catalog (supabase/tests/legacy-lockdown).
-- NOT applied to staging (staging project is no longer reachable) and NOT applied to production.
-- Apply order: rls_isolation_reconciled_v1.sql FIRST (profile/subscription grants the signed-in app needs), then this file.
--
-- Why: production has legacy tables whose policies are open to role PUBLIC (anon key, which ships in the client
-- bundle): cm_patients, cm_interpretations, logbook_entries, mood_logs, device_settings, generated_cases, lectures,
-- lecture_questions, lecture_votes, medical_news, pubmed_articles, clinical_case_embeddings, app_errors.
-- Others are readable by anon: clinical_documents, daily_cases, live_cases, mcq_questions.
--
-- Effect: every legacy table becomes deny-by-default for anon and authenticated (RLS stays on, all policies dropped,
-- all privileges revoked). service_role is untouched and bypasses RLS, so API routes and the delete-account
-- function keep working. Knowledge graph tables become read-only for signed-in users and closed to anon.
-- Tables the narrow release uses are NOT touched: profiles, subscriptions, case_completions, mcq_answers,
-- ecg_competency_attempts, echo_competency_events, ward_practice_checkpoints, apple_subscription_events,
-- leaderboard, user_progress, cases.
-- Data impact: none (no rows are read, changed or deleted). Rollback: rls_legacy_lockdown_v1.rollback.sql.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $lockdown$
declare
  t text;
  p record;
  closed text[] := array[
    'api_cache',
    'app_errors',
    'case_attempts',
    'case_cache',
    'clinical_case_embeddings',
    'clinical_documents',
    'clinical_images',
    'clinical_posts',
    'cm_interpretations',
    'cm_patients',
    'consultation_reports',
    'daily_cases',
    'device_settings',
    'doctor_profiles',
    'email_list',
    'evaluation_cases',
    'evaluation_runs',
    'exam_usage',
    'feedback',
    'generated_cases',
    'generated_questions',
    'guidelines',
    'intelligence_feed',
    'lab_reference',
    'lecture_questions',
    'lecture_votes',
    'lectures',
    'live_cases',
    'logbook_entries',
    'mcq_attempts',
    'mcq_questions',
    'medical_news',
    'medications',
    'mood_logs',
    'nexus_cases',
    'nexus_messages',
    'nexus_votes',
    'post_comments',
    'pubmed_articles',
    'pulse_answers',
    'pulse_questions',
    'question_bank',
    'test_table',
    'user_activity'
  ];
begin
  foreach t in array closed loop
    execute format('alter table public.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('revoke all privileges on table public.%I from public, anon, authenticated', t);
  end loop;
end
$lockdown$;

-- Knowledge graph (Clinical Orbit reads it after sign-in): read-only for authenticated, closed to anon.
drop policy if exists "public read nodes" on public.kg_nodes;
drop policy if exists "public read edges" on public.kg_edges;
drop policy if exists "kg_nodes_select_authenticated" on public.kg_nodes;
drop policy if exists "kg_edges_select_authenticated" on public.kg_edges;
create policy "kg_nodes_select_authenticated" on public.kg_nodes for select to authenticated using (true);
create policy "kg_edges_select_authenticated" on public.kg_edges for select to authenticated using (true);
revoke all privileges on table public.kg_nodes, public.kg_edges from public, anon, authenticated;
grant select on table public.kg_nodes, public.kg_edges to authenticated;

-- Self-verifying assertions (exact end state, not just "looks right").
do $assertions$
declare
  bad text;
begin
  select string_agg(distinct c.relname, ', ') into bad
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity;
  if bad is not null then raise exception 'RLS disabled on: %', bad; end if;

  select string_agg(distinct p.tablename, ', ') into bad
  from pg_policies p
  where p.schemaname = 'public'
    and p.tablename not in ('profiles','subscriptions','case_completions','mcq_answers','ecg_competency_attempts',
                            'echo_competency_events','ward_practice_checkpoints','apple_subscription_events',
                            'leaderboard','user_progress','cases','kg_nodes','kg_edges');
  if bad is not null then raise exception 'policies remain on legacy tables: %', bad; end if;

  select string_agg(distinct g.table_name, ', ') into bad
  from information_schema.role_table_grants g
  where g.table_schema = 'public' and g.grantee in ('anon','authenticated','PUBLIC')
    and g.table_name not in ('profiles','subscriptions','case_completions','mcq_answers','ecg_competency_attempts',
                             'echo_competency_events','ward_practice_checkpoints','apple_subscription_events',
                             'leaderboard','user_progress','cases','kg_nodes','kg_edges');
  if bad is not null then raise exception 'client privileges remain on legacy tables: %', bad; end if;

  if (select count(*) from pg_policies where schemaname='public' and tablename in ('kg_nodes','kg_edges')) <> 2 then
    raise exception 'knowledge graph must have exactly one policy per table';
  end if;
  if has_table_privilege('anon', 'public.kg_nodes', 'SELECT') or has_table_privilege('anon', 'public.kg_edges', 'SELECT') then
    raise exception 'anon can still read the knowledge graph';
  end if;
  if has_table_privilege('authenticated', 'public.kg_nodes', 'INSERT') or has_table_privilege('authenticated', 'public.kg_edges', 'UPDATE')
     or has_table_privilege('authenticated', 'public.kg_nodes', 'DELETE') then
    raise exception 'authenticated can still write the knowledge graph';
  end if;
end
$assertions$;

commit;
