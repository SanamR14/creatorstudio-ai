# CreatorStudio Phase 8 — video module

This is a source upgrade based on the supplied Phase 5.8 repository. No real environment files, dependencies, build output or Git history are included. Keep your original repository and environment files. Phase 6 and 7 remain on hold.

## 8.1 Model and pricing
Wan 2.5 preview text-to-video and image-to-video endpoints are the initial model registry entries. Verify current schemas and rates before enabling: https://fal.ai/models/fal-ai/wan-25-preview/text-to-video/api and https://fal.ai/models/fal-ai/wan-25-preview/image-to-video/api . Assumed rates $0.05/$0.10/$0.15 per second at 480p/720p/1080p, respectively; charge 400 credits per estimated dollar. Native audio is default, custom audio uses audio_url, silent uses FFmpeg stream copy. Image mode inherits reference aspect ratio. Only Wan is implemented; other models require adapters. Provider cost is estimated, not actual billing.

## 8.2–8.5 Local setup
1. Back up your existing repository and create a branch `git checkout -b phase-8-video-generator`. Extract this ZIP over the project root (not a nested directory). Preserve your actual .env files. Review `git diff`.
2. Run `npm ci` from the root. Start your existing local PostgreSQL with `docker compose up -d`.
3. Apply `docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U studio -d studio < db/migrations/video_generation.sql` after existing migrations. Adjust credentials if your local setup differs.
4. Install FFmpeg on Mac (`brew install ffmpeg`) and check `ffmpeg -version`. On Render ensure a supported FFmpeg executable is available before allowing silent generation; no binary is bundled. Set FFMPEG_PATH to the executable if necessary.
5. Add to existing apps/api/.env:
```
ENABLE_VIDEO_GENERATION=false
VIDEO_MAX_DAILY_GENERATIONS=2
VIDEO_OWNER_MAX_DAILY_GENERATIONS=5
VIDEO_DAILY_BUDGET_USD=2.00
FFMPEG_PATH=ffmpeg
```
Keep existing image settings, fal and R2 credentials. The video budget is a UTC daily estimate, NOT a lifetime $2 cap. Combined global cap is image budget + video budget; each tool also has its own cap. Keep provider billing controls in place. Only owners and explicitly allowlisted users can submit. To allow a verified test user, run `INSERT INTO video_testers(user_id) SELECT id FROM users WHERE email='YOUR_TEST_EMAIL' AND verified ON CONFLICT DO NOTHING;`. Revoke by deleting their allowlist row. No paid-subscription entitlement exists yet.
6. Run `npm run build -w api` and `npm run build -w web`, then `npm run dev`. Check existing image generator and project routes. Open `/tools/video` and `/videos`. If the API or frontend build fails, stop and resolve it before enabling generation.

## 8.6–8.7 Controlled smoke test
Enable video locally and restart API. Generate one 5s 480p owner clip (estimated $0.25). Verify job completed, playback, download, gallery, video project assignment. Check custom audio and image input only after verifying provider schema; test silent mode only after verifying FFmpeg. Keep total estimated development spend below $2 manually; disable generation after testing. Verify a regular allowlisted user has sufficient credits and correct debit/refund. Test duplicate keys, cross-user asset/video access, restart recovery, upload limits and image regression before public access. No paid requests were made by the code author.

## 8.8 Production deployment
Apply video_generation.sql in Neon before deploying API. Set the new variables on Render with ENABLE_VIDEO_GENERATION=false. Deploy reviewed main branch to Render and Vercel, keeping existing settings. Confirm health, login, image generation and new pages. Use an always-running worker host; verify FFmpeg and available memory (video buffering up to 100 MB plus copies). Verify reverse proxy accepts binary uploads; Vercel request limits may require a future direct signed-upload flow for larger files. Enable video only for controlled owner/tester use after successful smoke tests. Disable immediately if costs or job errors are unexpected. Do not expose to public users yet.

## Operational review
```
SELECT id,status,submission_state,provider_request_id,recovery_attempts,estimated_cost_usd,provider_cost_usd FROM generation_jobs WHERE tool='video' ORDER BY created_at DESC LIMIT 30;
SELECT * FROM ai_daily_usage ORDER BY usage_date DESC LIMIT 7;
```
Unknown jobs hold credits and estimated budget until manually reconciled against provider billing. Do not blindly resubmit or refund. Retry limit is 10 errors; queued jobs older than an hour require review. Existing provider SDK retry behavior is not verified. Gallery deletion is soft; storage remains. Uploads are limited to 10 MB and nominally 30 per user (count check is not concurrency-safe); no automated cleanup. Asset signatures are basic checks, not full decoding or malware scanning. Preview URLs expire after 15 minutes; refresh gallery to renew. Gallery loads latest 50 videos. Pending request retry is in-memory only. Model pricing is in code, not database tables. Native audio quality and exact dialogue are not guaranteed. The frontend has a separate video gallery rather than replacing image gallery. Full TypeScript type checking, database integration, live API calls, production deployment and security testing have not been performed in this environment. Syntax transpilation was checked.
