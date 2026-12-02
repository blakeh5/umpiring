import { handle, json } from '../../../src/lib/http.js';
import { clearCookie, endSession } from '../../../src/lib/session.js';

export const onRequestPost = handle(async ({ env, data }) => {
  if (data.user) await endSession(env.DB, data.user.tokenHash);
  return json({ ok: true }, 200, { 'set-cookie': clearCookie() });
});
