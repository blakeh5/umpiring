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
  await run("INSERT INTO rules_updates (training_year, title, published_at) VALUES (2027, '2027 rule changes', '2027-07-01')");
}
