// GET → the module map with the signed-in person's progress.

import { handle, json, requireUser } from '../../src/lib/http.js';

export const onRequestGet = handle(async (ctx) => {
  const user = requireUser(ctx);
  const res = await ctx.env.DB.prepare(
    `SELECT m.id, m.title, m.level, m.stream, m.strands, m.main_format, m.game_focus, m.endorsement,
            m.phase, m.status, COALESCE(mp.status, 'not started') AS my_status
       FROM modules m LEFT JOIN module_progress mp ON mp.module_id = m.id AND mp.person_id = ?
      ORDER BY m.sort_order`
  ).bind(user.id).all();
  return json({ modules: res.results });
});
