# AI Code Review Assistant

Express webhook service that reviews GitHub pull requests with Gemini or OpenAI and posts the result back as a GitHub PR review.

The backend is split into controllers, middleware, services, persistence, and a Postgres-backed review queue. Local development can still run as one process, while production can run separate web and worker processes.

## Local Setup

1. Copy `.env.example` to `.env`.
2. Set `GITHUB_TOKEN` to a token with repository Pull requests read/write permission.
3. Set `GITHUB_WEBHOOK_SECRET` to a long random value.
4. Set `AI_PROVIDER` to `gemini` or `openai`.
5. Set `GEMINI_API_KEY` when using Gemini, or `OPENAI_API_KEY` when using OpenAI.
6. For production/SaaS mode, set `DATABASE_URL` and `DIRECT_URL` from Supabase.
7. Start the server:

```bash
npm start
```

## Customer Install Flow

Customers should not create GitHub Apps, configure webhooks, paste secrets, run ngrok, or create personal access tokens.

The SaaS owner configures one GitHub App for the product. After that, customer setup is:

1. Click **Connect GitHub** on the landing page.
2. Choose the repositories GitHub should allow the app to review.
3. Open or update a pull request.
4. Read the review directly inside GitHub.

The app exposes:

- `/install` to redirect customers to the GitHub App install screen.
- `/setup` and `/github/setup` as post-install return pages.
- `/api/setup-status` for safe readiness checks used by the landing page.
- `/dashboard` for the protected admin UI.
- `/api/dashboard` for authenticated operational summaries.

## Architecture

```mermaid
flowchart LR
  GitHub["GitHub pull_request webhook"] --> Webhook["Webhook controller"]
  Webhook --> Verify["Signature verification"]
  Verify --> Usage["Usage limits"]
  Usage --> Queue["Postgres ReviewJob queue"]
  Queue --> Worker["Review worker"]
  Worker --> GitHubAPI["GitHub REST API"]
  Worker --> AI["Gemini/OpenAI review service"]
  Worker --> Diff["Diff and line validation"]
  Worker --> Review["GitHub PR review"]
  Queue --> Privacy["Retention cleanup"]
```

Important backend modules:

- `src/app.js` wires HTTP routes and middleware.
- `src/controllers/webhookController.js` validates GitHub events and enqueues review jobs.
- `src/services/queueService.js` claims durable `ReviewJob` records and retries failures.
- `src/services/reviewEngine.js` executes a review job.
- `src/services/githubService.js` owns GitHub auth, API calls, and signature checks.
- `src/services/aiReviewService.js` owns Gemini/OpenAI calls.
- `src/services/diffService.js` owns diff annotation and line validation.
- `src/services/usageService.js` enforces per-install/repo monthly limits.
- `src/services/privacyService.js` deletes old webhook/review records.
- `src/middleware/auth.js` blocks dashboard routes until auth is configured.
- `src/logger.js` redacts tokens, secrets, signatures, API keys, and private keys.

## Processes

Local development:

```bash
npm start
```

Production web process:

```bash
APP_ENV=production PROCESS_ROLE=web npm start
```

Production worker process:

```bash
APP_ENV=production PROCESS_ROLE=worker npm start
```

Or run only the worker entry:

```bash
npm run worker
```

`GITHUB_TOKEN` is only for local testing. In production, use GitHub App installation auth with `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY` or `GITHUB_APP_PRIVATE_KEY_BASE64`.

## Database: Supabase Postgres + Prisma

This app uses Prisma for product data:

- GitHub customers/installations
- Installed repositories
- Pull requests
- Webhook delivery idempotency
- Review jobs, posted reviews, and findings
- Durable review queue state
- Usage-limit counters through review job history

Create a Supabase project, then copy these connection strings into `.env`:

```env
DATABASE_URL=postgres://postgres.your_project_ref:password@aws-0-region.pooler.supabase.com:5432/postgres
DIRECT_URL=postgresql://postgres:password@db.your_project_ref.supabase.co:5432/postgres
```

Use `DATABASE_URL` for the running app and `DIRECT_URL` for Prisma migrations. If your deploy host is serverless, use Supabase's transaction pooler URL for `DATABASE_URL`; for a normal long-running Node server, the session pooler URL is the simplest starting point.

After setting the URLs, run:

```bash
npm run db:generate
npm run db:migrate
```

On production deploys, run migrations with:

```bash
npm run db:deploy
```

## Security And Limits

