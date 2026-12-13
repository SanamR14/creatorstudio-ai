# CreatorStudio AI — phases 1–3

Fresh starter repository; not a migration for the earlier example schema. Next.js 15, React 19, Tailwind 4, Express 5, PostgreSQL 16. No AI or payment calls yet. Prices are illustrative USD prices. Welcome credits are granted once after email verification; expiry and spending/reservation are later phases. Owner role is read from the database and displays unlimited credits; actual generation bypass is not implemented because generation is not implemented.

# Phase 2A–2C revised patch
Apply over tested Phase 1E Part 2. Run db/migrations/storybooks.sql even if previously applied. Source text limit 4000 characters. Faithful and framed modes are prompt-based, not fact verification. Supplied text is preserved, generated adaptations require review. Direct books have nullable source_id. Legacy paid generation routes and workers are disabled; old provider code and records remain for backup, not active generation. Do not run legacy provider scripts. Remove FAL_KEY and OPENROUTER_API_KEY from local environment. Image/video local inference is not implemented.

## macOS / Windows / Linux
Install Node.js 22 LTS, Git and Docker Desktop (or Docker Engine with Compose). Open terminal in this directory. Run `node -v`, `npm -v`, `docker compose version`.

```sh
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```
Paste the generated secret into JWT_SECRET in apps/api/.env. On Windows PowerShell use Copy-Item instead of cp if necessary. Start Docker Desktop first.

```sh
docker compose up -d
npm install
npm run dev
```
Open http://localhost:3000 and http://localhost:3000/api/health. If DB is not ready, wait and restart npm run dev. PostgreSQL initializes schema on a fresh volume only. If port 5432 is occupied, change host port in compose.yaml and DATABASE_URL together. If port 5000 is occupied, change PORT and API_ORIGIN together. Never delete an existing DB volume to troubleshoot without backing it up.

Register at /register. In local development without SMTP, the API terminal prints a verification link. Open it and click Verify. Login; balance should be 100. Save, edit and delete a project. Register another account to check isolation. Verify link reuse should fail. Non-admin /api/admin should return 403.

## Owner
After verifying your own account, run from root:
```sh
npm run owner -w api -- your-email@example.com
```
Refresh dashboard; it should show unlimited and admin link. No public endpoint can assign owner. Keep database credentials private. Do not share owner account.

## Hosting (private beta)
1. Create a private GitHub repo, commit source (not .env files). Use a fresh hosted PostgreSQL database (e.g. Neon), run db/schema.sql in its SQL editor. Use provider's TLS connection URL.
2. Render: create Node web service from repository, root directory repository root, build command `npm install --include=dev && npm run build -w api`, start command `npm run start -w api`. Set NODE_ENV=production, DATABASE_URL, JWT_SECRET, APP_ORIGIN=https://YOUR-FRONTEND-DOMAIN (no trailing slash), SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM. Render supplies PORT. Use an SMTP provider with verified sender; choose a host/port supported by your hosting plan. Health endpoint /api/health. Do not set NODE_TLS_REJECT_UNAUTHORIZED=0.
3. Vercel: import repository, select apps/web as root, Next.js framework, enable access to files outside root if needed for npm workspaces. Set API_ORIGIN=https://YOUR-API.onrender.com (no trailing slash), deploy. The Next.js rewrite proxies /api to Express so browser cookies remain same-origin. Set APP_ORIGIN on Render to exact deployed frontend origin and redeploy. Use HTTPS. Test cookies and verification links in deployed environment. Preview URLs need their own configured origin or will reject writes.
4. Provision owner using trusted SQL console after verifying account: UPDATE users SET role='owner' WHERE email='your-email@example.com' AND verified=true; Replace email. Never expose SQL console to users.
5. Before public launch: add CAPTCHA, distributed rate limits, password reset, MFA for owner, session revocation, monitoring, backup/restore tests, credit expiry, generation cost controls, provider integrations, billing webhooks and legal policies. Current dashboard protection is API authorization plus client-side UI gating; no private data is embedded in static pages. Logout clears browser cookie; stolen JWTs remain valid until expiry (1h). Local verification links are logged only when SMTP absent in development. Do not deploy without real SMTP. Test provider networking and proxy cookies; hosting steps are guidance, not a verified deployment.

## Validation status
Source generated; dependency installation could not run in this environment because npm packages were not cached and network access is unavailable. No successful build or end-to-end test claimed. Run npm install and npm run build locally. Commit generated package-lock.json after successful installation. This is not production-ready and no live payment or AI API keys are required.
