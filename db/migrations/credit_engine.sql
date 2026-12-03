
BEGIN;

-- 1. Server-controlled pricing for AI tools

CREATE TABLE IF NOT EXISTS credit_prices (
    tool VARCHAR(50) PRIMARY KEY,
    display_name VARCHAR(100) NOT NULL,
    credits INTEGER NOT NULL CHECK (credits > 0),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO credit_prices
    (tool, display_name, credits)
VALUES
    ('caption', 'Caption Generator', 2),
    ('hashtags', 'Hashtag Generator', 2),
    ('post', 'Social Media Post', 5),
    ('image', 'AI Image Generator', 10),
    ('thumbnail', 'YouTube Thumbnail', 15),
    ('voiceover', 'AI Voiceover', 10),
    ('video', 'Short Video Generator', 100),
    ('story', 'Story to Video', 250)
ON CONFLICT (tool) DO NOTHING;


-- 2. Credit reservations and generation requests

CREATE TABLE IF NOT EXISTS generation_jobs (
    id UUID PRIMARY KEY,

    user_id UUID NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

    tool VARCHAR(50) NOT NULL
        REFERENCES credit_prices(tool),

    idempotency_key VARCHAR(100) NOT NULL,

    quoted_credits INTEGER NOT NULL
        CHECK (quoted_credits > 0),

    reserved_credits INTEGER NOT NULL
        CHECK (reserved_credits >= 0),

    charged_credits INTEGER NOT NULL DEFAULT 0
        CHECK (charged_credits >= 0),

    owner_bypass BOOLEAN NOT NULL DEFAULT FALSE,

    status VARCHAR(20) NOT NULL DEFAULT 'reserved'
        CHECK (
            status IN (
                'reserved',
                'completed',
                'failed'
            )
        ),

    provider VARCHAR(100),

    provider_cost_usd NUMERIC(14, 6)
        NOT NULL DEFAULT 0
        CHECK (provider_cost_usd >= 0),

    error_message TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    completed_at TIMESTAMPTZ,

    UNIQUE (user_id, idempotency_key),

    CHECK (charged_credits <= reserved_credits)
);


-- 3. Performance indexes

CREATE INDEX IF NOT EXISTS idx_generation_jobs_user
ON generation_jobs(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_generation_jobs_status
ON generation_jobs(status, created_at);

CREATE INDEX IF NOT EXISTS idx_credit_ledger_user
ON credit_ledger(user_id);


-- 4. Prevent negative wallet balances

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'wallets_nonnegative_balance'
          AND conrelid = 'wallets'::regclass
    ) THEN
        ALTER TABLE wallets
        ADD CONSTRAINT wallets_nonnegative_balance
        CHECK (balance >= 0);
    END IF;
END $$;

COMMIT;
