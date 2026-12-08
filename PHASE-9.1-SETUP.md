# Phase 9.1 — Story foundation

Full source snapshot based on the uploaded Phase 8 project. Existing environment files, dependencies and generated outputs are intentionally excluded. No new npm dependencies or paid provider calls.

1. Back up your existing project and commit your changes. Extract this ZIP over the existing project root (not into a nested folder). Keep your existing apps/api/.env and apps/web/.env.local.
2. Run `npm ci` from the root, then `docker compose up -d`.
3. Apply the additive migration: `docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U studio -d studio < db/migrations/story_foundation.sql`.
4. Run `npm run build -w api` and `npm run build -w web`, then `npm run dev`.
5. Sign in and open `/stories`. Create a story, save settings, paste a script, add characters and scenes, reorder and duplicate scenes, save and reload. Duplicate the project from the story list. Verify it appears in My Projects. Delete a test copy. Check another user cannot retrieve or modify its ID through `/api/stories`.

Phase 9.1 stores draft data only. Audio and export tabs are explicitly informational. Save is manual, not autosave. Existing generic story projects created through My Projects are not automatically converted; create new story drafts through /stories. Story draft configuration, characters and scenes use JSONB in a one-to-one extension of projects, with optimistic revision checking for story editor saves. Future media jobs/assets will use separate relational tables. Existing generic project edits do not increment the story revision; avoid concurrent edits through both interfaces. No AI script generation, reference image generation, audio, lip sync or rendering yet.

Validation: TypeScript syntax transpilation only; full dependency-based builds, database execution and browser tests must be performed locally. Do not deploy until these pass. If the original archive contained live credentials, rotate them as appropriate; they are not included in this output.
