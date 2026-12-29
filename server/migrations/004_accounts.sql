alter table ecp.credentials add column if not exists must_change_password boolean not null default false;
alter table ecp.credentials add column if not exists recovery_codes text[] not null default '{}';
alter table ecp.credentials add column if not exists totp_pending_enc text;
alter table ecp.mfa_challenges add column if not exists purpose text not null default 'mfa';

-- Department staff see only their assigned check post, and only their department's categories.
create or replace function ecp.department_category(c text) returns boolean language sql stable as $$
  select (ecp.role() = 'revenue_officer' and c in ('cash','other'))
      or (ecp.role() = 'excise_officer' and c in ('liquor','drugs')) $$;
grant execute on function ecp.department_category(text) to ecp_reader, ecp_engine;

drop policy if exists department_scope on ecp.incidents;
create policy department_scope on ecp.incidents for select to ecp_reader
  using (check_post_id = ecp.post() and ecp.department_category(doc->>'category'));
drop policy if exists department_scope on ecp.inspections;
create policy department_scope on ecp.inspections for select to ecp_reader
  using (check_post_id = ecp.post() and ecp.role() in ('revenue_officer','excise_officer')
         and exists (select 1 from ecp.incidents i where i.inspection_id = inspections.id and ecp.department_category(i.doc->>'category')));
drop policy if exists department_scope on ecp.seizure_items;
create policy department_scope on ecp.seizure_items for select to ecp_reader
  using (check_post_id = ecp.post() and ecp.role() in ('revenue_officer','excise_officer')
         and exists (select 1 from ecp.incidents i where i.id = seizure_items.incident_id and ecp.department_category(i.doc->>'category')));
drop policy if exists department_scope on ecp.evidence_records;
create policy department_scope on ecp.evidence_records for select to ecp_reader
  using (check_post_id = ecp.post() and ecp.role() in ('revenue_officer','excise_officer')
         and exists (select 1 from ecp.incidents i where i.check_post_id = ecp.post()
                       and i.inspection_id = evidence_records.doc->>'inspectionId'
                       and ecp.department_category(i.doc->>'category')));