- Webhooks are verified with `x-hub-signature-256` and `GITHUB_WEBHOOK_SECRET`.
- Production ignores `GITHUB_TOKEN` unless `ALLOW_GITHUB_TOKEN_IN_PRODUCTION=true` is explicitly set.
- GitHub App installation tokens are short-lived and scoped by repository selection.
- `/github-webhook`, `/install`, and `/dashboard` are rate limited.
- `/api/dashboard` is blocked until `AUTH_PROVIDER` is configured.
- Logs are redacted before writing to `app.log`.
- Monthly limits are controlled with `MONTHLY_INSTALLATION_REVIEW_LIMIT` and `MONTHLY_REPOSITORY_REVIEW_LIMIT`.
- Retention is controlled with `REVIEW_RETENTION_DAYS`, `WEBHOOK_RETENTION_DAYS`, `STORE_REVIEW_FINDINGS`, and `RETAIN_JOB_PAYLOAD_AFTER_COMPLETION`.

## Dashboard Auth

Local admin mode can use a shared token:

```env
AUTH_PROVIDER=shared_token
DASHBOARD_AUTH_TOKEN=replace_with_a_long_random_token
```

Open `/dashboard`, paste the token, and the browser will call `/api/dashboard` with a bearer token.

For production SaaS, switch to Supabase Auth:

```env
AUTH_PROVIDER=supabase
SUPABASE_URL=https://your_project_ref.supabase.co
SUPABASE_ANON_KEY=your_supabase_anon_or_publishable_key
```

The dashboard signs users in with Supabase Auth, sends the access token to `/api/dashboard`, and the backend verifies the
token with Supabase Auth before returning data.

The dashboard supports:

- Email/password sign up and login.
- GitHub OAuth login through Supabase Auth.
- Google OAuth login through Supabase Auth.

To enable GitHub or Google login, open Supabase and go to **Authentication -> Providers**. Enable each provider and paste
the OAuth client ID and secret Supabase asks for. In **Authentication -> URL Configuration**, add these redirect URLs:

```text
http://localhost:3000/dashboard
https://your-production-domain/dashboard
```

Supabase will show the provider callback URL you must paste into the GitHub or Google OAuth app settings. It usually
points back to your Supabase project under `/auth/v1/callback`.

Tenant isolation is handled with:

- `AppUser`: one row per Supabase Auth user.
- `Customer`: one row per GitHub account or organization.
- `CustomerMembership`: links a Supabase user to one GitHub customer.

After GitHub redirects back to `/setup?installation_id=...`, the browser calls `/api/installations/link` with the signed-in
Supabase access token. That links the GitHub installation's customer to the current user. Dashboard queries are scoped to
the user's memberships.

## GitHub Webhook

Configure a repository webhook with:

- Payload URL: `https://your-public-url/github-webhook`
- Content type: `application/json`
- Secret: same value as `GITHUB_WEBHOOK_SECRET`
- Events: Pull requests

The service reviews `opened`, `reopened`, `synchronize`, and `ready_for_review` pull request actions. Draft pull requests and generated files such as lockfiles are skipped.

## Production Direction

For local testing, this app can use a fine-grained personal access token and a manually configured webhook.

For a plug-and-play customer experience, package it as a GitHub App:

1. Customers click the landing page install button.
2. GitHub asks them to select repositories.
3. GitHub sends pull request webhooks to the hosted app.
4. The app uses installation tokens to read PR diffs and post reviews.

Set `GITHUB_APP_INSTALL_URL` in production after creating the GitHub App. You can also set `GITHUB_APP_SLUG`, and `/install` will generate `https://github.com/apps/<slug>/installations/new`.

Required GitHub App settings:

- Webhook URL: `https://your-production-domain/github-webhook`
- Webhook secret: same value as `GITHUB_WEBHOOK_SECRET`
- Setup URL: `https://your-production-domain/setup`
- Repository permissions:
  - Contents: read
  - Pull requests: read/write
- Subscribe to events:
  - Installation
  - Installation repositories
  - Pull request

Installation events keep the SaaS database synced when a customer installs the app, removes it, suspends it, or changes
which repositories are selected. Pull request events trigger actual AI reviews.

Production environment variables:

```env
DATABASE_URL=...
DIRECT_URL=...
GITHUB_WEBHOOK_SECRET=...
GITHUB_APP_ID=...
GITHUB_APP_PRIVATE_KEY=...
GITHUB_APP_INSTALL_URL=...
# or:
GITHUB_APP_SLUG=...
AI_PROVIDER=gemini
GEMINI_API_KEY=...
AUTH_PROVIDER=supabase
SUPABASE_URL=https://your_project_ref.supabase.co
SUPABASE_ANON_KEY=...
```

If the deployment platform struggles with multiline private keys, base64-encode the `.pem` file and set `GITHUB_APP_PRIVATE_KEY_BASE64` instead.

## Behavior

For each reviewable pull request, the service:

1. Verifies the `x-hub-signature-256` webhook signature when a secret is configured.
2. Fetches changed files from the GitHub REST API.
3. Sends an annotated diff to the configured AI provider.
4. Validates returned line targets against the diff.
5. Posts a GitHub pull request review with inline comments when possible.
