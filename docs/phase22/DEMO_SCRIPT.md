# Demonstration script (BACKEND mode, synthetic data)

Use two separate browser profiles so the sessions are independent. Accounts: `server/.accounts.json`.

1. Administrator `adm1`: Check Posts, register a post. Under Rosters & Shifts, make sure the personnel directory has one person per role and shift.
2. Roster manager `rm1`: create next week's roster for cp-1, assign all six roles for three shifts over seven days (126 slots), publish.
3. Officer `off1` signs in on the first device.
4. Quick inspection of a sample vehicle.
5. Record destination and expected next check post.
6. Officer `off2` inspects the same vehicle; record the route discrepancy.
7. In detailed mode attach a PDF, choose "Problem found" and submit, which opens an incident.
8. Supervisor `sup1` on the second device sees the records appear without reloading.
9. Supervisor acknowledges the incident and resolves the route alert.
10. Reports: show the consolidated figures.

Assigning 126 slots by hand takes several minutes: prepare the roster beforehand. `node server/tests/scenario.mjs` performs all ten steps through the screens on a freshly seeded database.

Say plainly during the demo: all people and vehicles are fictional; travel expectations are declared by the officer, there is no GPS tracking and no live routing service; the database runs on this laptop.
