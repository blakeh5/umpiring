# Putting the portal live at umpiring.kvpv.com.au

About 30 minutes, all in a web browser. Nothing needs installing, and kvpv.com.au's DNS stays at WordPress.com.

## 1. Put the code on GitHub

1. Create a new **private** repository called `umpiring` on GitHub.
2. Upload the contents of this folder to it (or attach the repo to a Claude session and Claude will push it).

## 2. Create the database

1. In the Cloudflare dashboard, go to **Storage & Databases → D1** and create a database called `umpiring`.
2. Open its **Console** tab and paste in the files from the `d1-console` folder, one at a time, pressing **Execute** after each:
   1. `d1-console/1-schema.sql`: should report the statements ran, with no errors
   2. `d1-console/2-seed.sql`
   3. `d1-console/3-first-admin.sql`, after changing the four `CHANGE` values to your registration number, name and email
3. Check it worked: run `SELECT COUNT(*) FROM modules;` and it should say **31**.

(These are the files in `migrations` with the comments taken out, because the console reads a pasted file as one long line.)

## 3. Create the Pages project

1. Go to **Workers & Pages → Create → Pages → Connect to Git** and choose the `umpiring` repository.
2. Build settings: framework preset **None**, build command left empty, build output directory **`public`**.
3. Deploy. You'll get an address like `umpiring.pages.dev`.
4. In the project's **Settings → Bindings**, add a **D1 database** binding named `DB` pointing at `umpiring`.
5. In **Settings → Variables and secrets**, add:
   - `MAIL_FROM`: `Umpire Education <umpiring@kvpv.com.au>`
   - `DEV_MODE`: `0`
   - `CODE_PEPPER` (type: secret): any long random string
   - `RESEND_API_KEY` (type: secret): from step 4
6. Redeploy so the settings take effect.

## 4. Set up sign-in emails

1. Create a free account at resend.com.
2. Add the domain `kvpv.com.au`. Resend shows a few DNS records (TXT and MX).
3. Add those records in **WordPress.com → Domains → kvpv.com.au → DNS records**. They don't affect your website or existing email.
4. Once Resend says the domain is verified, create an API key and put it in `RESEND_API_KEY`.

## 5. Point umpiring.kvpv.com.au at it

1. In the Pages project, go to **Custom domains → Set up a custom domain** and enter `umpiring.kvpv.com.au`.
2. Cloudflare asks for a CNAME record. In WordPress.com DNS, add: type **CNAME**, name **`umpiring`**, value **`umpiring.pages.dev`**.
3. It goes live once the certificate is issued, usually within minutes.

## 6. First sign-in

1. Go to umpiring.kvpv.com.au and sign in with the email from `first-admin.sql`.
2. Open **Admin**, choose the roster CSV, press **Check the file**, then **Import**.

## Database updates

Each new stage that changes the database comes with a file in `d1-console/`. Run it in the D1 console **before** merging the pull request that needs it (the old code ignores the new tables, so running it early is safe).

| File | For |
| --- | --- |
| `4-training.sql` | Phase 1a: accreditations, sessions, replies, attendance, training hours, rules updates |
| `5-learning.sql` | Phase 1b: module progress notes, exam previews, certificate links |
| `6-community-questions.sql` | Phase 1b: the first 64 Community questions (replaced by file 8; skip it on a new database) |
| `7-blueprints.sql` | Exam blueprints: topic pools, difficulty mix, practice/exam use |
| `8-community-questions.sql` | All Community questions with their topics. Safe to run again whenever questions change |

Check it worked: `SELECT COUNT(*) FROM accreditations;` should be at least 1 (your own); after file 8, `SELECT COUNT(*) FROM questions;` should be 72.

`8-community-questions.sql` is generated from `content/questions/community.json` by `node scripts/build-content.mjs`. It can be run again safely after questions are edited: it updates them in place.

## Trying it locally first

With Node 22 or newer: `node --no-warnings scripts/dev/server.mjs`, then open http://localhost:8788.
It uses made-up people from `sample-data/roster-sample.csv`. Sign in as `sam.example@example.com` (an admin); the code shows on screen.

Tests: `node --no-warnings scripts/test.mjs` and `node --no-warnings scripts/test-pd.mjs`.

To see sessions and hours with made-up data: `TODAY=2027-08-14 DEMO=1 node --no-warnings scripts/dev/server.mjs`.
