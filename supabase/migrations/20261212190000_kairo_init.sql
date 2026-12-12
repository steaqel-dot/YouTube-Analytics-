-- KAIRO ANALYTICS — initial schema (additive only).
-- Target: Supabase project `kairo-analytics`. Creates schema `kairo`; touches nothing else.
-- Access model: RLS ON everywhere, NO policies for anon/authenticated.
-- Only service_role (Edge Functions) reads/writes.

create schema if not exists kairo;

revoke all on schema kairo from public;
revoke all on schema kairo from anon, authenticated;
grant usage on schema kairo to service_role;

-- ───────────────────────── settings, access, security ─────────────────────────

create table kairo.app_settings (
  id                      smallint primary key default 1 check (id = 1),
  timezone                text not null default 'Asia/Almaty',
  report_daily_enabled    boolean not null default true,
  report_daily_time       time not null default '09:00',
  report_weekly_enabled   boolean not null default true,
  report_weekly_dow       smallint not null default 1 check (report_weekly_dow between 1 and 7),
  report_monthly_enabled  boolean not null default true,
  store_comment_texts     boolean not null default false,
  alert_rules             jsonb not null default '{}'::jsonb,
  updated_at              timestamptz not null default now()
);
insert into kairo.app_settings (id) values (1);

create table kairo.google_connections (
  id                       uuid primary key default gen_random_uuid(),
  status                   text not null check (status in ('active','revoked','error')),
  google_sub               text,
  google_email             text,
  granted_scopes           text[] not null,
  refresh_token_enc        bytea not null,
  refresh_token_iv         bytea not null,
  access_token_enc         bytea,
  access_token_iv          bytea,
  access_token_expires_at  timestamptz,
  key_version              smallint not null default 1,
  last_refreshed_at        timestamptz,
  last_error               text,
  created_at               timestamptz not null default now(),
  revoked_at               timestamptz
);
create unique index google_connections_one_active
  on kairo.google_connections ((true)) where status = 'active';

create table kairo.oauth_states (
  state_hash          bytea primary key,
  code_verifier_enc   bytea not null,
  code_verifier_iv    bytea not null,
  telegram_user_id    bigint not null,
  expires_at          timestamptz not null,
  used_at             timestamptz,
  created_at          timestamptz not null default now()
);

create table kairo.audit_log (
  id                bigint generated always as identity primary key,
  at                timestamptz not null default now(),
  event             text not null,
  telegram_user_id  bigint,
  details           jsonb not null default '{}'::jsonb
);
create index audit_log_at_idx on kairo.audit_log (at desc);

-- ───────────────────────── YouTube entities ─────────────────────────

create table kairo.channels (
  channel_id           text primary key,
  connection_id        uuid references kairo.google_connections(id),
  title                text,
  handle               text,
  custom_url           text,
  description          text,
  published_at         timestamptz,
  country              text,
  default_language     text,
  uploads_playlist_id  text,
  thumbnails           jsonb,
  monetization_status  text not null default 'unknown'
                       check (monetization_status in ('unknown','monetized','not_monetized')),
  raw                  jsonb,
  updated_at           timestamptz not null default now()
);

create table kairo.videos (
  video_id             text primary key,
  channel_id           text not null references kairo.channels(channel_id),
  title                text,
  description          text,
  published_at         timestamptz,
  duration_seconds     integer,
  content_type         text not null default 'unknown'
                       check (content_type in ('video','short','live','premiere','unknown')),
  content_type_source  text check (content_type_source in ('analytics','heuristic')),
  privacy_status       text,
  tags                 text[],
  category_id          text,
  default_language     text,
  thumbnails           jsonb,
  live_details         jsonb,
  raw                  jsonb,
  first_seen_at        timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  removed_at           timestamptz
);
create index videos_channel_published_idx on kairo.videos (channel_id, published_at desc);

-- ───────────────────────── point-in-time snapshots (Data API) ─────────────────────────

create table kairo.channel_snapshots (
  channel_id               text not null references kairo.channels(channel_id),
  captured_at              timestamptz not null,
  subscriber_count         bigint,
  view_count               bigint,
  video_count              integer,
  hidden_subscriber_count  boolean,
  primary key (channel_id, captured_at)
);

create table kairo.video_snapshots (
  video_id       text not null references kairo.videos(video_id),
  captured_at    timestamptz not null,
  view_count     bigint,
  like_count     bigint,
  comment_count  bigint,
  primary key (video_id, captured_at)
);
create index video_snapshots_captured_brin on kairo.video_snapshots using brin (captured_at);

-- ───────────────────────── daily analytics (Analytics API) ─────────────────────────
-- NULL means "not available", never "zero".

