-- Umpire Education portal: core schema (Cloudflare D1 / SQLite)
-- Phase 0. Later phases add to this with new numbered migrations; never edit a migration once applied.

PRAGMA foreign_keys = ON;

-- People on the roster. Only people imported here can sign in.
CREATE TABLE people (
  id               INTEGER PRIMARY KEY,
  registration_id  TEXT NOT NULL UNIQUE,
  first_name       TEXT NOT NULL,
  last_name        TEXT NOT NULL,
  email            TEXT COLLATE NOCASE,
  mobile           TEXT,
  club             TEXT,
  state            TEXT NOT NULL DEFAULT 'SA',
  level            TEXT NOT NULL DEFAULT 'None'
                   CHECK (level IN ('None','Community','Association','State','National')),
  accredited_on    TEXT,            -- ISO date
  expires_on       TEXT,            -- ISO date
  under_18         INTEGER NOT NULL DEFAULT 0 CHECK (under_18 IN (0,1)),
  wwcc_expires     TEXT,            -- ISO date; the check number itself is never stored
  active           INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX people_email ON people(email) WHERE email IS NOT NULL;

CREATE TABLE person_roles (
  person_id  INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('umpire','mentor','assessor','instructor','admin')),
  PRIMARY KEY (person_id, role)
);

-- One-time sign-in codes. Only a hash is stored.
CREATE TABLE login_codes (
  id          INTEGER PRIMARY KEY,
  person_id   INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  code_hash   TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  used_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX login_codes_person ON login_codes(person_id, created_at);

-- Sessions. The cookie holds a random token; only its hash is stored.
CREATE TABLE sessions (
  token_hash    TEXT PRIMARY KEY,
  person_id     INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at    TEXT NOT NULL,
  last_seen_at  TEXT
);
CREATE INDEX sessions_person ON sessions(person_id);

-- Module map (mirrors the Module Map sheet).
CREATE TABLE modules (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  level        TEXT NOT NULL CHECK (level IN ('Community','Association','State','National')),
  stream       TEXT NOT NULL CHECK (stream IN ('Both','Base','Plate')),
  strands      TEXT NOT NULL,
  main_format  TEXT NOT NULL,
  game_focus   TEXT,
  endorsement  TEXT,                -- NULL for core; e.g. 'SA' for a state endorsement
  phase        INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'Not started',
  sort_order   INTEGER NOT NULL
);

CREATE TABLE module_progress (
  person_id     INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  module_id     TEXT NOT NULL REFERENCES modules(id),
  status        TEXT NOT NULL CHECK (status IN ('started','completed')),
  self_rating   INTEGER CHECK (self_rating BETWEEN 1 AND 4),
  completed_at  TEXT,
  PRIMARY KEY (person_id, module_id)
);

-- Question bank. A question's content lives in versions; an exam records the version sat.
CREATE TABLE questions (
  id               TEXT PRIMARY KEY,           -- e.g. Q-0001
  module_id        TEXT REFERENCES modules(id),
  level            TEXT NOT NULL,
  difficulty       INTEGER NOT NULL CHECK (difficulty BETWEEN 1 AND 4),
  type             TEXT NOT NULL,
  stream           TEXT NOT NULL,
  strand           TEXT NOT NULL,
  scope            TEXT NOT NULL DEFAULT 'core', -- 'core' or an endorsement code such as 'SA'
  rules            TEXT,
  status           TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','In review','Approved','Live','Retired')),
  current_version  INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE question_versions (
  question_id   TEXT NOT NULL REFERENCES questions(id),
  version       INTEGER NOT NULL,
  stem          TEXT NOT NULL,
  options_json  TEXT NOT NULL,     -- ["...","...","..."]
  answer_json   TEXT NOT NULL,     -- [1] (zero-based indexes); never sent to a browser during an exam
  explanation   TEXT NOT NULL,
  edition       TEXT NOT NULL,     -- rule book edition checked against
  reviewed_by   TEXT,
  approved_at   TEXT,
  PRIMARY KEY (question_id, version)
);

CREATE TABLE exams (
  id               TEXT PRIMARY KEY,           -- e.g. community-check
  title            TEXT NOT NULL,
  level            TEXT NOT NULL,
  scope            TEXT NOT NULL DEFAULT 'core',
  question_count   INTEGER NOT NULL,
  pass_mark        REAL NOT NULL DEFAULT 0.8,
  time_limit_min   INTEGER,                     -- NULL: untimed
  supervised       INTEGER NOT NULL DEFAULT 0,
  resit_wait_days  INTEGER NOT NULL DEFAULT 0,
  open_book        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE attempts (
  id             TEXT PRIMARY KEY,             -- random
  person_id      INTEGER NOT NULL REFERENCES people(id),
  exam_id        TEXT NOT NULL REFERENCES exams(id),
  started_at     TEXT NOT NULL,
  expires_at     TEXT,
  submitted_at   TEXT,
  score          REAL,
  passed         INTEGER,
  supervised_by  INTEGER REFERENCES people(id)
);
CREATE INDEX attempts_person ON attempts(person_id, exam_id);

CREATE TABLE attempt_items (
  attempt_id         TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  position           INTEGER NOT NULL,
  question_id        TEXT NOT NULL,
  version            INTEGER NOT NULL,
  option_order_json  TEXT NOT NULL,            -- shuffle shown to this candidate
  answer_given_json  TEXT,
  correct            INTEGER,
  answered_at        TEXT,
  PRIMARY KEY (attempt_id, position)
);

-- Certificates. The id is the public verification code printed on the certificate.
CREATE TABLE certificates (
  id            TEXT PRIMARY KEY,
  person_id     INTEGER NOT NULL REFERENCES people(id),
  kind          TEXT NOT NULL CHECK (kind IN ('exam','accreditation','endorsement')),
  level         TEXT NOT NULL,
  title         TEXT NOT NULL,
  issued_at     TEXT NOT NULL,
  expires_on    TEXT,
  details_json  TEXT,
  revoked_at    TEXT
);

CREATE TABLE endorsements (
  person_id    INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  code         TEXT NOT NULL,       -- e.g. SA, VIC, LITTLE-LEAGUE
  level        TEXT NOT NULL,
  valid_until  TEXT NOT NULL,
  PRIMARY KEY (person_id, code)
);

-- Practical assessments (completed on the assessor's phone from Phase 1).
CREATE TABLE assessments (
  id            INTEGER PRIMARY KEY,
  person_id     INTEGER NOT NULL REFERENCES people(id),
  assessor_id   INTEGER NOT NULL REFERENCES people(id),
  level         TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('solo','plate','base','session')),
  game_date     TEXT NOT NULL,
  game_details  TEXT,
  ratings_json  TEXT NOT NULL,
  result        TEXT NOT NULL CHECK (result IN ('competent','not yet')),
  feedback      TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Every admin action is recorded.
CREATE TABLE audit_log (
  id           INTEGER PRIMARY KEY,
  actor_id     INTEGER REFERENCES people(id),
  action       TEXT NOT NULL,
  target       TEXT,
  detail_json  TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
