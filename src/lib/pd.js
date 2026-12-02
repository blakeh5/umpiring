// Ongoing training (professional development) rules. Pure functions, no database: see pd-data.js for loading.
//
// The rules, as agreed for the SA pilot:
// - A training year runs 1 July to 30 June. Training year 2026 = 1 Jul 2026 to 30 Jun 2027 ("2026/27").
// - The training year an umpire is accredited in is their accreditation year: nothing is owed.
//   Everyone already accredited when the portal started is treated as accredited in 2026/27.
// - After it come fixed two-year windows that never overlap or roll: 8 hours for Association and above
//   (plus the rules-update check for each year of the window that had one), 2 hours for Community.
// - A window that's short on 30 June gets a grace period to 30 September. Hours earned in the grace
//   period count only toward the window that just closed, never the new one.
// - Still short on 1 October: the umpire drops to the highest level whose requirements they did meet
//   (Community if they have 2 hours, otherwise lapsed). Later hours fill the shortfall first; once the
//   hours and the check are both met, the level is restored. Meeting a later window in full also restores it.
// - Hours don't carry between windows.

export const LEVELS = ['Community', 'Association', 'State', 'National'];
export const SYSTEM_START = 2026; // the portal's first training year

export const rank = (level) => LEVELS.indexOf(level); // -1 when not accredited

export function trainingYear(date) {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  return m >= 7 ? y : y - 1;
}
export const tyLabel = (y) => `${y}/${String(y + 1).slice(2)}`;
export const windowEnd = (start) => `${start + 2}-06-30`;
export const graceEnd = (start) => `${start + 2}-09-30`;

export function requirementFor(level) {
  return rank(level) >= 1 ? { hours: 8, check: true } : { hours: 2, check: false };
}

const sum = (list) => Math.round(list.reduce((a, e) => a + Number(e.hours), 0) * 100) / 100;

// accreditations: [{ level, accredited_on }]   entries: [{ date, hours, ... }]
// checks: training years the umpire has passed a rules-update check for
// updateYears: training years that had a published rules update
export function pdStatus({ accreditations = [], windowStart = null, entries = [], checks = [], updateYears = [], today }) {
  const held = accreditations.reduce((best, a) => (rank(a.level) > rank(best) ? a.level : best), null);
  if (!held) return { held: null, effective: null, phase: 'none' };

  const req = requirementFor(held);
  const T = trainingYear(today);
  const dated = accreditations.map((a) => a.accredited_on).filter(Boolean).sort();
  const latest = dated[dated.length - 1] || null;
  const A = latest ? Math.max(trainingYear(latest), SYSTEM_START) : SYSTEM_START;
  const W0 = Number.isInteger(windowStart) ? windowStart : A + 1;
  const base = { held, requirement: req, accreditationYear: A, firstWindow: W0 };

  if (T < W0) {
    return {
      ...base, effective: held, phase: 'accreditation-year',
      window: { start: W0, ends: windowEnd(W0), hours: 0, required: req.hours, checkYears: [], checkDone: [], met: false },
      expiresOn: windowEnd(W0),
    };
  }

  const checked = new Set(checks.map(Number));
  const published = new Set(updateYears.map(Number));
  const list = entries.filter((e) => e.date && e.date <= today).map((e, i) => ({ ...e, _i: i }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a._i - b._i));
  const claimed = new Set();
  const take = (pred) => list.filter((e) => !claimed.has(e._i) && pred(e));
  const checkFor = (W) => {
    const years = req.check ? [W, W + 1].filter((y) => published.has(y)) : [];
    return { years, done: years.filter((y) => checked.has(y)), ok: years.every((y) => checked.has(y)) };
  };

  const k = Math.floor((T - W0) / 2);
  let prev = null;
  for (let i = 0; i < k; i++) {
    const W = W0 + 2 * i;
    const end = windowEnd(W);
    const inWindow = take((e) => e.date >= `${W}-07-01` && e.date <= end);
    inWindow.forEach((e) => claimed.add(e._i));
    let hours = sum(inWindow);
    const chk = checkFor(W);
    const w = { start: W, ends: end, hours, required: req.hours, checkYears: chk.years, checkDone: chk.done };
    w.metAtEnd = hours >= req.hours && chk.ok;
    if (!w.metAtEnd) {
      const grace = take((e) => e.date > end && e.date <= graceEnd(W));
      grace.forEach((e) => claimed.add(e._i));
      w.graceHours = sum(grace);
      hours = Math.round((hours + w.graceHours) * 100) / 100;
      w.hours = hours;
      w.metByGrace = hours >= req.hours && chk.ok;
      if (!w.metByGrace) {
        w.droppedOn = `${W + 2}-10-01`;
        w.droppedTo = hours >= 2 && rank(held) >= 1 ? 'Community' : 'Lapsed';
        // Later hours fill the shortfall first (within the following window only).
        let short = req.hours - hours;
        let lastFill = null;
        for (const e of take((x) => x.date > graceEnd(W) && x.date <= windowEnd(W + 2))) {
          if (short <= 0) break;
          claimed.add(e._i);
          short -= Number(e.hours);
          lastFill = e.date;
          w.filledHours = Math.round(((w.filledHours || 0) + Number(e.hours)) * 100) / 100;
        }
        if (short <= 0 && chk.ok) w.restoredOn = lastFill && lastFill > w.droppedOn ? lastFill : w.droppedOn;
      }
    }
    w.met = w.metAtEnd || w.metByGrace || Boolean(w.restoredOn);
    prev = w;
  }

  const W = W0 + 2 * k;
  const chk = checkFor(W);
  const cur = take((e) => e.date >= `${W}-07-01` && e.date <= windowEnd(W));
  const hours = sum(cur);
  const window = {
    start: W, ends: windowEnd(W), hours, required: req.hours,
    checkYears: chk.years, checkDone: chk.done, met: hours >= req.hours && chk.ok,
  };

  let phase = 'in-window';
  let effective = held;
  let expiresOn = window.ends;
  if (prev && !prev.metAtEnd && today <= graceEnd(prev.start) && !prev.metByGrace) {
    phase = 'grace';
    expiresOn = graceEnd(prev.start);
  } else if (prev && prev.droppedOn && !prev.restoredOn) {
    phase = 'dropped';
    effective = prev.droppedTo;
  }

  // How far through the window we are, for "on track" judgements.
  const startMs = Date.parse(`${W}-07-01`);
  const elapsed = Math.min(1, Math.max(0, (Date.parse(today) - startMs) / (Date.parse(window.ends) - startMs)));
  let standing;
  if (phase === 'grace') standing = 'grace';
  else if (phase === 'dropped') standing = 'dropped';
  else if (window.met) standing = 'met';
  else if (hours >= req.hours) standing = 'check-needed';
  else if (hours >= req.hours * elapsed - 0.001) standing = 'on-track';
  else standing = 'behind';

  return { ...base, effective, phase, standing, window, previous: prev, expiresOn, elapsed: Math.round(elapsed * 100) / 100 };
}
