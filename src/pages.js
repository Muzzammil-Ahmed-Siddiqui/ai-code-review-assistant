const fs = require("fs");
const path = require("path");
const { config } = require("./config");

function renderLandingPage() {
  return fs.readFileSync(path.join(config.paths.publicDir, "index.html"), "utf8");
}

function renderDashboardPage() {
  return fs.readFileSync(path.join(config.paths.publicDir, "dashboard.html"), "utf8");
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderSetupCompletePage({ installationId, setupAction } = {}) {
  const safeInstallationId = escapeHtml(installationId);
  const isUpdate = setupAction === "update";
  const heading = isUpdate ? "Repository access updated." : "GitHub is connected.";
  const detail = safeInstallationId
    ? `Installation <code>#${safeInstallationId}</code> is ready to receive pull request events.`
    : "Your selected repositories are ready to send pull request events.";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>GitHub Connected | Code Review Assistant</title>
    <link rel="stylesheet" href="/styles.css?v=5">
  </head>
  <body class="install-status-page">
    <main class="install-status">
      <a class="brand" href="/" aria-label="Code Review Assistant home">
        <span class="brand-mark" aria-hidden="true">CR</span>
        <span>Code Review Assistant</span>
      </a>
      <section class="install-status-panel setup-complete-panel">
        <p class="eyebrow">Connected</p>
        <h1>${heading}</h1>
        <p>
          ${detail} From here, developers do not configure anything else. The next pull request opened or updated in a
          selected repository will be reviewed automatically.
        </p>
        <p
          class="setup-link-status"
          data-install-link-status
          data-installation-id="${safeInstallationId}"
        >
          Linking this installation to your signed-in dashboard account...
        </p>
        <div class="install-status-actions">
          <a class="button secondary" href="/dashboard">Open dashboard</a>
          <a class="button primary" href="https://github.com/pulls">Open pull requests</a>
        </div>
      </section>
      <section class="install-status-steps">
        <div>
          <span class="step-number">01</span>
          <h3>Repositories selected</h3>
          <p>GitHub controls which repositories the app can see. Teams can change access later from GitHub settings.</p>
        </div>
        <div>
          <span class="step-number">02</span>
          <h3>Open a pull request</h3>
          <p>The app starts only when a pull request is opened, updated, reopened, or marked ready for review.</p>
        </div>
        <div>
          <span class="step-number">03</span>
          <h3>Review appears in GitHub</h3>
          <p>Findings show up as normal review comments, so developers keep working in the place they already use.</p>
        </div>
      </section>
    </main>
    <script src="/setup.js?v=1" defer></script>
  </body>
</html>`;
}

function renderInstallNotConfiguredPage() {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Install Code Review Assistant</title>
    <link rel="stylesheet" href="/styles.css?v=4">
  </head>
  <body class="install-status-page">
    <main class="install-status">
      <a class="brand" href="/" aria-label="Code Review Assistant home">
        <span class="brand-mark" aria-hidden="true">CR</span>
        <span>Code Review Assistant</span>
      </a>
      <section class="install-status-panel">
        <p class="eyebrow">Owner setup required</p>
        <h1>The customer install flow is not connected yet.</h1>
        <p>
          This page should only appear while the SaaS owner is configuring the product. Customers should never create
          GitHub Apps, copy tokens, paste webhook secrets, or touch <code>.env</code>. Create the product GitHub App once,
          set its slug or install URL in the server environment, and this button becomes a one-click install flow.
        </p>
        <div class="install-status-actions">
          <a class="button primary" href="https://github.com/settings/apps/new">Create GitHub App</a>
          <a class="button secondary" href="#next-steps">Show exact values</a>
        </div>
      </section>
      <section class="install-status-steps" id="next-steps">
        <div>
          <span class="step-number">01</span>
          <h3>Product app slug</h3>
          <p>After creating the app, copy the slug from its settings URL. This is owner-only setup.</p>
          <code>GITHUB_APP_SLUG=your-app-slug</code>
        </div>
        <div>
          <span class="step-number">02</span>
          <h3>Public install URL</h3>
          <p>This is where the customer-facing install button redirects.</p>
          <code>GITHUB_APP_INSTALL_URL=https://github.com/apps/your-app-slug/installations/new</code>
        </div>
        <div>
          <span class="step-number">03</span>
          <h3>Setup return URL</h3>
          <p>Set the GitHub App setup URL to send customers back after installation.</p>
          <code>https://your-domain.com/setup</code>
        </div>
      </section>
    </main>
  </body>
</html>`;
}

module.exports = {
  renderLandingPage,
  renderDashboardPage,
  renderInstallNotConfiguredPage,
  renderSetupCompletePage
};
