-- Evidence bytes for hosts without a persistent disk (ECP_EVIDENCE_STORE=database).
-- Append-only for the application: it can add and read, never change or remove. The reader role has no access.
create table if not exists ecp.media_blobs (
  storage_name text primary key,
  bytes bytea not null check (octet_length(bytes) > 0));
alter table ecp.media_blobs enable row level security;
drop policy if exists engine_all on ecp.media_blobs;
create policy engine_all on ecp.media_blobs for all to ecp_engine using (true) with check (true);
grant select, insert on ecp.media_blobs to ecp_engine;
