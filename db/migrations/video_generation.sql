BEGIN;

CREATE TABLE IF NOT EXISTS video_testers (
    user_id uuid PRIMARY KEY
    REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS uploaded_assets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id),
    storage_key text UNIQUE NOT NULL,
    content_type text NOT NULL,
    size_bytes bigint NOT NULL CHECK(size_bytes > 0),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS generated_videos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id uuid UNIQUE NOT NULL
        REFERENCES generation_jobs(id),
    user_id uuid NOT NULL REFERENCES users(id),
    project_id uuid REFERENCES projects(id)
        ON DELETE SET NULL,
    storage_key text UNIQUE NOT NULL,
    size_bytes bigint NOT NULL CHECK(size_bytes > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS video_gallery_idx
ON generated_videos(user_id, created_at DESC)
WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS video_jobs_idx
ON generation_jobs(next_retry_at, lease_expires_at)
WHERE tool = 'video' AND status = 'reserved';

COMMIT;