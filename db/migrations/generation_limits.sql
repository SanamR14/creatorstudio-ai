
BEGIN;

-- Estimated provider cost reserved before submission.

ALTER TABLE generation_jobs
ADD COLUMN IF NOT EXISTS estimated_cost_usd
NUMERIC(14,6) NOT NULL DEFAULT 0
CHECK (estimated_cost_usd >= 0);


-- Track when a provider request was submitted.

ALTER TABLE generation_jobs
ADD COLUMN IF NOT EXISTS submitted_at
TIMESTAMPTZ;


-- Track recovery attempts.

ALTER TABLE generation_jobs
ADD COLUMN IF NOT EXISTS recovery_attempts
INTEGER NOT NULL DEFAULT 0
CHECK (recovery_attempts >= 0);


ALTER TABLE generation_jobs
ADD COLUMN IF NOT EXISTS next_retry_at
TIMESTAMPTZ;


-- Prevent outdated workers from finalising jobs
-- after another worker has acquired the lease.

ALTER TABLE generation_jobs
ADD COLUMN IF NOT EXISTS lease_token UUID;


-- Daily provider budget and spending tracking.

CREATE TABLE IF NOT EXISTS ai_daily_usage (

  usage_date DATE PRIMARY KEY,

  reserved_usd NUMERIC(14,6)
    NOT NULL DEFAULT 0
    CHECK (reserved_usd >= 0),

  spent_usd NUMERIC(14,6)
    NOT NULL DEFAULT 0
    CHECK (spent_usd >= 0),

  generation_count INTEGER
    NOT NULL DEFAULT 0
    CHECK (generation_count >= 0),

  updated_at TIMESTAMPTZ
    NOT NULL DEFAULT NOW()

);


-- Associate each reservation with its budget day.

ALTER TABLE generation_jobs
ADD COLUMN IF NOT EXISTS budget_date DATE
REFERENCES ai_daily_usage(usage_date);


-- Daily per-user generation limits.

CREATE TABLE IF NOT EXISTS ai_user_daily_usage (

  user_id UUID NOT NULL
    REFERENCES users(id)
    ON DELETE RESTRICT,

  usage_date DATE NOT NULL,

  tool VARCHAR(50) NOT NULL
    REFERENCES credit_prices(tool),

  generation_count INTEGER
    NOT NULL DEFAULT 0
    CHECK (generation_count >= 0),

  PRIMARY KEY (
    user_id,
    usage_date,
    tool
  )

);


-- Recovery and spending indexes.

CREATE INDEX IF NOT EXISTS
idx_generation_jobs_retry
ON generation_jobs(
  status,
  next_retry_at,
  lease_expires_at
)
WHERE status = 'reserved';


CREATE INDEX IF NOT EXISTS
idx_generation_jobs_budget_date
ON generation_jobs(budget_date);


COMMIT;
