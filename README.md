# Umpire Education portal

Training and accreditation for Australian baseball umpires: lessons, animations, practice quizzes, exams and certificates. Phase 0: the portal skeleton.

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
| `GET /api/health` | anyone | Health check |

Setup: see `SETUP.md`.
