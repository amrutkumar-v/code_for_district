-- ECP Shivamogga central schema. Additive only; never drops data.
-- Each domain record keeps the frontend DTO in `doc` (camelCase, the API contract)
-- and exposes the columns that carry constraints and relationships as generated columns.
create extension if not exists postgis with schema public;
create extension if not exists btree_gist with schema public;
create schema if not exists ecp;

do $$
declare t text;
begin
  foreach t in array array[
    'users','check_posts','inspections','incidents','journeys','journey_events','journey_alerts',
    'journey_legs','travel_time_anomalies','route_estimates','route_estimate_audit','evidence_records',
    'inspection_corrections','seizure_items','coord_messages','audit_logs','officer_assignments',
    'reinforcement_requests','personnel_records','shift_definitions','weekly_rosters',
    'roster_assignments','insight_reviews','settings'
  ] loop
    execute format('create table if not exists ecp.%I (
      id text primary key,
      doc jsonb not null check (jsonb_typeof(doc) <> ''null''),
      version integer not null default 1,
      ord bigint generated always as identity,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now())', t);
  end loop;
end $$;

-- Relationships (deferred: one business action writes several related rows).
create or replace function ecp.add_ref(tbl text, col text, path text, target text) returns void
language plpgsql as $$
begin
  execute format('alter table ecp.%I add column if not exists %I text generated always as (nullif(doc->>%L, '''')) stored', tbl, col, path);
  if target is not null and not exists (select 1 from pg_constraint where conname = tbl || '_' || col || '_fk') then
    execute format('alter table ecp.%I add constraint %I foreign key (%I) references ecp.%I(id) deferrable initially deferred', tbl, tbl || '_' || col || '_fk', col, target);
  end if;
  execute format('create index if not exists %I on ecp.%I (%I)', tbl || '_' || col || '_idx', tbl, col);
end $$;

select ecp.add_ref('users','check_post_id','checkPostId','check_posts');
select ecp.add_ref('inspections','check_post_id','checkPostId','check_posts');
select ecp.add_ref('inspections','officer_id','officerId','users');
select ecp.add_ref('inspections','ref_no','refNo',null);
select ecp.add_ref('inspections','vehicle_no','vehicleNo',null);
select ecp.add_ref('inspections','result','result',null);
select ecp.add_ref('incidents','inspection_id','inspectionId','inspections');
select ecp.add_ref('incidents','check_post_id','checkPostId','check_posts');
select ecp.add_ref('incidents','status','status',null);
select ecp.add_ref('journeys','origin_check_post_id','originCheckpostId','check_posts');
select ecp.add_ref('journey_events','journey_id','journeyId','journeys');
select ecp.add_ref('journey_alerts','journey_id','journeyId','journeys');
select ecp.add_ref('journey_legs','journey_id','journeyId','journeys');
select ecp.add_ref('travel_time_anomalies','journey_id','journeyId','journeys');
select ecp.add_ref('inspection_corrections','inspection_id','inspectionId','inspections');
select ecp.add_ref('seizure_items','incident_id','incidentId','incidents');
select ecp.add_ref('seizure_items','check_post_id','checkPostId','check_posts');
select ecp.add_ref('evidence_records','check_post_id','checkPostId',null);
select ecp.add_ref('officer_assignments','officer_id','officerId','users');
select ecp.add_ref('officer_assignments','check_post_id','checkPostId','check_posts');
select ecp.add_ref('reinforcement_requests','check_post_id','checkPostId','check_posts');
select ecp.add_ref('weekly_rosters','check_post_id','checkPostId','check_posts');
select ecp.add_ref('roster_assignments','roster_id','rosterId','weekly_rosters');
select ecp.add_ref('roster_assignments','personnel_id','personnelId','personnel_records');
select ecp.add_ref('roster_assignments','shift_date','date',null);
select ecp.add_ref('roster_assignments','shift_id','shiftId',null);
select ecp.add_ref('roster_assignments','status','status',null);

create unique index if not exists inspections_ref_no_uq on ecp.inspections (ref_no);
create unique index if not exists roster_no_double_booking on ecp.roster_assignments (personnel_id, shift_date, shift_id)
  where status is distinct from 'superseded';

alter table ecp.inspections drop constraint if exists inspections_cash_rule;
alter table ecp.inspections add constraint inspections_cash_rule check (
  case doc->>'cashCheckStatus'
    when 'not_checked' then doc->>'cashAmount' is null
    when 'checked_none' then coalesce((doc->>'cashAmount')::numeric, -1) = 0
    when 'cash_found' then coalesce((doc->>'cashAmount')::numeric, 0) > 0
    else coalesce((doc->>'cashAmount')::numeric, 0) >= 0
  end);
alter table ecp.inspections drop constraint if exists inspections_result_rule;
alter table ecp.inspections add constraint inspections_result_rule
  check (doc->>'result' in ('cleared','suspected','document_issue'));
alter table ecp.incidents drop constraint if exists incidents_status_rule;
alter table ecp.incidents add constraint incidents_status_rule
  check (doc->>'status' in ('reported','acknowledged','investigating','closed'));

alter table ecp.check_posts add column if not exists location public.geography(Point,4326)
  generated always as (public.st_setsrid(public.st_makepoint((doc->>'lng')::float8, (doc->>'lat')::float8), 4326)::public.geography) stored;
create index if not exists check_posts_location_idx on ecp.check_posts using gist (location);
alter table ecp.check_posts drop constraint if exists check_posts_wgs84;
alter table ecp.check_posts add constraint check_posts_wgs84
  check ((doc->>'lat')::float8 between -90 and 90 and (doc->>'lng')::float8 between -180 and 180);

-- Accounts, sessions and infrastructure (never exposed through the read role).
create table if not exists ecp.credentials (
  user_id text primary key references ecp.users(id),
  username text not null unique,
  password_hash text not null,
  totp_secret_enc text,
  totp_last_step bigint,
  failed_count integer not null default 0,
  locked_until timestamptz,
  active boolean not null default true);
create table if not exists ecp.sessions (
  token_hash text primary key,
  user_id text not null references ecp.users(id),
  csrf text not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now());
create table if not exists ecp.mfa_challenges (
  id text primary key,
  user_id text not null references ecp.users(id),
  expires_at timestamptz not null,
  attempts integer not null default 0,
  consumed_at timestamptz);
create table if not exists ecp.idempotency_keys (
  user_id text not null, key text not null, command text not null, request_hash text not null,
  response jsonb not null, created_at timestamptz not null default now(),
  primary key (user_id, key));
create table if not exists ecp.media (
  id text primary key, kind text not null check (kind in ('document','vehicle_photo','video')),
  name text not null, mime_type text not null, size_bytes bigint not null check (size_bytes > 0),
  sha256 text not null, storage_name text not null unique, uploaded_by text not null references ecp.users(id),
  check_post_id text, created_at timestamptz not null default now());
create table if not exists ecp.security_audit (
  id bigint generated always as identity primary key, at timestamptz not null default now(),
  actor_id text, action text not null, target text, ok boolean not null, ip text, detail jsonb);

create or replace function ecp.append_only() returns trigger language plpgsql as $$
begin raise exception '% is append-only', tg_table_name; end $$;
drop trigger if exists audit_logs_append_only on ecp.audit_logs;
create trigger audit_logs_append_only before update or delete on ecp.audit_logs for each row execute function ecp.append_only();
drop trigger if exists security_audit_append_only on ecp.security_audit;
create trigger security_audit_append_only before update or delete on ecp.security_audit for each row execute function ecp.append_only();