create table kairo.channel_daily (
  channel_id                     text not null references kairo.channels(channel_id),
  date                           date not null,
  views                          bigint,
  engaged_views                  bigint,
  estimated_minutes_watched      numeric,
  average_view_duration          numeric,
  average_view_percentage        numeric,
  subscribers_gained             integer,
  subscribers_lost               integer,
  likes                          integer,
  dislikes                       integer,
  comments                       integer,
  shares                         integer,
  videos_added_to_playlists      integer,
  videos_removed_from_playlists  integer,
  estimated_revenue              numeric,
  estimated_ad_revenue           numeric,
  gross_revenue                  numeric,
  cpm                            numeric,
  playback_based_cpm             numeric,
  monetized_playbacks            bigint,
  fetched_at                     timestamptz not null default now(),
  is_final                       boolean not null default false,
  primary key (channel_id, date)
);

create table kairo.video_daily (
  video_id                       text not null references kairo.videos(video_id),
  date                           date not null,
  views                          bigint,
  engaged_views                  bigint,
  estimated_minutes_watched      numeric,
  average_view_duration          numeric,
  average_view_percentage        numeric,
  subscribers_gained             integer,
  subscribers_lost               integer,
  likes                          integer,
  dislikes                       integer,
  comments                       integer,
  shares                         integer,
  videos_added_to_playlists      integer,
  videos_removed_from_playlists  integer,
  estimated_revenue              numeric,
  estimated_ad_revenue           numeric,
  gross_revenue                  numeric,
  cpm                            numeric,
  playback_based_cpm             numeric,
  monetized_playbacks            bigint,
  fetched_at                     timestamptz not null default now(),
  is_final                       boolean not null default false,
  primary key (video_id, date)
);
create index video_daily_date_idx on kairo.video_daily (date);

create table kairo.breakdowns (
  id               bigint generated always as identity primary key,
  scope            text not null check (scope in ('channel','video')),
  scope_id         text not null,
  dimension        text not null,
  dimension_value  text not null,
  period_start     date not null,
  period_end       date not null,
  metrics          jsonb not null,
  fetched_at       timestamptz not null default now(),
  unique (scope, scope_id, dimension, dimension_value, period_start, period_end)
);
create index breakdowns_lookup_idx on kairo.breakdowns (scope, scope_id, dimension, period_start);

create table kairo.video_retention (
  video_id                        text not null references kairo.videos(video_id),
  period_start                    date not null,
  period_end                      date not null,
  elapsed_ratio                   numeric not null,
  audience_watch_ratio            numeric,
  relative_retention_performance  numeric,
  fetched_at                      timestamptz not null default now(),
  primary key (video_id, period_start, period_end, elapsed_ratio)
);

create table kairo.reach_daily (
  video_id         text not null references kairo.videos(video_id),
  date             date not null,
  impressions      bigint,
  impressions_ctr  numeric,
  source_report    text,
  fetched_at       timestamptz not null default now(),
  primary key (video_id, date)
);

create table kairo.reporting_jobs (
  report_type_id             text primary key,
  job_id                     text not null,
  created_at                 timestamptz not null default now(),
  last_downloaded_report_id  text,
  last_downloaded_at         timestamptz
);

-- ───────────────────────── honesty & operations ─────────────────────────

create table kairo.metric_availability (
  metric_key       text primary key,
  status           text not null check (status in ('available','unavailable','requires_monetization',
                                                   'requires_scope','not_in_api','unsupported','unverified')),
  source           text,
  reason           text,
  last_checked_at  timestamptz not null default now()
);

create table kairo.sync_jobs (
  id            bigint generated always as identity primary key,
  job_type      text not null,
  params        jsonb not null default '{}'::jsonb,
  dedupe_key    text unique,
  status        text not null default 'queued'
                check (status in ('queued','running','succeeded','failed','paused')),
  priority      smallint not null default 5,
  attempts      integer not null default 0,
  max_attempts  integer not null default 6,
  next_run_at   timestamptz not null default now(),
  locked_at     timestamptz,
  locked_by     text,
  last_error    text,
  created_at    timestamptz not null default now(),
  finished_at   timestamptz
);
create index sync_jobs_ready_idx on kairo.sync_jobs (priority, next_run_at) where status = 'queued';

create table kairo.api_call_log (
  id            bigint generated always as identity primary key,
  called_at     timestamptz not null default now(),
  api           text not null check (api in ('data','analytics','reporting','oauth','telegram')),
  endpoint      text not null,
  quota_cost    integer not null default 0,
  http_status   integer,
  error_reason  text,
  duration_ms   integer,
  job_id        bigint references kairo.sync_jobs(id) on delete set null
);
create index api_call_log_called_idx on kairo.api_call_log (called_at desc);

