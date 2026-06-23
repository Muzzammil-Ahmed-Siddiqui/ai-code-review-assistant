const crypto = require("crypto");
const { hasDatabase } = require("../db");
const { config, getMissingRuntimeConfig } = require("../config");
const logger = require("../logger");
const {
  recordWebhookDelivery,
  markWebhookDeliveryIgnored,
  markWebhookDeliveryProcessed,
  markWebhookDeliveryFailed,
  upsertInstallationAndRepo,
  syncInstallationEvent,
  syncInstallationRepositoriesEvent
} = require("../persistence");
const { isValidGitHubSignature } = require("../services/githubService");
const { enqueueReviewJob } = require("../services/queueService");
const { processPullRequestPayload, buildQueuePayload } = require("../services/reviewEngine");
const { assertWithinUsageLimits, UsageLimitError } = require("../services/usageService");

const REVIEWABLE_ACTIONS = new Set(["opened", "reopened", "synchronize", "ready_for_review"]);

async function handleGitHubWebhook(req, res) {
  if (!isValidGitHubSignature(req)) {
    return res.status(401).json({ error: "Invalid GitHub webhook signature" });
  }

  const event = req.get("x-github-event");
  const deliveryId = req.get("x-github-delivery") || crypto.randomUUID();
  const payload = req.body || {};
  const deliveryRecord = await safelyRecordWebhookDelivery({ event, deliveryId, payload });

  if (deliveryRecord.duplicate) {
    return res.status(202).json({
      message: "Webhook delivery already processed",
      event,
      deliveryId
    });
  }

  if (event === "ping") {
    await safelyMarkWebhookDeliveryProcessed(deliveryId);
    return res.status(202).json({
      message: "GitHub App webhook ping accepted",
      deliveryId
    });
  }

  if (event === "installation") {
    const result = await safelySyncInstallationEvent(payload);
    await safelyMarkWebhookDeliveryProcessed(deliveryId);
    return res.status(202).json({
      message: "GitHub App installation state synced",
      action: payload.action,
      installationId: payload.installation?.id,
      repositories: result.repositories?.length || 0,
      deliveryId
    });
  }

  if (event === "installation_repositories") {
    const result = await safelySyncInstallationRepositoriesEvent(payload);
    await safelyMarkWebhookDeliveryProcessed(deliveryId);
    return res.status(202).json({
      message: "GitHub App repository access synced",
      action: payload.action,
      installationId: payload.installation?.id,
      added: result.added?.length || 0,
      removed: result.removed?.length || 0,
      deliveryId
    });
  }

  if (event !== "pull_request") {
    await safelyMarkWebhookDeliveryIgnored(deliveryId, "Only pull_request events are reviewed.");
    return res.status(202).json({
      message: "Event ignored",
      event,
      deliveryId
    });
  }

  const action = payload.action;
  const pullRequest = payload.pull_request;

  if (!REVIEWABLE_ACTIONS.has(action)) {
    await safelyMarkWebhookDeliveryIgnored(deliveryId, `Pull request action ignored: ${action}`);
    return res.status(202).json({
      message: "Pull request action ignored",
      action,
      deliveryId
    });
  }

  if (pullRequest?.draft) {
    await safelyMarkWebhookDeliveryIgnored(deliveryId, "Draft pull request ignored.");
    return res.status(202).json({
      message: "Draft pull request ignored",
      deliveryId
    });
  }

  const missingConfig = getMissingRuntimeConfig(payload);
  if (missingConfig.length > 0) {
    const error = new Error(`Server is missing required runtime config: ${missingConfig.join(", ")}`);
    await safelyMarkWebhookDeliveryFailed(deliveryId, error);
    return res.status(500).json({
      error: "Server is missing required runtime config",
      missingConfig
    });
  }

  const refs = await safelyUpsertInstallationAndRepo(payload);

  try {
    await assertWithinUsageLimits(payload, refs);
  } catch (error) {
    if (error instanceof UsageLimitError) {
      await safelyMarkWebhookDeliveryIgnored(deliveryId, error.message);
      return res.status(202).json({
        message: error.message,
        details: error.details,
        deliveryId
      });
    }

    throw error;
  }

  const queuePayload = buildQueuePayload(payload);

  if (hasDatabase() && config.queue.enabled) {
    const job = await enqueueReviewJob({
      payload: queuePayload,
      deliveryId,
      provider: config.ai.provider,
      refs
    });

    return res.status(202).json({
      message: "Pull request review queued",
      jobId: job?.id,
      repository: payload.repository?.full_name,
      pullNumber: pullRequest?.number,
      deliveryId
    });
  }

  if (!config.queue.allowInlineFallback) {
    const error = new Error("Durable review queue is unavailable because DATABASE_URL is not configured.");
    await safelyMarkWebhookDeliveryFailed(deliveryId, error);
    return res.status(503).json({
      error: "Durable review queue is unavailable",
      nextStep: "Configure DATABASE_URL or enable ALLOW_INLINE_QUEUE_FALLBACK for local testing only."
    });
  }

  res.status(202).json({
    message: "Pull request review accepted with local inline fallback",
    repository: payload.repository?.full_name,
    pullNumber: pullRequest?.number,
    deliveryId
  });

  processPullRequestPayload(queuePayload, deliveryId).catch((error) => {
    logger.error("Inline review failed", logger.serializeError(error));
    safelyMarkWebhookDeliveryFailed(deliveryId, error);
  });
}

async function safelyRecordWebhookDelivery(args) {
  try {
    return await recordWebhookDelivery(args);
  } catch (error) {
    logger.error("Failed to persist webhook delivery", logger.serializeError(error));
    return { enabled: false, duplicate: false };
  }
}

async function safelyMarkWebhookDeliveryIgnored(deliveryId, reason) {
  try {
    return await markWebhookDeliveryIgnored(deliveryId, reason);
  } catch (error) {
    logger.error("Failed to mark webhook delivery ignored", logger.serializeError(error));
    return null;
  }
}

async function safelyMarkWebhookDeliveryProcessed(deliveryId) {
  try {
    return await markWebhookDeliveryProcessed(deliveryId);
  } catch (error) {
    logger.error("Failed to mark webhook delivery processed", logger.serializeError(error));
    return null;
  }
}

async function safelyMarkWebhookDeliveryFailed(deliveryId, errorToStore) {
  try {
    return await markWebhookDeliveryFailed(deliveryId, errorToStore);
  } catch (error) {
    logger.error("Failed to mark webhook delivery failed", logger.serializeError(error));
    return null;
  }
}

async function safelySyncInstallationEvent(payload) {
  try {
    return await syncInstallationEvent(payload);
  } catch (error) {
    logger.error("Failed to sync GitHub App installation", logger.serializeError(error));
    return {};
  }
}

async function safelySyncInstallationRepositoriesEvent(payload) {
  try {
    return await syncInstallationRepositoriesEvent(payload);
  } catch (error) {
    logger.error("Failed to sync GitHub App repository access", logger.serializeError(error));
    return {};
  }
}

async function safelyUpsertInstallationAndRepo(payload) {
  try {
    return await upsertInstallationAndRepo(payload);
  } catch (error) {
    logger.error("Failed to persist installation/repository state", logger.serializeError(error));
    return {};
  }
}

module.exports = {
  handleGitHubWebhook
};
