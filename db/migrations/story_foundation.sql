BEGIN;
CREATE TABLE IF NOT EXISTS story_projects (
 id uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
 config jsonb NOT NULL,
 script text NOT NULL DEFAULT '',
 characters jsonb NOT NULL DEFAULT '[]',
 scenes jsonb NOT NULL DEFAULT '[]',
 revision integer NOT NULL DEFAULT 0,
 updated_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
