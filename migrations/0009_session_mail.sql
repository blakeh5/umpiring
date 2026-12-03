-- Session emails: a record of every invitation, reminder and cancellation notice sent for a training session.

CREATE TABLE session_mail (
  id          INTEGER PRIMARY KEY,
  session_id  INTEGER NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('invite','reminder','cancel')),
  recipients  INTEGER NOT NULL,
  sent_by     INTEGER REFERENCES people(id),
  sent_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX session_mail_session ON session_mail(session_id, kind, sent_at);
