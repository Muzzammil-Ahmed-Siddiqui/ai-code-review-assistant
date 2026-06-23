const { prisma, hasDatabase } = require("../db");
const { config } = require("../config");

class UsageLimitError extends Error {
  constructor(message, details) {
    super(message);
    this.name = "UsageLimitError";
    this.details = details;
  }
}

async function assertWithinUsageLimits(payload, refs = {}) {
  if (!hasDatabase()) {
    return;
  }

  const monthStart = getMonthStart();
  const installationLimit = config.usage.monthlyInstallationReviewLimit;
  const repositoryLimit = config.usage.monthlyRepositoryReviewLimit;

  if (installationLimit > 0 && refs.installationId) {
    const count = await prisma.reviewJob.count({
      where: {
        installationId: refs.installationId,
        createdAt: { gte: monthStart }
      }
    });

    if (count >= installationLimit) {
      throw new UsageLimitError("Monthly installation review limit reached", {
        scope: "installation",
        limit: installationLimit,
        count
      });
    }
  }

  if (repositoryLimit > 0 && payload.repository?.full_name) {
    const count = await prisma.reviewJob.count({
      where: {
        repositoryName: payload.repository.full_name,
        createdAt: { gte: monthStart }
      }
    });

    if (count >= repositoryLimit) {
      throw new UsageLimitError("Monthly repository review limit reached", {
        scope: "repository",
        repository: payload.repository.full_name,
        limit: repositoryLimit,
        count
      });
    }
  }
}

function getMonthStart() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

module.exports = {
  UsageLimitError,
  assertWithinUsageLimits
};
