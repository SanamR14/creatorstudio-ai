
BEGIN;

-- Extend generation jobs for external providers.

ALTER TABLE generation_jobs
ADD COLUMN IF NOT EXISTS provider_request_id TEXT;

ALTER TABLE generation_jobs
ADD COLUMN IF NOT EXISTS model TEXT;

ALTER TABLE generation_jobs
ADD COLUMN IF NOT EXISTS request_payload JSONB;

ALTER TABLE generation_jobs
ADD COLUMN IF NOT EXISTS submission_state
VARCHAR(30) NOT NULL DEFAULT 'not_submitted'
CHECK (
  submission_state IN (
    'not_submitted',
    'submitting',
    'submitted',
    'unknown'
  )
);

ALTER TABLE generation_jobs
ADD COLUMN IF NOT EXISTS updated_at
TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE generation_jobs
ADD COLUMN IF NOT EXISTS lease_expires_at
TIMESTAMPTZ;

ALTER TABLE generation_jobs
ADD COLUMN IF NOT EXISTS provider_cost_estimated
BOOLEAN NOT NULL DEFAULT TRUE;


-- Store generated images.

CREATE TABLE IF NOT EXISTS generated_images (

  id UUID PRIMARY KEY,

  user_id UUID NOT NULL
    REFERENCES users(id)
    ON DELETE RESTRICT,

  job_id UUID NOT NULL UNIQUE
    REFERENCES generation_jobs(id)
    ON DELETE RESTRICT,

  project_id UUID
    REFERENCES projects(id)
    ON DELETE SET NULL,

  prompt TEXT NOT NULL,

  style VARCHAR(50) NOT NULL,

  aspect_ratio VARCHAR(10) NOT NULL,

  model VARCHAR(150) NOT NULL,

  storage_key TEXT NOT NULL UNIQUE,

  width INTEGER NOT NULL
    CHECK (width > 0),

  height INTEGER NOT NULL
    CHECK (height > 0),

  content_type VARCHAR(100) NOT NULL
    DEFAULT 'image/jpeg',

  file_size_bytes BIGINT
    CHECK (file_size_bytes >= 0),

  created_at TIMESTAMPTZ
    NOT NULL DEFAULT NOW()

);


-- Indexes for image history and recovery.

CREATE INDEX IF NOT EXISTS
idx_generated_images_user
ON generated_images(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS
idx_generated_images_project
ON generated_images(project_id);

CREATE INDEX IF NOT EXISTS
idx_generation_jobs_recovery
ON generation_jobs(status, lease_expires_at);

CREATE UNIQUE INDEX IF NOT EXISTS
idx_generation_jobs_provider_request
ON generation_jobs(provider, provider_request_id)
WHERE provider_request_id IS NOT NULL;

COMMIT;
