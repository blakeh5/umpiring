// Made-up sessions, attendance and hours so the local preview has something to show. Never used on the real site.
export async function seedDemo(DB) {
  const run = (sql, ...b) => DB.prepare(sql).bind(...b).run();
  await run("UPDATE people SET level = 'State' WHERE registration_id = 'SA-10200'");
  await run("INSERT INTO accreditations (person_id, level, accredited_on) SELECT id, 'State', '2023-10-01' FROM people WHERE registration_id = 'SA-10200'");
  await run("INSERT INTO person_roles (person_id, role) SELECT id, 'instructor' FROM people WHERE registration_id = 'SA-10200'");
  const sessions = [
    ['Rules night: what changed this year', 'theory', 'All', '2027-07-20', '19:00', 2, 'Northside clubrooms', null],
    ['Plate mechanics bullpen', 'practical', 'Association', '2027-08-14', '09:00', 3, 'Diamond 2, State Baseball Centre', null],
    ['Two-umpire rotations walk-through', 'practical', 'Association', '2027-09-05', '10:00', 3, 'State Baseball Centre', null],
    ['Community refresher (online)', 'online', 'Community', '2027-09-12', '19:30', 1.5, null, 'https://example.com/meet'],
    ['Game management workshop', 'theory', 'All', '2027-09-20', '19:00', 2, 'Eastern Hills clubrooms', null],
  ];
  for (const [title, kind, level, date, time, hours, venue, link] of sessions) {
    await run('INSERT INTO training_sessions (title, kind, level, session_date, start_time, hours, venue, link, capacity) VALUES (?,?,?,?,?,?,?,?,?)',
      title, kind, level, date, time, hours, venue, link, kind === 'practical' ? 20 : null);
  }
  await run("UPDATE training_sessions SET status = 'cancelled' WHERE id = 4");
  await run("INSERT INTO session_instructors (session_id, person_id) SELECT s.id, p.id FROM training_sessions s, people p WHERE p.registration_id = 'SA-10200' AND s.id IN (1, 2)");
  const ids = (await DB.prepare("SELECT id FROM people WHERE registration_id <> 'SA-10200' ORDER BY id").all()).results.map((r) => r.id);
  for (const [i, id] of ids.entries()) {
    if (i % 3 !== 2) await run('INSERT INTO attendance (session_id, person_id) VALUES (1, ?)', id);
    if (i % 4 === 0) await run("INSERT INTO rsvps (session_id, person_id, response) VALUES (2, ?, 'going')", id);
    if (i % 7 === 3 && i % 4 !== 0) await run("INSERT INTO rsvps (session_id, person_id, response) VALUES (2, ?, 'not_going')", id);
    if (i % 5 === 0) await run("INSERT INTO rsvps (session_id, person_id, response) VALUES (3, ?, 'going')", id);
    if (i % 6 === 1) await run("INSERT INTO pd_entries (person_id, entry_date, hours, description) VALUES (?, '2027-07-30', 4, 'Interstate umpire clinic')", id);
  }
  // Someone in their accreditation year, and someone who finished last window short (to show the grace view).
  await run("INSERT INTO accreditations (person_id, level, accredited_on) VALUES (?, 'Association', '2027-07-05')", ids[1]);
  await run("UPDATE people SET level = 'Association' WHERE id = ?", ids[1]);
  await run('UPDATE people SET window_start = 2025 WHERE id = ?', ids[2]);
  await run("UPDATE questions SET status = 'Approved' WHERE module_id IN ('C-01','C-02','C-03','C-04')");
  await run("UPDATE modules SET status = 'Live' WHERE id IN ('C-01','C-02','C-03','C-04')");
  await run("INSERT INTO module_progress (person_id, module_id, status, self_rating, completed_at) SELECT id, 'C-01', 'completed', 3, '2027-07-02' FROM people WHERE registration_id = 'SA-10200'");
  await run("INSERT INTO certificates (id, person_id, kind, level, title, issued_at, expires_on) SELECT 'DEMQA-CERTS', id, 'accreditation', 'Community', 'Community Umpire', '2027-07-03T01:00:00Z', '2029-06-30' FROM people WHERE registration_id = 'SA-10200'");
  // Pilot activity: sign-ins, module feedback, check attempts and a survey answer.
  const qids = (await DB.prepare("SELECT id FROM questions WHERE module_id IN ('C-01','C-03') ORDER BY id LIMIT 8").all()).results.map((r) => r.id);
  for (const [i, id] of ids.slice(0, 14).entries()) {
    if (i < 11) await run("UPDATE people SET last_sign_in_at = '2027-08-1' || ? || 'T09:00:00Z' WHERE id = ?", String(i % 9), id);
    for (const [k, m] of ['C-01', 'C-02', 'C-03', 'C-04', 'C-SA'].entries()) {
      if (k > (i % 6)) break;
      await run("INSERT OR IGNORE INTO module_progress (person_id, module_id, status, self_rating, clarity, feedback, completed_at) VALUES (?, ?, 'completed', ?, ?, ?, '2027-08-10')",
        id, m, 2 + ((i + k) % 3), m === 'C-04' ? 2 + (i % 2) : 3 + ((i + k) % 2), m === 'C-04' && i % 2 ? 'The base umpire animation could show where the plate umpire goes too.' : null);
    }
    if (i % 6 === 5 || i % 6 === 4) {
      const aid = 'demo-attempt-' + i;
      await run("INSERT INTO attempts (id, person_id, exam_id, started_at, submitted_at, score, passed) VALUES (?, ?, 'community-check', '2027-08-12T10:00:00Z', '2027-08-12T10:20:00Z', ?, ?)", aid, id, [0.73, 0.87, 0.93, 0.8][i % 4], [0, 1, 1, 1][i % 4]);
      for (const [n, q] of qids.entries()) await run("INSERT INTO attempt_items (attempt_id, position, question_id, version, option_order_json, answer_given_json, correct) VALUES (?, ?, ?, 1, '[0,1,2,3]', '0', ?)", aid, n + 1, q, (n + i) % 3 ? 1 : 0);
    }
  }
  await run("INSERT INTO app_settings (key, value) VALUES ('survey_open', '1')");
  await run("INSERT INTO survey_responses (person_id, survey, answers_json) VALUES (?, 'pilot-2027', ?)", ids[4], JSON.stringify({ overall: 4, animations: 4, check: 3, ready: 3, recommend: 5, best: 'The animations of where to stand.', change: 'More on the plate meeting.' }));
  await run("INSERT INTO rules_updates (training_year, title, published_at) VALUES (2027, '2027 rule changes', '2027-07-01')");
}
