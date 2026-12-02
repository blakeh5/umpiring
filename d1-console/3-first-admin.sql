INSERT INTO people (registration_id, first_name, last_name, email, state, level)
VALUES ('CHANGE-REGO', 'CHANGE-FIRST', 'CHANGE-LAST', 'change@example.com', 'SA', 'State')
ON CONFLICT(registration_id) DO UPDATE SET email = excluded.email;
INSERT OR IGNORE INTO person_roles (person_id, role)
SELECT id, 'umpire' FROM people WHERE registration_id = 'CHANGE-REGO';
INSERT OR IGNORE INTO person_roles (person_id, role)
SELECT id, 'admin' FROM people WHERE registration_id = 'CHANGE-REGO';
