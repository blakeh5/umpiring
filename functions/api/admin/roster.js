// POST text/csv → validates the whole file; imports only if every row is valid.
// ?dryRun=1 checks without saving.

import { handle, json, requireRole, HttpError } from '../../../src/lib/http.js';
import { validateRoster, importRoster } from '../../../src/lib/roster.js';

const MAX_BYTES = 2 * 1024 * 1024;

export const onRequestPost = handle(async (ctx) => {
  const admin = requireRole(ctx, 'admin');
  const { request, env } = ctx;
  const type = request.headers.get('content-type') || '';
  if (!type.startsWith('text/csv') && !type.startsWith('text/plain')) throw new HttpError(415, 'Upload a CSV file.');
  const text = await request.text();
  if (text.length > MAX_BYTES) throw new HttpError(413, 'That file is larger than 2 MB.');

  const { people, errors, ignoredColumns } = validateRoster(text);
  if (errors.length) return json({ ok: false, errors: errors.slice(0, 50), errorCount: errors.length, ignoredColumns }, 422);
  if (new URL(request.url).searchParams.get('dryRun') === '1') {
    return json({ ok: true, dryRun: true, rows: people.length, ignoredColumns });
  }

  const result = await importRoster(env.DB, people);
  if (result.errors.length) return json({ ok: false, errors: result.errors, errorCount: result.errors.length }, 422);
  await env.DB.prepare('INSERT INTO audit_log (actor_id, action, detail_json) VALUES (?, ?, ?)')
    .bind(admin.id, 'roster-import', JSON.stringify({ added: result.added, updated: result.updated }))
    .run();
  return json({ ok: true, ...result, ignoredColumns });
});
