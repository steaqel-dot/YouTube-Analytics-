-- KAIRO ANALYTICS — Phase 3: scheduled sync. Additive only.
-- * kairo.schedule_job: insert-once job for a time bucket (never re-queues a finished job).
-- * Vault secret `kairo_cron_secret` (random, generated in the database, never in the repo).
-- * pg_cron calls the `sync-worker` Edge Function every 10 minutes via pg_net.

create extension if not exists pg_net;
create extension if not exists pg_cron;

create or replace function kairo.schedule_job(
  p_job_type text, p_params jsonb, p_dedupe_key text, p_priority smallint default 5)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare v_id bigint;
begin
  insert into kairo.sync_jobs (job_type, params, dedupe_key, priority)
  values (p_job_type, p_params, p_dedupe_key, p_priority)
  on conflict (dedupe_key) do nothing
  returning id into v_id;
  return v_id;
end $$;

revoke all on function kairo.schedule_job(text, jsonb, text, smallint) from public, anon, authenticated;
grant execute on function kairo.schedule_job(text, jsonb, text, smallint) to service_role;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'kairo_cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'kairo_cron_secret',
                                'KAIRO: shared secret for pg_cron -> sync-worker calls');
  end if;
end $$;

select cron.unschedule(jobid) from cron.job where jobname = 'kairo-sync';
select cron.schedule(
  'kairo-sync',
  '*/10 * * * *',
  $cron$
  select net.http_post(
    url := 'https://mikqsmpzwvsvccciffpa.supabase.co/functions/v1/sync-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'kairo_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000)
  $cron$
);
