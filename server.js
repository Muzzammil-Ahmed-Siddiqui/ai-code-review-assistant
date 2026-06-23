const { config, validateProductionConfig } = require("./src/config");
const logger = require("./src/logger");
const { createApp } = require("./src/app");
const { startReviewWorker, shouldStartWorkerInProcess } = require("./src/services/queueService");
const { startPrivacyCleanupScheduler } = require("./src/services/privacyService");

for (const warning of validateProductionConfig()) {
  logger.warn(warning);
}

const app = createApp();

let server = null;

if (config.queue.processRole === "all" || config.queue.processRole === "web") {
  server = app.listen(config.port, () => {
    logger.info(`AI Code Review Assistant running on port ${config.port}`, {
      env: config.env,
      processRole: config.queue.processRole
    });
  });
}

const reviewWorker = shouldStartWorkerInProcess() ? startReviewWorker() : null;
const privacyCleanup = startPrivacyCleanupScheduler();

function shutdown() {
  logger.info("Shutting down");
  reviewWorker?.stop();
  privacyCleanup?.stop();

  if (server) {
    server.close(() => process.exit(0));
  } else {
    process.exit(0);
  }
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
