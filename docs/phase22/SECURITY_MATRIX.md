# Authorization and security matrix

Roles: Officer (O), Station roster manager (M), Supervisor (S), Administrator (A). Revenue and Excise staff exist as rostered personnel; they have no login role because no permission policy has been approved.

| Capability | O | M | S | A |
| --- | --- | --- | --- | --- |
| Submit inspection, start journey | own post | | | |
| Read inspections and incidents | own post | none | all | all |
| Continue, complete or cancel a journey; reinforcement request; amendments, corrections, seizure entry | own post | | yes | yes |
| Update incident status; review alerts, corrections, seizure disposition | | | yes | yes |
| Coordination messages | own post | yes | yes | yes |
| Register or edit check posts | | | | yes |
| Extend post dates, officer assignments | | | yes | yes |
| Personnel and weekly rosters | | own stations | | yes |
| Shift and role configuration, users, settings | | | | yes |
| Consolidated report, audit log | | | yes | yes |
| MFA required | no | yes | yes | yes |

The server is authoritative (`server/src/commands.ts`, row policies in `server/migrations/002_security.sql`).

## Controls and how they were checked

| Control | Check |
| --- | --- |
| scrypt password hashes; 5 failures lock for 15 min | integration test |
| TOTP with replay protection; secret AES-GCM encrypted | integration test |
| HttpOnly session, double-submit CSRF | integration test |
| Server sets officer, post, reference number, time | integration test |
| Row-level security; read role cannot write or read credentials | integration test |
| Append-only audit tables; app role cannot delete inspections | integration test |
| Private evidence, content sniffing, server SHA-256, signed links | integration test |
| Rate limits per IP and user (in memory, single process) | code only |
| Security headers on responses | code only |

## Open items

- No OWASP ASVS 5.0 assessment or penetration test has been done.
- No Content-Security-Policy or HSTS header; TLS must be terminated by a proxy.
- No account provisioning, password change or MFA enrolment screens. Accounts come from the sample seed.
- No encryption of evidence at rest, malware scanning, retention or deletion policy.
- Evidence integrity checks recorded by the client (`recordEvidenceCheck`) are client-reported.
- Rate limits reset on restart.
