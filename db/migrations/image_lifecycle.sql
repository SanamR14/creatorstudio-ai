
BEGIN;

ALTER TABLE generated_images
ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_images_active
ON generated_images(user_id, created_at DESC)
WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_image_pending_jobs
ON generation_jobs(next_retry_at, lease_expires_at)
WHERE tool = 'image'
AND status = 'reserved'
AND budget_date IS NOT NULL;

COMMIT;
