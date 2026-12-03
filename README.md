# Umpire Education portal

Training and accreditation for Australian baseball umpires: lessons, animations, practice quizzes, exams and certificates. Phase 1: the portal, umpires entered by hand, training sessions and hours, the Community lessons with animations, practice quizzes, the online Community check, and certificates with a public verify page.

## What's here

| Path | What it is |
| --- | --- |
| `public/index.html` | The whole front end: one self-contained page, no outside libraries |
| `public/img/` | ABU logo (full and small), app icons, link-preview image |
| `functions/` | Server routes (Cloudflare Pages Functions) |
| `src/lib/` | Shared server code: sessions, sign-in codes, email, roster import |
| `migrations/` | Database schema and seed data (Cloudflare D1) |
| `sample-data/roster-sample.csv` | Made-up roster for testing; no real people |
| `scripts/dev/` | Local preview server that imitates Cloudflare |
| `scripts/test.mjs` | API and security tests |
| `scripts/test-pd.mjs` | Tests for the ongoing-training rules |
| `public/lessons/*.json` | Lesson pages, with animations written as data (positions over time) |
| `content/questions/community.json` | The Community question bank; `scripts/build-content.mjs` turns it into SQL |
| `src/lib/pd.js` | The ongoing-training rules: windows, grace period, dropping and restoring a level |
| `scripts/ui-check.mjs` | Browser check at 390px and 1280px, light and dark |

## How sign-in works

1. Only people on the imported roster can sign in.
2. They enter their email and get a 6-digit code, valid for 10 minutes. Only a hash of it is stored, peppered with a secret.
3. Five wrong tries cancel the code. A new code cancels the old one. At most 3 codes per 15 minutes.
4. The answer is the same whether or not an email is on the roster, so the roster can't be guessed.
5. Sessions last 30 days in a `__Host-` cookie that is HttpOnly, Secure and SameSite=Lax; only its hash is stored.
6. Changes must come from this site (origin check), and every admin action is logged.

Roles: umpire, mentor, assessor, instructor, admin. A roster import can set any role except admin.

## API

| Route | Who | Does |
| --- | --- | --- |
| `GET /api/session` | anyone | Whether you're signed in |
| `POST /api/auth/request-code` | anyone | Sends a sign-in code |
| `POST /api/auth/verify-code` | anyone | Signs in |
| `POST /api/auth/sign-out` | signed in | Signs out |
| `GET /api/me` | signed in | Your record and progress |
| `GET /api/modules` | signed in | The module map, with your progress |
| `GET /api/admin/people` | admin | Everyone on the roster |
| `POST /api/admin/people` | admin | Grant or remove a role |
| `POST /api/admin/roster` | admin | Import a roster CSV (`?dryRun=1` to check only) |
| `GET /api/sessions` | signed in | Training sessions with your reply and attendance |
| `POST /api/sessions` | signed in | Reply going / can't make it |
| `POST /api/staff/sessions` | admin, instructor | Publish, edit, cancel a session |
| `GET/POST /api/staff/attendance` | admin, instructor | Mark attendance; add a new person on the spot |
| `GET /api/staff/people` | admin, instructor | Names, for choosing instructors |
| `GET/POST /api/admin/person` | admin | One person: details, accreditations, hours, rules checks |
| `GET/POST /api/admin/compliance` | admin | Everyone's training standing; rules updates |
| `GET/POST /api/modules` | signed in | Module map; start or complete a module |
| `GET/POST /api/practice` | signed in | Practice questions; marked on the server |
| `GET/POST /api/exam` | signed in | Readiness, start, answer (locks), submit; certificate on a pass |
| `GET /api/certificate` | owner, admin | A certificate to print |
| `GET /api/verify` | anyone | Check a certificate code |
| `GET/POST /api/admin/content` | admin | Review questions and modules; approve; open modules; edit tags |
| `GET/POST /api/admin/blueprint` | admin | Exam blueprints: topic pools and difficulty mix |
| `GET/POST /api/survey` | signed in | The end-of-pilot survey |
| `POST /api/report` | signed in | Report a problem with a lesson or question |
| `GET/POST /api/admin/pilot` | admin | Pilot dashboard data; open or close the survey |
| `GET/POST /api/admin/reports` | admin | Problem reports |
| `GET/POST /api/staff/session-mail` | admin, instructor | Counts and history; email a session invitation, reminder or cancellation notice (one Resend batch call, up to 300 people) |
| `GET /api/admin/export` | admin (attendance: instructors too) | CSV downloads: `kind=people`, `hours`, `sessions`, `attendance[&session=N]`; formula-safe, each one logged |
| `GET /api/admin/audit` | admin | Activity log, newest first, filtered by group or text; sign-ins hidden unless asked |
| `GET /api/health` | anyone | Health check |

## How exam papers are built

One question bank serves every level. Each question has a topic, a difficulty (1 Community to 4 National), a use (practice, exam or both) and an optional same-point group.
Each exam has a blueprint: topic pools, each with a number of questions, and a difficulty mix across the paper.
A paper takes exactly each pool's number, follows the mix as closely as the bank allows, never includes two questions from one group, and uses questions the umpire hasn't seen in any exam first (then the ones seen longest ago).
Tests: `scripts/test-paper.mjs`.

## Ongoing training rules

- Training years run 1 July to 30 June. The year someone is accredited in is their accreditation year: nothing is owed.
- Then fixed two-year windows: Community 2 hours; Association and above 8 hours plus the rules-update check for each year of the window that had one published.
- Short on 30 June: still accredited until 30 September. Hours in that grace period count to the closed window only.
- Still short on 1 October: drop to Community (if 2+ hours) or lapsed. Later hours fill the shortfall first; with the check done, the level comes back.
- Instructors earn double a session's hours. Hours never carry between windows.
- Everyone accredited before the portal started is in the 2026/27 accreditation year, so their first window is 2027/28 and 2028/29.

Setup: see `SETUP.md`.
