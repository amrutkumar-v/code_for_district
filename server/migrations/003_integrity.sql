-- Reference numbers come from a sequence, so two officers can never be issued the same one.
create sequence if not exists ecp.inspection_ref_seq;
select setval('ecp.inspection_ref_seq', greatest(
  (select coalesce(max((regexp_match(doc->>'refNo', '(\d+)$'))[1]::bigint), 0) from ecp.inspections),
  (select last_value from ecp.inspection_ref_seq), 1));
grant usage, select on sequence ecp.inspection_ref_seq to ecp_engine;

-- Plate lookups drive the targeted reads of every inspection and journey.
create or replace function ecp.plate(v text) returns text language sql immutable as
  $$ select regexp_replace(upper(coalesce(v, '')), '[\s-]+', '', 'g') $$;
grant execute on function ecp.plate(text) to ecp_engine, ecp_reader;
create index if not exists inspections_plate_idx on ecp.inspections (ecp.plate(doc->>'vehicleNo'));
create index if not exists journeys_plate_idx on ecp.journeys (ecp.plate(doc->>'vehicleNumber'));
create index if not exists inspections_created_idx on ecp.inspections ((doc->>'createdAt') desc);
create index if not exists incidents_created_idx on ecp.incidents ((doc->>'createdAt') desc);
create index if not exists audit_logs_ord_idx on ecp.audit_logs (ord desc);
