BEGIN;
ALTER TABLE story_pipeline_jobs ADD COLUMN IF NOT EXISTS worker_token text;
CREATE INDEX IF NOT EXISTS story_pipeline_recovery_idx ON story_pipeline_jobs(status,updated_at) WHERE status IN ('queued','running');
COMMIT;