-- Data API quota resets at midnight Pacific time.
create view kairo.quota_usage_today with (security_invoker = true) as
select coalesce(sum(quota_cost), 0)::integer as units_used,
       (now() at time zone 'America/Los_Angeles')::date as pacific_date
from kairo.api_call_log
where api = 'data'
  and called_at >= ((now() at time zone 'America/Los_Angeles')::date::timestamp
                    at time zone 'America/Los_Angeles');

-- ───────────────────────── forecasts, insights, reports ─────────────────────────

create table kairo.forecasts (
  id              bigint generated always as identity primary key,
  target_scope    text not null check (target_scope in ('channel','video')),
  target_id       text not null,
  metric          text not null,
  model           text not null,
  generated_at    timestamptz not null default now(),
  training_from   date not null,
  training_to     date not null,
  horizon_days    integer not null,
  points          jsonb not null,
  backtest_mape   numeric
);
create index forecasts_target_idx on kairo.forecasts (target_scope, target_id, metric, generated_at desc);

create table kairo.ai_insights (
  id            bigint generated always as identity primary key,
  kind          text not null,
  period_start  date,
  period_end    date,
  body          text not null,
  evidence      jsonb not null,
  engine        text not null default 'rules',
  created_at    timestamptz not null default now()
);

create table kairo.reports (
  id                   bigint generated always as identity primary key,
  kind                 text not null check (kind in ('daily','weekly','monthly','custom')),
  period_start         date not null,
  period_end           date not null,
  data                 jsonb not null,
  narrative            text,
  status               text not null default 'generated'
                       check (status in ('generated','delivered','failed')),
  generated_at         timestamptz not null default now(),
  delivered_at         timestamptz,
  telegram_message_id  bigint,
  error                text,
  unique (kind, period_start, period_end)
);

-- ───────────────────────── RLS: on, no policies ─────────────────────────

do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'kairo' loop
    execute format('alter table kairo.%I enable row level security', t.tablename);
    execute format('revoke all on kairo.%I from anon, authenticated', t.tablename);
    execute format('grant all on kairo.%I to service_role', t.tablename);
  end loop;
end $$;

grant select on kairo.quota_usage_today to service_role;
grant usage, select on all sequences in schema kairo to service_role;

-- ───────────────────────── job queue RPC ─────────────────────────

create or replace function kairo.claim_jobs(p_worker text, p_max integer default 5)
returns setof kairo.sync_jobs
language sql
security definer
set search_path = ''
as $$
  update kairo.sync_jobs j
     set status = 'running', locked_at = now(), locked_by = p_worker, attempts = j.attempts + 1
   where j.id in (
     select id from kairo.sync_jobs
      where status = 'queued' and next_run_at <= now()
      order by priority, next_run_at
      limit greatest(1, least(p_max, 50))
      for update skip locked)
  returning j.*;
$$;

create or replace function kairo.enqueue_job(
  p_job_type text, p_params jsonb default '{}'::jsonb,
  p_dedupe_key text default null, p_run_at timestamptz default now(), p_priority smallint default 5)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare v_id bigint;
begin
  insert into kairo.sync_jobs (job_type, params, dedupe_key, next_run_at, priority)
  values (p_job_type, p_params, p_dedupe_key, p_run_at, p_priority)
  on conflict (dedupe_key) do update
     set next_run_at = least(kairo.sync_jobs.next_run_at, excluded.next_run_at),
         status = case when kairo.sync_jobs.status in ('succeeded','failed')
                       then 'queued' else kairo.sync_jobs.status end,
         attempts = case when kairo.sync_jobs.status in ('succeeded','failed')
                         then 0 else kairo.sync_jobs.attempts end
  returning id into v_id;
  return v_id;
end;
$$;

-- Return stuck 'running' jobs (worker crashed / timed out) to the queue.
create or replace function kairo.requeue_stale_jobs(p_older_than interval default interval '10 minutes')
returns integer
language sql
security definer
set search_path = ''
as $$
  with r as (
    update kairo.sync_jobs
       set status = case when attempts >= max_attempts then 'failed' else 'queued' end,
           locked_at = null, locked_by = null,
           last_error = coalesce(last_error, 'stale lock released')
     where status = 'running' and locked_at < now() - p_older_than
    returning 1)
  select count(*)::integer from r;
$$;

revoke all on function kairo.claim_jobs(text, integer) from public, anon, authenticated;
revoke all on function kairo.enqueue_job(text, jsonb, text, timestamptz, smallint) from public, anon, authenticated;
revoke all on function kairo.requeue_stale_jobs(interval) from public, anon, authenticated;
grant execute on function kairo.claim_jobs(text, integer) to service_role;
grant execute on function kairo.enqueue_job(text, jsonb, text, timestamptz, smallint) to service_role;
grant execute on function kairo.requeue_stale_jobs(interval) to service_role;
