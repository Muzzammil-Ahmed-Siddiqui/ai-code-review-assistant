const path = require("path");
const dotenv = require("dotenv");

dotenv.config();

const rootDir = path.resolve(__dirname, "..");
const env = process.env.APP_ENV || process.env.NODE_ENV || "development";
const isProduction = env === "production";

function numberEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? value : fallback;
}

function boolEnv(name, fallback) {
  if (process.env[name] === undefined) {
    return fallback;
  }

  return ["1", "true", "yes", "on"].includes(String(process.env[name]).toLowerCase());
}

const config = {
  env,
  isProduction,
  rootDir,
  port: process.env.PORT || 3000,
  paths: {
    publicDir: path.join(rootDir, "public"),
    logFile: path.join(rootDir, process.env.APP_LOG_FILE || "app.log")
  },
  github: {
    apiUrl: process.env.GITHUB_API_URL || "https://api.github.com",
    apiVersion: process.env.GITHUB_API_VERSION || "2026-03-10",
    appId: process.env.GITHUB_APP_ID || "",
    appPrivateKey: process.env.GITHUB_APP_PRIVATE_KEY || "",
    appPrivateKeyBase64: process.env.GITHUB_APP_PRIVATE_KEY_BASE64 || "",
    appInstallUrl: process.env.GITHUB_APP_INSTALL_URL || "",
    appSlug: process.env.GITHUB_APP_SLUG || "",
    token: process.env.GITHUB_TOKEN || "",
    webhookSecret: process.env.GITHUB_WEBHOOK_SECRET || "",
    allowLocalToken: boolEnv("ALLOW_GITHUB_TOKEN_IN_PRODUCTION", false) || !isProduction
  },
  ai: {
    provider: (process.env.AI_PROVIDER || "openai").toLowerCase(),
    openaiApiUrl: process.env.OPENAI_API_URL || "https://api.openai.com/v1/responses",
    openaiApiKey: process.env.OPENAI_API_KEY || "",
    openaiModel: process.env.OPENAI_MODEL || "gpt-5.5",
    openaiReasoningEffort: process.env.OPENAI_REASONING_EFFORT || "low",
    geminiApiUrl: process.env.GEMINI_API_URL || "https://generativelanguage.googleapis.com/v1beta",
    geminiApiKey: process.env.GEMINI_API_KEY || "",
    geminiModel: process.env.GEMINI_MODEL || "gemini-3.5-flash"
  },
  review: {
    maxDiffChars: numberEnv("MAX_DIFF_CHARS", 60000),
    maxReviewComments: numberEnv("MAX_REVIEW_COMMENTS", 15),
    webhookBodyLimit: process.env.WEBHOOK_BODY_LIMIT || "2mb"
  },
  queue: {
    enabled: boolEnv("REVIEW_QUEUE_ENABLED", true),
    allowInlineFallback: boolEnv("ALLOW_INLINE_QUEUE_FALLBACK", !isProduction),
    pollIntervalMs: numberEnv("QUEUE_POLL_INTERVAL_MS", 5000),
    maxAttempts: numberEnv("QUEUE_MAX_ATTEMPTS", 3),
    staleLockMinutes: numberEnv("QUEUE_STALE_LOCK_MINUTES", 15),
    workerId: process.env.WORKER_ID || `${process.pid}`,
    processRole: process.env.PROCESS_ROLE || "all"
  },
  rateLimits: {
    webhook: {
      windowMs: numberEnv("WEBHOOK_RATE_LIMIT_WINDOW_MS", 60000),
      max: numberEnv("WEBHOOK_RATE_LIMIT_MAX", 120)
    },
    install: {
      windowMs: numberEnv("INSTALL_RATE_LIMIT_WINDOW_MS", 60000),
      max: numberEnv("INSTALL_RATE_LIMIT_MAX", 60)
    },
    dashboard: {
      windowMs: numberEnv("DASHBOARD_RATE_LIMIT_WINDOW_MS", 60000),
      max: numberEnv("DASHBOARD_RATE_LIMIT_MAX", 120)
    }
  },
  auth: {
    provider: process.env.AUTH_PROVIDER || "",
    dashboardToken: process.env.DASHBOARD_AUTH_TOKEN || "",
    supabaseJwtSecret: process.env.SUPABASE_JWT_SECRET || "",
    supabaseUrl: process.env.SUPABASE_URL || "",
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || ""
  },
  usage: {
    monthlyInstallationReviewLimit: numberEnv("MONTHLY_INSTALLATION_REVIEW_LIMIT", 1000),
    monthlyRepositoryReviewLimit: numberEnv("MONTHLY_REPOSITORY_REVIEW_LIMIT", 250)
  },
  privacy: {
    reviewRetentionDays: numberEnv("REVIEW_RETENTION_DAYS", 90),
    webhookRetentionDays: numberEnv("WEBHOOK_RETENTION_DAYS", 30),
    storeReviewFindings: boolEnv("STORE_REVIEW_FINDINGS", true),
    retainJobPayloadAfterCompletion: boolEnv("RETAIN_JOB_PAYLOAD_AFTER_COMPLETION", false),
    cleanupIntervalMs: numberEnv("PRIVACY_CLEANUP_INTERVAL_MS", 3600000)
  }
};

function hasGitHubAppConfig() {
  return Boolean(config.github.appId && getGitHubAppPrivateKey());
}

function getGitHubAppPrivateKey() {
  if (config.github.appPrivateKeyBase64) {
    return Buffer.from(config.github.appPrivateKeyBase64, "base64").toString("utf8");
  }

  return config.github.appPrivateKey.replace(/\\n/g, "\n");
}

function getGitHubAppInstallUrl() {
  if (config.github.appInstallUrl) {
    return config.github.appInstallUrl;
  }

  if (config.github.appSlug) {
    return `https://github.com/apps/${encodeURIComponent(config.github.appSlug)}/installations/new`;
  }

  return "";
}

function getMissingRuntimeConfig(payload) {
  const missing = [];
  const canUseGitHubApp = payload?.installation?.id && hasGitHubAppConfig();
  const canUseLocalToken = config.github.token && config.github.allowLocalToken;

  if (!canUseGitHubApp && !canUseLocalToken) {
    missing.push("GitHub App credentials");
  }

  if (config.ai.provider === "gemini" && !config.ai.geminiApiKey) {
    missing.push("GEMINI_API_KEY");
  }

  if (config.ai.provider !== "gemini" && !config.ai.openaiApiKey) {
    missing.push("OPENAI_API_KEY");
  }

  return missing;
}

function validateProductionConfig() {
  const warnings = [];

  if (!config.isProduction) {
    return warnings;
  }

  if (config.github.token && !config.github.allowLocalToken) {
    warnings.push("GITHUB_TOKEN is ignored in production; GitHub App installation auth is required.");
  }

  if (!hasGitHubAppConfig()) {
    warnings.push("Production is missing GITHUB_APP_ID and GitHub App private key.");
  }

  if (!config.github.webhookSecret) {
    warnings.push("Production is missing GITHUB_WEBHOOK_SECRET.");
  }

  if (!process.env.DATABASE_URL) {
    warnings.push("Production is missing DATABASE_URL; durable queue, usage limits, and audit records require it.");
  }

  return warnings;
}

module.exports = {
  config,
  hasGitHubAppConfig,
  getGitHubAppPrivateKey,
  getGitHubAppInstallUrl,
  getMissingRuntimeConfig,
  validateProductionConfig
};
