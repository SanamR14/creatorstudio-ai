BEGIN;
CREATE TABLE IF NOT EXISTS story_pipeline_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), story_id uuid NOT NULL REFERENCES story_projects(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users(id), revision integer NOT NULL, kind text NOT NULL, target text NOT NULL,
 payload jsonb NOT NULL, status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','completed','failed','unknown')),
 mock boolean NOT NULL, cost numeric(12,6) NOT NULL CHECK(cost>=0), result jsonb, error text, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS story_testing_budget (id integer PRIMARY KEY CHECK(id=1), committed numeric(12,6) NOT NULL DEFAULT 0 CHECK(committed>=0));
INSERT INTO story_testing_budget(id) VALUES(1) ON CONFLICT DO NOTHING;
CREATE INDEX IF NOT EXISTS story_pipeline_lookup ON story_pipeline_jobs(story_id,revision,kind,target,created_at DESC);
COMMIT;
