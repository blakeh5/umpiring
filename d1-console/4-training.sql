ALTER TABLE people ADD COLUMN window_start INTEGER;
ALTER TABLE modules ADD COLUMN pd_hours REAL NOT NULL DEFAULT 0;
CREATE TABLE accreditations (
  id             INTEGER PRIMARY KEY,
  person_id      INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  level          TEXT NOT NULL CHECK (level IN ('Community','Association','State','National')),
  accredited_on  TEXT,
  note           TEXT,
  created_by     INTEGER REFERENCES people(id),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX accreditations_person ON accreditations(person_id);
INSERT INTO accreditations (person_id, level, accredited_on)
  SELECT id, level, accredited_on FROM people WHERE level <> 'None';
CREATE TABLE training_sessions (
  id            INTEGER PRIMARY KEY,
  title         TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('theory','practical','online')),
  level         TEXT NOT NULL DEFAULT 'All',
  session_date  TEXT NOT NULL,
  start_time    TEXT,
  hours         REAL NOT NULL CHECK (hours > 0 AND hours <= 12),
  venue         TEXT,
  link          TEXT,
  notes         TEXT,
  capacity      INTEGER,
  status        TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','cancelled')),
  created_by    INTEGER REFERENCES people(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX training_sessions_date ON training_sessions(session_date);
CREATE TABLE session_instructors (
  session_id  INTEGER NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE,
  person_id   INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  PRIMARY KEY (session_id, person_id)
);
CREATE TABLE rsvps (
  session_id  INTEGER NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE,
  person_id   INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  response    TEXT NOT NULL CHECK (response IN ('going','not_going')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (session_id, person_id)
);
CREATE TABLE attendance (
  session_id    INTEGER NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE,
  person_id     INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  confirmed_by  INTEGER REFERENCES people(id),
  confirmed_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (session_id, person_id)
);
CREATE TABLE pd_entries (
  id           INTEGER PRIMARY KEY,
  person_id    INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  entry_date   TEXT NOT NULL,
  hours        REAL NOT NULL CHECK (hours > 0 AND hours <= 40),
  kind         TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('other','module')),
  ref          TEXT,
  description  TEXT NOT NULL,
  created_by   INTEGER REFERENCES people(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX pd_entries_person ON pd_entries(person_id, entry_date);
CREATE TABLE rules_updates (
  training_year  INTEGER PRIMARY KEY,
  title          TEXT NOT NULL,
  summary        TEXT,
  published_at   TEXT
);
CREATE TABLE rules_checks (
  person_id      INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  training_year  INTEGER NOT NULL,
  passed_on      TEXT NOT NULL,
  source         TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('exam','manual')),
  recorded_by    INTEGER REFERENCES people(id),
  PRIMARY KEY (person_id, training_year)
);
