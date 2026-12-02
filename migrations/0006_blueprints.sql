-- Exam blueprints: questions get a topic, a usage (practice, exam or both) and an optional group
-- (questions on the same point share a group, and a paper never gets two from one group).
-- Each exam gets topic pools with a number of draws, and a difficulty mix.

ALTER TABLE questions ADD COLUMN topic TEXT;
ALTER TABLE questions ADD COLUMN usage TEXT NOT NULL DEFAULT 'both' CHECK (usage IN ('practice','exam','both'));
ALTER TABLE questions ADD COLUMN point_group TEXT;
ALTER TABLE exams ADD COLUMN mix_json TEXT;

CREATE TABLE exam_pools (
  exam_id      TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  position     INTEGER NOT NULL,
  name         TEXT NOT NULL,
  topics_json  TEXT NOT NULL,
  draws        INTEGER NOT NULL CHECK (draws > 0),
  PRIMARY KEY (exam_id, position)
);

UPDATE exams SET mix_json = '{"1":100}' WHERE id = 'community-check';
UPDATE exams SET mix_json = '{"1":15,"2":75,"3":10}' WHERE id IN ('association-base','association-plate');
UPDATE exams SET mix_json = '{"2":20,"3":65,"4":15}' WHERE id = 'state-exam';

INSERT INTO exam_pools (exam_id, position, name, topics_json, draws) VALUES
  ('community-check', 1, 'Safety and game management', '["Safety and game management"]', 2),
  ('community-check', 2, 'Signals and voice', '["Signals and voice"]', 2),
  ('community-check', 3, 'Strike zone and pitches', '["Strike zone and pitches"]', 3),
  ('community-check', 4, 'Fair or foul', '["Fair or foul"]', 2),
  ('community-check', 5, 'Safe or out, catches and tags', '["Safe or out, catches and tags"]', 4),
  ('community-check', 6, 'Positioning', '["Positioning"]', 1),
  ('community-check', 7, 'Plate meeting and SA conditions', '["Plate meeting and SA conditions"]', 1);
