BEGIN;
CREATE TABLE IF NOT EXISTS storybooks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner uuid NOT NULL REFERENCES users(id),
 source_id uuid NOT NULL REFERENCES master_stories(id), source_revision integer NOT NULL,
 source jsonb NOT NULL, audience text NOT NULL CHECK(audience IN ('1-4','5-9','10-13')),
 total integer NOT NULL CHECK(total BETWEEN 4 AND 24), status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','completed','failed','cancelled')),
 plan jsonb, units jsonb NOT NULL DEFAULT '[]', error text, cancel_requested boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS storybooks_owner_idx ON storybooks(owner,created_at DESC);
ALTER TABLE storybooks ALTER COLUMN source_id DROP NOT NULL;
COMMIT;
