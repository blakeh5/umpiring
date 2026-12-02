import { json } from '../../src/lib/http.js';

export const onRequestGet = async ({ env }) => {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM modules').first();
  return json({ ok: true, modules: row.n });
};
