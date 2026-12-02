-- Pilot readiness: sign-in tracking, welcome emails, module feedback, an end-of-pilot survey, and settings.

ALTER TABLE people ADD COLUMN last_sign_in_at TEXT;
ALTER TABLE people ADD COLUMN welcomed_at TEXT;
ALTER TABLE module_progress ADD COLUMN clarity INTEGER CHECK (clarity IS NULL OR clarity BETWEEN 1 AND 4);
ALTER TABLE module_progress ADD COLUMN feedback TEXT;

CREATE TABLE app_settings (
  key    TEXT PRIMARY KEY,
  value  TEXT
);

CREATE TABLE survey_responses (
  person_id     INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  survey        TEXT NOT NULL,
  answers_json  TEXT NOT NULL,
  submitted_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (person_id, survey)
);

UPDATE people SET last_sign_in_at = (SELECT MAX(a.created_at) FROM audit_log a WHERE a.actor_id = people.id AND a.action = 'sign-in');
