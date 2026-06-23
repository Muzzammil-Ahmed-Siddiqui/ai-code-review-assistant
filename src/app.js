const express = require("express");
const { config, getGitHubAppInstallUrl, hasGitHubAppConfig } = require("./config");
const { hasDatabase } = require("./db");
const {
  renderLandingPage,
  renderDashboardPage,
  renderInstallNotConfiguredPage,
  renderSetupCompletePage
} = require("./pages");
const { handleGitHubWebhook } = require("./controllers/webhookController");
const { createRateLimit } = require("./middleware/rateLimit");
const { requireDashboardAuth } = require("./middleware/auth");
const { getDashboardSummary } = require("./services/dashboardService");
const { linkInstallationToUser } = require("./services/tenantService");

const oauthProviders = new Set(["github", "google"]);

function getRequestOrigin(req) {
  const forwardedProto = req.get("x-forwarded-proto");
  const forwardedHost = req.get("x-forwarded-host");
  const proto = forwardedProto ? forwardedProto.split(",")[0].trim() : req.protocol;
  const host = forwardedHost ? forwardedHost.split(",")[0].trim() : req.get("host");

  return `${proto}://${host}`;
}

function redirectToDashboardAuthError(req, res, message) {
  const params = new URLSearchParams({
    error_description: message
  });

  return res.redirect(302, `${getRequestOrigin(req)}/dashboard#${params.toString()}`);
}

