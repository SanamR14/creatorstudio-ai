# Phase 9 experimental integrated development package

This is a development baseline, not a production-ready implementation of every Phase 9 requirement. Existing Phase 9.1 files are retained. No new dependencies. No paid calls were made in building this package.

## Install
Back up and commit your current working project. Extract ZIP into project root, preserving existing .env files. Run npm ci, docker compose up -d, then:

```
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U studio -d studio < db/migrations/story_pipeline.sql
npm run build -w api
npm run build -w web
npm run dev
```

Use /stories, sign in as owner, create a 10-second story, save. The production lab is below the editor. Mock mode uses FFmpeg and private R2, not AI. Set FFMPEG_PATH to working binary if necessary. Generate mock script, wait, apply, save, generate character, image, voice, video, music, export in that order. Jobs are polled; do not edit story while generating. Saving increments revision and invalidates asset selection. Mock images are plain colored frames and audio is silence. Mock export tests assembly only.

## Live providers
Keep ENABLE_STORY_AI=false until provider API contracts, prices and commercial terms are verified. Configure the new keys from apps/api/.env.example without replacing existing env. OpenRouter uses chat completions JSON mode; ElevenLabs and Azure REST speech are selectable per scene. fal image, reference, lip and music adapters assume configurable endpoints accepting the fields in story-pipeline.ts; those contracts are not verified. Wan image-to-video uses the existing endpoint. Set conservative cost ceilings per call (video/lip per second). Cumulative budget is reserved transactionally and never automatically released, even on failure. It is an estimate, not a provider-enforced hard cap; set provider-side limits too. It covers this pipeline only, not Phase 5/8. Owner only for generation; existing manual story editing remains available. Do not expose live generation to customers.

## Recovery and limitations
Queued jobs survive restart. Running jobs are not automatically resubmitted (avoids duplicate charges); inspect provider billing and logs before manually marking interrupted jobs unknown. No provider request-ID reconciliation, automatic retry or cancellation. No automatic paid batch orchestration. Single scene speech track, not separate character voices; lip sync adapter is experimental, no multi-speaker support. Scene subtitles are approximate, separate SRT only. Music mixing uses fixed volume. No sound effects, VTT, burned captions, transitions, drag timeline, autosave, or exact audio alignment. Economy mode uses still images. Export 480p-class, FFmpeg local temporary files, R2 signed links. Asset cleanup and resource limits need production work. Reference consistency is not guaranteed. Live costs are not reconciled to provider invoices. Existing credit ledger is not extended because this is owner-only. Do not deploy as complete Phase 9.12.

## Checklist
- Both builds pass; migration succeeds; existing image/video and auth regression tests pass.
- Non-owner pipeline GET/POST rejected; cross-account access rejected.
- Mock script applies and saves; character/image/voice/video/music jobs complete; MP4 and SRT open.
- Restart while queued; verify queued job resumes; running job requires manual review.
- Verify cumulative cap rejects excess requests and simultaneous requests; live flag blocks paid calls.
- Verify each live provider contract and price separately before enabling; use one 5-second scene.
- Render: apply additive Neon migration before deploying; configure environment; verify FFmpeg, R2, worker uptime and memory/disk limits. Vercel: existing apps/web root and API_ORIGIN. Keep live flag false until all checks pass.
