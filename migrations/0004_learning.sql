-- Phase 1b: module completion details, exam and certificate support.

ALTER TABLE module_progress ADD COLUMN started_at TEXT;
ALTER TABLE module_progress ADD COLUMN reflection TEXT;
ALTER TABLE certificates ADD COLUMN attempt_id TEXT;
CREATE INDEX attempt_items_question ON attempt_items(question_id);
CREATE INDEX certificates_person ON certificates(person_id);
UPDATE exams SET scope = 'core+state', title = 'Community online check' WHERE id = 'community-check';
ALTER TABLE attempts ADD COLUMN preview INTEGER NOT NULL DEFAULT 0;