function createApp() {
  const app = express();

  app.set("trust proxy", 1);
  app.use(
    express.json({
      limit: config.review.webhookBodyLimit,
      verify: (req, res, buf) => {
        req.rawBody = Buffer.from(buf);
      }
    })
  );

  app.use(express.static(config.paths.publicDir, { index: false }));

  app.get("/favicon.ico", (req, res) => {
    res.status(204).end();
  });

  app.get("/", (req, res) => {
    res.type("html").send(renderLandingPage());
  });

  app.get("/health", (req, res) => {
    res.json({
      name: "AI Code Review Assistant",
      status: "running",
      env: config.env,
      aiProvider: config.ai.provider,
      database: hasDatabase() ? "configured" : "not_configured",
      queue: hasDatabase() && config.queue.enabled ? "durable" : "inline_or_unavailable",
      webhook: "/github-webhook"
    });
  });

  app.get(
    "/api/setup-status",
    createRateLimit({ ...config.rateLimits.install, name: "setup-status" }),
    (req, res) => {
      const installUrl = getGitHubAppInstallUrl();
      const aiConfigured =
        config.ai.provider === "gemini" ? Boolean(config.ai.geminiApiKey) : Boolean(config.ai.openaiApiKey);
      const authConfigured =
        config.auth.provider === "shared_token"
          ? Boolean(config.auth.dashboardToken)
          : config.auth.provider === "supabase"
            ? Boolean(config.auth.supabaseUrl && config.auth.supabaseAnonKey)
            : false;
      const productionAuthReady =
        config.auth.provider === "supabase" && Boolean(config.auth.supabaseUrl && config.auth.supabaseAnonKey);

      res.json({
        customerSetup: "install_github_app_select_repositories_open_pull_request",
        installReady: Boolean(installUrl),
        installPath: installUrl ? "/install" : null,
        githubAppCredentialsReady: hasGitHubAppConfig(),
        webhookSecretReady: Boolean(config.github.webhookSecret),
        aiProvider: config.ai.provider,
        aiReady: aiConfigured,
        dashboardAuthReady: authConfigured,
        dashboardAuthProvider: config.auth.provider || "",
        database: hasDatabase() ? "configured" : "not_configured",
        queue: hasDatabase() && config.queue.enabled ? "durable" : "inline_fallback",
        productionReady:
          Boolean(installUrl) &&
          hasGitHubAppConfig() &&
          Boolean(config.github.webhookSecret) &&
          aiConfigured &&
          hasDatabase() &&
          productionAuthReady
      });
    }
  );

  app.get(
    "/api/public-config",
    createRateLimit({ ...config.rateLimits.install, name: "public-config" }),
    (req, res) => {
      res.json({
        authProvider: config.auth.provider || "",
        supabaseUrl: config.auth.provider === "supabase" ? config.auth.supabaseUrl : "",
        supabaseAnonKey: config.auth.provider === "supabase" ? config.auth.supabaseAnonKey : "",
        installPath: getGitHubAppInstallUrl() ? "/install" : null
      });
    }
  );

  app.get(
    "/install",
    createRateLimit({ ...config.rateLimits.install, name: "install" }),
    (req, res) => {
      const installUrl = getGitHubAppInstallUrl();

      if (!installUrl) {
        return res.status(200).type("html").send(renderInstallNotConfiguredPage());
      }

      return res.redirect(302, installUrl);
    }
  );

  app.get(
    "/auth/oauth/:provider",
    createRateLimit({ ...config.rateLimits.dashboard, name: "oauth-start" }),
    async (req, res, next) => {
      try {
        const provider = String(req.params.provider || "").toLowerCase();

        if (!oauthProviders.has(provider)) {
          return redirectToDashboardAuthError(req, res, "Unsupported login provider.");
        }

        if (config.auth.provider !== "supabase" || !config.auth.supabaseUrl || !config.auth.supabaseAnonKey) {
          return redirectToDashboardAuthError(req, res, "Supabase Auth is not configured yet.");
        }

        const redirectTo = `${getRequestOrigin(req)}/dashboard`;
        const authorizeUrl = new URL(`${config.auth.supabaseUrl.replace(/\/$/, "")}/auth/v1/authorize`);
        authorizeUrl.searchParams.set("provider", provider);
        authorizeUrl.searchParams.set("redirect_to", redirectTo);

        const response = await fetch(authorizeUrl, {
          headers: {
            apikey: config.auth.supabaseAnonKey
          },
          redirect: "manual"
        });
        const location = response.headers.get("location");

        if (location) {
          return res.redirect(302, location);
        }

        let message = `${provider[0].toUpperCase()}${provider.slice(1)} login is not ready yet.`;

        try {
          const payload = await response.json();
          const providerName = provider === "github" ? "GitHub" : "Google";

          if (String(payload.msg || payload.error || "").toLowerCase().includes("provider is not enabled")) {
            message = `${providerName} login is not enabled in Supabase yet. Enable it in Authentication -> Providers.`;
          } else {
            message = payload.msg || payload.error_description || payload.error || message;
          }
        } catch (error) {
          // Keep the friendly fallback message.
        }

        return redirectToDashboardAuthError(req, res, message);
      } catch (error) {
        return next(error);
      }
    }
  );

  app.get(
    ["/setup", "/github/setup"],
    createRateLimit({ ...config.rateLimits.install, name: "github-setup" }),
    (req, res) => {
      res.type("html").send(
        renderSetupCompletePage({
          installationId: req.query.installation_id,
          setupAction: req.query.setup_action
        })
      );
    }
  );

  app.get(
    "/dashboard",
    createRateLimit({ ...config.rateLimits.dashboard, name: "dashboard-page" }),
    (req, res) => {
      res.type("html").send(renderDashboardPage());
    }
  );

  app.get(
    "/api/dashboard",
    createRateLimit({ ...config.rateLimits.dashboard, name: "dashboard" }),
    requireDashboardAuth,
    async (req, res, next) => {
      try {
        const summary = await getDashboardSummary(req.user);

        return res.json({
          message: "Dashboard summary",
          user: req.user,
          summary
        });
      } catch (error) {
        return next(error);
      }
    }
  );

  app.post(
    "/api/installations/link",
    createRateLimit({ ...config.rateLimits.install, name: "link-installation" }),
    requireDashboardAuth,
    async (req, res, next) => {
      try {
        const result = await linkInstallationToUser({
          authUser: req.user,
          githubInstallationId: req.body?.installationId
        });

        if (!result.linked) {
          return res.status(409).json(result);
        }

        return res.json(result);
      } catch (error) {
        return next(error);
      }
    }
  );

  app.post(
    "/github-webhook",
    createRateLimit({ ...config.rateLimits.webhook, name: "github-webhook" }),
    handleGitHubWebhook
  );

  app.use((error, req, res, next) => {
    if (res.headersSent) {
      return next(error);
    }

    return res.status(500).json({
      error: "Internal server error"
    });
  });

  return app;
}

module.exports = {
  createApp
};
