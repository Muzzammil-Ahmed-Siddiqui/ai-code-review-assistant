const { prisma, hasDatabase } = require("../db");
const { config } = require("../config");
const logger = require("../logger");
const { markWebhookDeliveryFailed } = require("../persistence");
const { processReviewJob } = require("./reviewEngine");

async function enqueueReviewJob({ payload, deliveryId, provider, refs }) {
  if (!hasDatabase()) {
    return null;
  }

  const repositoryName = payload.repository?.full_name || "unknown";
  const pullNumber = payload.pull_request?.number || 0;

  return prisma.reviewJob.upsert({
    where: { deliveryId },
    update: {
      status: "QUEUED",
      provider: normalizeProvider(provider),
      payload,
      repositoryName,
      pullNumber,
      error: null,
      attempts: 0,
      maxAttempts: config.queue.maxAttempts,
      runAfter: new Date(),
      lockedAt: null,
      lockedBy: null,
      startedAt: null,
      finishedAt: null,
      installationId: refs.installationId || null,
      pullRequestId: refs.pullRequestId || null
    },
    create: {
      deliveryId,
      status: "QUEUED",
      provider: normalizeProvider(provider),
      payload,
      repositoryName,
      pullNumber,
      maxAttempts: config.queue.maxAttempts,
      runAfter: new Date(),
      installationId: refs.installationId || null,
      pullRequestId: refs.pullRequestId || null
    }
  });
}

async function claimNextReviewJob(workerId) {
  if (!hasDatabase()) {
    return null;
  }

  const now = new Date();
  const staleBefore = new Date(now.getTime() - config.queue.staleLockMinutes * 60000);
  await prisma.reviewJob.updateMany({
    where: {
      status: "RUNNING",
      lockedAt: { lt: staleBefore }
    },
    data: {
      status: "QUEUED",
      lockedAt: null,
      lockedBy: null,
      runAfter: now,
      error: "Worker lock expired; job requeued."
    }
  });

  const job = await prisma.reviewJob.findFirst({
    where: {
      status: "QUEUED",
      runAfter: { lte: now }
    },
    orderBy: [{ runAfter: "asc" }, { createdAt: "asc" }]
  });

  if (!job) {
    return null;
  }

  const claimed = await prisma.reviewJob.updateMany({
    where: {
      id: job.id,
      status: "QUEUED"
    },
    data: {
      status: "RUNNING",
      attempts: { increment: 1 },
      lockedAt: now,
      lockedBy: workerId,
      startedAt: now,
      error: null
    }
  });

  if (claimed.count !== 1) {
    return null;
  }

  return prisma.reviewJob.findUnique({
    where: { id: job.id }
  });
}

async function completeReviewJob(job, result) {
  if (!hasDatabase() || !job?.id) {
    return null;
  }

  const status = result.status === "SKIPPED" ? "SKIPPED" : "COMPLETED";

  return prisma.reviewJob.update({
    where: { id: job.id },
    data: {
      status,
      githubReviewId: result.githubReviewId ? String(result.githubReviewId) : null,
      payload: config.privacy.retainJobPayloadAfterCompletion ? undefined : null,
      lockedAt: null,
      lockedBy: null,
      finishedAt: new Date(),
      error: null
    }
  });
}

async function failReviewJob(job, error) {
  if (!hasDatabase() || !job?.id) {
    return { final: true };
  }

  const attempts = job.attempts || 1;
  const maxAttempts = job.maxAttempts || config.queue.maxAttempts;
  const final = attempts >= maxAttempts;
  const retryDelayMs = Math.min(15 * 60 * 1000, 2 ** Math.max(0, attempts - 1) * 60 * 1000);

  await prisma.reviewJob.update({
    where: { id: job.id },
    data: final
      ? {
          status: "FAILED",
          error: JSON.stringify(logger.serializeError(error)).slice(0, 5000),
          payload: config.privacy.retainJobPayloadAfterCompletion ? undefined : null,
          lockedAt: null,
          lockedBy: null,
          finishedAt: new Date()
        }
      : {
          status: "QUEUED",
          error: JSON.stringify(logger.serializeError(error)).slice(0, 5000),
          lockedAt: null,
          lockedBy: null,
          runAfter: new Date(Date.now() + retryDelayMs)
        }
  });

  if (final) {
    await markWebhookDeliveryFailed(job.deliveryId, error);
  }

  return { final };
}

function startReviewWorker() {
  if (!config.queue.enabled) {
    logger.warn("Review queue worker disabled by REVIEW_QUEUE_ENABLED=false");
    return null;
  }

  if (!hasDatabase()) {
    logger.warn("Review queue worker disabled because DATABASE_URL is not configured");
    return null;
  }

  const workerId = config.queue.workerId;
  let running = false;

  async function tick() {
    if (running) {
      return;
    }

    running = true;

    try {
      const job = await claimNextReviewJob(workerId);

      if (job) {
        logger.info("Claimed review job", {
          jobId: job.id,
          deliveryId: job.deliveryId,
          repository: job.repositoryName,
          pullNumber: job.pullNumber,
          attempt: job.attempts
        });

        try {
          const result = await processReviewJob(job);
          await completeReviewJob(job, result);
        } catch (error) {
          const { final } = await failReviewJob(job, error);
          logger.error(final ? "Review job failed permanently" : "Review job failed; retry scheduled", logger.serializeError(error));
        }
      }
    } catch (error) {
      logger.error("Review worker tick failed", logger.serializeError(error));
    } finally {
      running = false;
    }
  }

  const interval = setInterval(tick, config.queue.pollIntervalMs);
  tick();

  logger.info("Review queue worker started", {
    workerId,
    pollIntervalMs: config.queue.pollIntervalMs
  });

  return {
    stop: () => clearInterval(interval),
    tick
  };
}

function shouldStartWorkerInProcess() {
  return config.queue.processRole === "all" || config.queue.processRole === "worker";
}

function normalizeProvider(provider) {
  const value = String(provider || "").toUpperCase();
  return value === "GEMINI" ? "GEMINI" : "OPENAI";
}

module.exports = {
  enqueueReviewJob,
  claimNextReviewJob,
  completeReviewJob,
  failReviewJob,
  startReviewWorker,
  shouldStartWorkerInProcess
};
