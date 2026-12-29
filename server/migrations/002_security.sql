-- Two runtime roles, neither a superuser nor BYPASSRLS:
--   ecp_reader : every read request; row-level security scopes rows to the signed-in user.
--   ecp_engine : authentication and business transactions (authorization is enforced by the server
--                command policy before any write).
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'ecp_reader') then create role ecp_reader login; end if;
  if not exists (select 1 from pg_roles where rolname = 'ecp_engine') then create role ecp_engine login; end if;
end $$;
revoke all on schema ecp from public;
revoke all on all tables in schema ecp from public;
grant usage on schema ecp to ecp_reader, ecp_engine;
grant usage on schema public to ecp_reader, ecp_engine;

create or replace function ecp.uid() returns text language sql stable as $$ select nullif(current_setting('app.user_id', true), '') $$;
create or replace function ecp.role() returns text language sql stable as $$ select nullif(current_setting('app.role', true), '') $$;
create or replace function ecp.post() returns text language sql stable as $$ select nullif(current_setting('app.check_post_id', true), '') $$;
create or replace function ecp.stations() returns text[] language sql stable as $$
  select coalesce(array(select jsonb_array_elements_text(nullif(current_setting('app.stations', true), '')::jsonb)), '{}') $$;
create or replace function ecp.is_command() returns boolean language sql stable as $$ select ecp.role() in ('admin','supervisor') $$;
create or replace function ecp.station_post(p text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from ecp.check_posts c where c.id = p and c.doc->>'policeStation' = any (ecp.stations())) $$;

do $$
declare r record;
begin
  for r in select * from (values
    ('users',                 $q$ ecp.uid() is not null $q$),
    ('check_posts',           $q$ ecp.uid() is not null $q$),
    ('shift_definitions',     $q$ ecp.uid() is not null $q$),
    ('settings',              $q$ ecp.uid() is not null $q$),
    ('route_estimates',       $q$ ecp.uid() is not null $q$),
    ('route_estimate_audit',  $q$ ecp.is_command() $q$),
    ('journeys',              $q$ ecp.role() in ('admin','supervisor','officer') $q$),
    ('journey_events',        $q$ ecp.role() in ('admin','supervisor','officer') $q$),
    ('journey_alerts',        $q$ ecp.role() in ('admin','supervisor','officer') $q$),
    ('journey_legs',          $q$ ecp.role() in ('admin','supervisor','officer') $q$),
    ('travel_time_anomalies', $q$ ecp.role() in ('admin','supervisor','officer') $q$),
    ('inspections',           $q$ ecp.is_command() or (ecp.role() = 'officer' and check_post_id = ecp.post()) $q$),
    ('incidents',             $q$ ecp.is_command() or (ecp.role() = 'officer' and check_post_id = ecp.post()) $q$),
    ('inspection_corrections',$q$ ecp.is_command() or (ecp.role() = 'officer' and doc->>'checkPostId' = ecp.post()) $q$),
    ('seizure_items',         $q$ ecp.is_command() or (ecp.role() = 'officer' and check_post_id = ecp.post()) $q$),
    ('evidence_records',      $q$ ecp.is_command() or (ecp.role() = 'officer' and check_post_id = ecp.post()) $q$),
    ('audit_logs',            $q$ ecp.is_command() $q$),
    ('insight_reviews',       $q$ ecp.is_command() $q$),
    ('coord_messages',        $q$ ecp.is_command() or doc->>'senderId' = ecp.uid()
                                  or (ecp.uid() is not null and doc->>'targetCheckPostId' is null and doc->>'checkPostId' is null)
                                  or ecp.post() in (doc->>'targetCheckPostId', doc->>'checkPostId') $q$),
    ('officer_assignments',   $q$ ecp.is_command() or officer_id = ecp.uid() $q$),
    ('reinforcement_requests',$q$ ecp.is_command() or check_post_id = ecp.post() $q$),
    ('personnel_records',     $q$ ecp.is_command() or (ecp.role() = 'station_roster_manager' and doc->>'policeStation' = any (ecp.stations())) $q$),
    ('weekly_rosters',        $q$ ecp.is_command() or check_post_id = ecp.post()
                                  or (ecp.role() = 'station_roster_manager' and ecp.station_post(check_post_id)) $q$),
    ('roster_assignments',    $q$ ecp.is_command() or doc->>'checkPostId' = ecp.post()
                                  or (ecp.role() = 'station_roster_manager' and ecp.station_post(doc->>'checkPostId')) $q$)
  ) as v(tbl, cond)
  loop
    execute format('alter table ecp.%I enable row level security', r.tbl);
    execute format('drop policy if exists read_scope on ecp.%I', r.tbl);
    execute format('create policy read_scope on ecp.%I for select to ecp_reader using (%s)', r.tbl, r.cond);
    execute format('drop policy if exists engine_all on ecp.%I', r.tbl);
    execute format('create policy engine_all on ecp.%I for all to ecp_engine using (true) with check (true)', r.tbl);
    execute format('grant select on ecp.%I to ecp_reader', r.tbl);
    execute format('grant select, insert, update on ecp.%I to ecp_engine', r.tbl);
  end loop;
end $$;
-- Only draft roster slots are ever removed; nothing else can be deleted by the application.
grant delete on ecp.roster_assignments to ecp_engine;
revoke update on ecp.audit_logs from ecp_engine;
grant select, insert, update on ecp.credentials, ecp.sessions, ecp.mfa_challenges to ecp_engine;
grant select, insert on ecp.idempotency_keys, ecp.media, ecp.security_audit to ecp_engine;
grant execute on all functions in schema ecp to ecp_reader, ecp_engine;
