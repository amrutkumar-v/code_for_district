# Authorization and security matrix

Roles: Officer (O), Station roster manager (M), Supervisor (S), Administrator (A), Revenue officer and Excise officer (D).

Department accounts are limited to their assigned check post and their own seizure categories (Revenue: cash, other; Excise: liquor, drugs): they read the matching incidents, inspections, seizure items and evidence, record seizure items in those categories, and send coordination messages for their post. This least-privilege set is an assumption made by the developer; no departmental permission policy has been supplied or approved. They are not in the table below.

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
| Rate limits per IP and user (in memory, single process) | observed: a test run was refused after exceeding the sign-in limit |
| Content-Security-Policy, frame, referrer and type headers; HSTS when secure cookies are on | `csp.mjs`: OCR and map work, no violations; clean-install check saw HSTS and Secure cookies |
| Temporary passwords, forced change, MFA enrolment, recovery codes, session revocation, last-administrator guard | integration test |
| Department accounts see only their categories at their post | integration and screen tests |
| Stale writes rejected (428 without a version, 409 on conflict) | integration and concurrency tests |
| Evidence integrity check recomputes the hash on the server | screen test |

## Open items

- No OWASP ASVS 5.0 assessment or penetration test has been done.
- No encryption of evidence at rest by the application, malware scanning, retention or deletion policy.
- Rate limits and live-update listeners are held in memory: run one instance, and limits reset on restart.
- The first factor for officers is a password only unless the policy is changed to require MFA for them.
- TLS is not terminated by the application; put it behind an HTTPS proxy.
