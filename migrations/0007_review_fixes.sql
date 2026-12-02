-- Review fixes: questions can be limited to lower levels, and anyone can report a problem with a lesson or question.

ALTER TABLE questions ADD COLUMN max_level TEXT CHECK (max_level IS NULL OR max_level IN ('Community','Association','State','National'));

CREATE TABLE problem_reports (
  id           INTEGER PRIMARY KEY,
  person_id    INTEGER REFERENCES people(id) ON DELETE SET NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('lesson','question')),
  ref          TEXT NOT NULL,
  version      INTEGER,
  page         TEXT,
  message      TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_at  TEXT,
  resolved_by  INTEGER REFERENCES people(id)
);
CREATE INDEX problem_reports_open ON problem_reports(resolved_at, created_at);
