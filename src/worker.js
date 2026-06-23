const { validateProductionConfig } = require("./config");
const logger = require("./logger");
const { startReviewWorker } = require("./services/queueService");
const { startPrivacyCleanupScheduler } = require("./services/privacyService");

for (const warning of validateProductionConfig()) {
  logger.warn(warning);
}

const reviewWorker = startReviewWorker();
const privacyCleanup = startPrivacyCleanupScheduler();

function shutdown() {
  logger.info("Worker shutting down");
  reviewWorker?.stop();
  privacyCleanup?.stop();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
