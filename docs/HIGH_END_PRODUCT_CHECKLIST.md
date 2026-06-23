# High-End Product Checklist

This project is a strong prototype. To become a polished, production-grade SaaS, it needs the following pieces.

## Product

- Clear positioning: who it is for, what risks it catches, and what it intentionally does not review.
- Pricing and packaging: free tier, team tier, usage-based limits, trial limits, and overage behavior.
- Onboarding emails: install success, first review posted, failed webhook, trial ending, billing failed.
- In-app customer settings: repo enable/disable, review strictness, ignored files, language/framework preferences.
- Team management: invite members, roles, owner transfer, remove member.

## Auth And Tenancy

- Supabase Auth fully configured with email/password and OAuth providers if needed.
- Tenant membership management UI.
- Route-level authorization tests for every dashboard API.
- GitHub installation linking with a signed `state` parameter, not just post-install linking.
- Admin-only internal support mode with audit logs.

## GitHub App Flow

- GitHub App setup URL set to `/setup`.
- Install flow should require a signed-in user before redirecting to GitHub.
- Persist install state before redirecting so the return can be verified.
- Handle installation suspend, unsuspend, delete, repo added, and repo removed events.
- Backfill existing installs on deploy using GitHub App API.

## Review Quality

- Per-language review profiles.
- Better generated-file and large-diff filtering.
- Finding deduplication across force-pushes.
- Review confidence scoring.
- User feedback buttons on comments.
- Regression tests with fixture PR diffs.
- Eval suite measuring false positives, missed bugs, and line-target accuracy.

## Queue And Reliability

- Separate hosted web and worker processes.
- Dead-letter queue for permanently failed jobs.
- Retry dashboard and manual re-run controls.
- Idempotency for GitHub reviews and comments.
- Graceful shutdown for workers.
- Alerting when queue depth or failure rate spikes.

## Security

- No personal tokens in production.
- Short-lived GitHub App installation tokens only.
- Signed webhook verification for all GitHub events.
- Signed install `state` parameter.
- Strict tenant isolation on every query.
- CSP headers and stronger browser session strategy.
- Secret scanning in CI.
- Dependency audit in CI.
- Log redaction tests.
- Data retention jobs verified in production.

## Privacy And Compliance

- Privacy policy.
- Terms of service.
- Data retention settings visible to customers.
- Delete customer data when app is uninstalled.
- Export customer data.
- Option to not store findings or diffs.
- Subprocessor disclosure for AI providers.

## Observability

- Structured logs.
- Request IDs across webhook, queue, worker, and GitHub API calls.
- Metrics: review latency, token usage, queue depth, failure rate, webhook failure rate.
- Error tracking such as Sentry.
- Status page or incident notifications.

## Billing

- Stripe Checkout or Billing Portal.
- Subscription state stored per customer.
- Usage metering per installation and repository.
- Hard and soft limits.
- Trial conversion path.
- Billing webhooks with idempotency.

## Deployment

- Hosted production domain.
- No ngrok in production.
- HTTPS enforced.
- Production environment variable checklist.
- Database migrations run during deploy.
- Worker process deployed separately.
- Backups and restore test.
- Staging environment.

## Hiring/Portfolio Polish

- Demo video showing install, PR update, and review comment.
- Architecture diagram in README.
- Screenshots of dashboard and GitHub review output.
- Clear "what I built" and "what I would add next" sections.
- Seed/demo mode so recruiters can see dashboard data without using their GitHub account.
