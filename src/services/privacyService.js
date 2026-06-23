const { prisma, hasDatabase } = require("../db");
const { config } = require("../config");
const logger = require("../logger");

async function cleanupExpiredData() {
  if (!hasDatabase()) {
    return null;
  }

  const reviewCutoff = daysAgo(config.privacy.reviewRetentionDays);
  const webhookCutoff = daysAgo(config.privacy.webhookRetentionDays);

  const reviewJobs = config.privacy.reviewRetentionDays > 0
    ? await prisma.reviewJob.deleteMany({
        where: {
          createdAt: { lt: reviewCutoff },
          status: { in: ["COMPLETED", "FAILED", "SKIPPED"] }
        }
      })
    : { count: 0 };

  const webhooks = config.privacy.webhookRetentionDays > 0
    ? await prisma.webhookDelivery.deleteMany({
        where: {
          receivedAt: { lt: webhookCutoff }
        }
      })
    : { count: 0 };

  logger.info("Privacy cleanup completed", {
    reviewJobsDeleted: reviewJobs.count,
    webhookDeliveriesDeleted: webhooks.count
  });

  return {
    reviewJobsDeleted: reviewJobs.count,
    webhookDeliveriesDeleted: webhooks.count
  };
}

function startPrivacyCleanupScheduler() {
  if (!hasDatabase()) {
    return null;
  }

  const interval = setInterval(() => {
    cleanupExpiredData().catch((error) => {
      logger.error("Privacy cleanup failed", logger.serializeError(error));
    });
  }, config.privacy.cleanupIntervalMs);

  return {
    stop: () => clearInterval(interval)
  };
}

function daysAgo(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

module.exports = {
  cleanupExpiredData,
  startPrivacyCleanupScheduler
};
