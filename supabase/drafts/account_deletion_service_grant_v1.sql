-- Account deletion fix (v1). DRAFT. Proven only on the local replica. NOT applied anywhere.
-- Finding (production catalog, read-only, 2026-12-17): service_role has only INSERT, SELECT on
-- public.ecg_competency_attempts. The delete-account Edge Function deletes from that table (after it has already
-- deleted the profile row), so it fails with permission denied, returns account_cleanup_failed, and leaves a
-- half-deleted account. ecg_competency_attempts.user_id also references auth.users with NO ACTION, so the auth
-- user cannot be removed while attempt rows exist.
-- Owner call: this makes learner ECG attempt records erasable on account deletion (appropriate for learner data).
-- It does not touch subscriptions or apple_subscription_events (retention decision still open).
begin;
set local lock_timeout = '5s';
grant delete on table public.ecg_competency_attempts to service_role;
do $assert$
begin
  if not has_table_privilege('service_role', 'public.ecg_competency_attempts', 'DELETE') then
    raise exception 'service_role cannot delete ecg_competency_attempts';
  end if;
  if has_table_privilege('anon', 'public.ecg_competency_attempts', 'DELETE') or has_table_privilege('authenticated', 'public.ecg_competency_attempts', 'DELETE') then
    raise exception 'client roles must not be able to delete ecg_competency_attempts';
  end if;
end
$assert$;
commit;
