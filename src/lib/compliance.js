// Every accredited umpire's ongoing-training standing. Used by the admin hours screen and the spreadsheet export.
import { loadPd } from './pd-data.js';

export async function complianceRows(db, env) {
  const [people, pd] = await Promise.all([
    db.prepare("SELECT id, first_name, last_name, club, level FROM people WHERE active = 1 AND level <> 'None'").all(),
    loadPd(db, env),
  ]);
  const rows = people.results.map((p) => {
    const s = (pd.byPerson[p.id] || {}).status || {};
    return {
      id: p.id, name: `${p.first_name} ${p.last_name}`, club: p.club, held: s.held, effective: s.effective,
      phase: s.phase, standing: s.phase === 'accreditation-year' ? 'accreditation-year' : s.standing,
      hours: s.window ? s.window.hours : 0, required: s.window ? s.window.required : 0,
      windowStart: s.window ? s.window.start : null, expiresOn: s.expiresOn,
      checkYears: s.window ? s.window.checkYears : [], checkDone: s.window ? s.window.checkDone : [],
      previousShort: s.previous && !s.previous.met ? Math.max(0, s.previous.required - s.previous.hours) : 0,
    };
  });
  return { rows, today: pd.today };
}
