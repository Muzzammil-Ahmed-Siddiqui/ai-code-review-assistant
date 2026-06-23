const { prisma, hasDatabase } = require("./db");
const { config } = require("./config");
const { redact, serializeError } = require("./logger");

async function recordWebhookDelivery({ event, deliveryId, payload }) {
  if (!hasDatabase() || !deliveryId) {
    return { enabled: false, duplicate: false };
  }

  const existing = await prisma.webhookDelivery.findUnique({
    where: { deliveryId }
  });

  if (existing?.status === "PROCESSED") {
    return { enabled: true, duplicate: true, record: existing };
  }

  const data = getWebhookDeliveryData(event, payload);

  const record = existing
    ? await prisma.webhookDelivery.update({
        where: { deliveryId },
        data: {
          ...data,
          status: "RECEIVED",
          receivedAt: new Date(),
          processedAt: null,
          error: null
        }
      })
    : await prisma.webhookDelivery.create({
        data: {
          deliveryId,
          ...data
        }
      });

  return { enabled: true, duplicate: false, record };
}

async function markWebhookDeliveryIgnored(deliveryId, reason) {
  if (!hasDatabase() || !deliveryId) {
    return null;
  }

  return prisma.webhookDelivery.update({
    where: { deliveryId },
    data: {
      status: "IGNORED",
      processedAt: new Date(),
      error: reason || null
    }
  });
}

async function markWebhookDeliveryProcessed(deliveryId) {
  if (!hasDatabase() || !deliveryId) {
    return null;
  }

  return prisma.webhookDelivery.update({
    where: { deliveryId },
    data: {
      status: "PROCESSED",
      processedAt: new Date(),
      error: null
    }
  });
}

async function markWebhookDeliveryFailed(deliveryId, error) {
  if (!hasDatabase() || !deliveryId) {
    return null;
  }

  return prisma.webhookDelivery.update({
    where: { deliveryId },
    data: {
      status: "FAILED",
      processedAt: new Date(),
      error: stringifyError(error)
    }
  });
}

async function upsertInstallationAndRepo(payload) {
  if (!hasDatabase()) {
    return {};
  }

  const repository = payload.repository;
  const pullRequest = payload.pull_request;

  if (!repository || !pullRequest) {
    return {};
  }

  const account = payload.installation?.account || payload.organization || repository.owner;
  const customer = await upsertCustomer(account);
  const installation = await upsertInstallation(payload.installation, account, customer);
  const repoRecord = await upsertRepository(repository, installation);
  const pullRequestRecord = await upsertPullRequest(pullRequest, repoRecord);

  return {
    customerId: customer?.id,
    installationId: installation?.id,
    repositoryId: repoRecord?.id,
    pullRequestId: pullRequestRecord?.id
  };
}

async function syncInstallationEvent(payload) {
  if (!hasDatabase()) {
    return { enabled: false };
  }

  const installation = payload.installation;
  const account = installation?.account || payload.sender;

  if (!installation?.id || !account?.login) {
    return { enabled: true, installation: null, repositories: [] };
  }

  const customer = await upsertCustomer(account);
  const installationRecord = await upsertInstallation(installation, account, customer, {
    status: installationStatusForAction(payload.action)
  });
  const repositories = payload.repositories || [];
  const repositoryRecords = [];

  for (const repository of repositories) {
    const repoRecord = await upsertRepository(repository, installationRecord);

    if (repoRecord) {
      repositoryRecords.push(repoRecord);
    }
  }

  if (payload.action === "deleted") {
    await prisma.repository.updateMany({
      where: { installationId: installationRecord.id },
      data: { installationId: null }
    });
  }

  return {
    enabled: true,
    customer,
    installation: installationRecord,
    repositories: repositoryRecords
  };
}

async function syncInstallationRepositoriesEvent(payload) {
  if (!hasDatabase()) {
    return { enabled: false };
  }

  const installation = payload.installation;
  const account = installation?.account || payload.sender;

  if (!installation?.id || !account?.login) {
    return { enabled: true, installation: null, added: [], removed: [] };
  }

  const customer = await upsertCustomer(account);
  const installationRecord = await upsertInstallation(installation, account, customer, {
    status: "ACTIVE"
  });
  const added = [];
  const removed = [];

  for (const repository of payload.repositories_added || []) {
    const repoRecord = await upsertRepository(repository, installationRecord);

    if (repoRecord) {
      added.push(repoRecord);
    }
  }

  for (const repository of payload.repositories_removed || []) {
    const githubRepoId = toIdString(repository.id);

    if (!githubRepoId) {
      continue;
    }

    const repoRecord = await prisma.repository.updateMany({
      where: {
        githubRepoId,
        installationId: installationRecord.id
      },
      data: {
        installationId: null
      }
    });

    removed.push({
      githubRepoId,
      fullName: repository.full_name,
      count: repoRecord.count
    });
  }

  return {
    enabled: true,
    customer,
    installation: installationRecord,
    added,
    removed
  };
}

async function createReviewJob(payload, deliveryId, provider, refs = {}, options = {}) {
  if (!hasDatabase()) {
    return null;
  }

  const repositoryName = payload.repository?.full_name || "unknown";
  const pullNumber = payload.pull_request?.number || 0;
  const stableDeliveryId = deliveryId || `${repositoryName}:${pullNumber}:${Date.now()}`;
  const status = options.status || "QUEUED";
  const queuedPayload = options.payload === undefined ? null : options.payload;

  return prisma.reviewJob.upsert({
    where: { deliveryId: stableDeliveryId },
    update: {
      status,
      provider: normalizeProvider(provider),
      payload: queuedPayload,
      repositoryName,
      pullNumber,
      error: null,
      attempts: options.resetAttempts ? 0 : undefined,
      maxAttempts: options.maxAttempts || config.queue.maxAttempts,
      runAfter: options.runAfter || new Date(),
      lockedAt: null,
      lockedBy: null,
      startedAt: status === "RUNNING" ? new Date() : null,
      finishedAt: null,
      installationId: refs.installationId || null,
      pullRequestId: refs.pullRequestId || null
    },
    create: {
      deliveryId: stableDeliveryId,
      status,
      provider: normalizeProvider(provider),
      payload: queuedPayload,
      repositoryName,
      pullNumber,
      maxAttempts: options.maxAttempts || config.queue.maxAttempts,
      runAfter: options.runAfter || new Date(),
      startedAt: status === "RUNNING" ? new Date() : null,
      installationId: refs.installationId || null,
      pullRequestId: refs.pullRequestId || null
    }
  });
}

async function updateReviewJobStatus(reviewJobId, status, options = {}) {
  if (!hasDatabase() || !reviewJobId) {
    return null;
  }

  const finishedStatuses = new Set(["COMPLETED", "FAILED", "SKIPPED"]);

  return prisma.reviewJob.update({
    where: { id: reviewJobId },
    data: {
      status,
      error: options.error ? stringifyError(options.error) : null,
      githubReviewId: options.githubReviewId ? String(options.githubReviewId) : undefined,
      payload: finishedStatuses.has(status) && !config.privacy.retainJobPayloadAfterCompletion ? null : undefined,
      lockedAt: finishedStatuses.has(status) ? null : undefined,
      lockedBy: finishedStatuses.has(status) ? null : undefined,
      finishedAt: finishedStatuses.has(status) ? new Date() : undefined
    }
  });
}

async function createReviewRecord({ reviewJobId, provider, review, inlineCount, githubReviewId, attachedFindings = [] }) {
  if (!hasDatabase() || !reviewJobId) {
    return null;
  }

  const findings = review.findings || [];
  const attachedKeys = new Set(attachedFindings.map((finding) => findingKey(finding)));
  const shouldStoreFindings = config.privacy.storeReviewFindings;

  return prisma.review.create({
    data: {
      reviewJobId,
      provider: normalizeProvider(provider),
      summary: review.summary || "AI code review completed.",
      findingsCount: findings.length,
      inlineCount,
      githubReviewId: githubReviewId ? String(githubReviewId) : null,
      findings: shouldStoreFindings
        ? {
            create: findings.map((finding) => ({
              path: finding.path,
              line: Number(finding.line),
              severity: normalizeSeverity(finding.severity),
              title: finding.title,
              body: finding.body,
              attached: attachedKeys.has(findingKey(finding))
            }))
          }
        : undefined
    }
  });
}

async function upsertCustomer(account) {
  const githubAccountId = toIdString(account?.id);

  if (!githubAccountId || !account?.login) {
    return null;
  }

  return prisma.customer.upsert({
    where: { githubAccountId },
    update: {
      login: account.login,
      accountType: account.type || null
    },
    create: {
      githubAccountId,
      login: account.login,
      accountType: account.type || null
    }
  });
}

async function upsertInstallation(installation, account, customer, options = {}) {
  const githubInstallationId = toIdString(installation?.id);

  if (!githubInstallationId) {
    return null;
  }

  const accountLogin = account?.login || "unknown";
  const status = options.status || "ACTIVE";

  return prisma.gitHubInstallation.upsert({
    where: { githubInstallationId },
    update: {
      accountLogin,
      accountType: account?.type || null,
      status,
      customerId: customer?.id || null
    },
    create: {
      githubInstallationId,
      accountLogin,
      accountType: account?.type || null,
      status,
      customerId: customer?.id || null
    }
  });
}

async function upsertRepository(repository, installation) {
  const githubRepoId = toIdString(repository.id);

  if (!githubRepoId) {
    return null;
  }

  const data = {
    fullName: repository.full_name,
    ownerLogin: repository.owner?.login || repository.full_name.split("/")[0],
    name: repository.name,
    private: Boolean(repository.private),
    defaultBranch: repository.default_branch || null
  };

  if (installation?.id) {
    data.installationId = installation.id;
  }

  return prisma.repository.upsert({
    where: { githubRepoId },
    update: data,
    create: {
      githubRepoId,
      ...data
    }
  });
}

async function upsertPullRequest(pullRequest, repository) {
  const githubPrId = toIdString(pullRequest.id);

  if (!githubPrId || !repository?.id) {
    return null;
  }

  return prisma.pullRequest.upsert({
    where: { githubPrId },
    update: {
      number: pullRequest.number,
      title: pullRequest.title || "",
      state: pullRequest.state || "unknown",
      headSha: pullRequest.head?.sha || "",
      baseSha: pullRequest.base?.sha || null,
      authorLogin: pullRequest.user?.login || null,
      repositoryId: repository.id
    },
    create: {
      githubPrId,
      number: pullRequest.number,
      title: pullRequest.title || "",
      state: pullRequest.state || "unknown",
      headSha: pullRequest.head?.sha || "",
      baseSha: pullRequest.base?.sha || null,
      authorLogin: pullRequest.user?.login || null,
      repositoryId: repository.id
    }
  });
}

function getWebhookDeliveryData(event, payload) {
  return {
    event: event || "unknown",
    action: payload?.action || null,
    repository: payload?.repository?.full_name || null,
    pullNumber: payload?.pull_request?.number || null
  };
}

function normalizeProvider(provider) {
  const value = String(provider || "").toUpperCase();
  return value === "GEMINI" ? "GEMINI" : "OPENAI";
}

function normalizeSeverity(severity) {
  const value = String(severity || "").toUpperCase();

  if (value === "BLOCKING" || value === "MAJOR" || value === "MINOR") {
    return value;
  }

  return "MINOR";
}

function installationStatusForAction(action) {
  if (action === "deleted") {
    return "DELETED";
  }

  if (action === "suspend") {
    return "SUSPENDED";
  }

  return "ACTIVE";
}

function findingKey(finding) {
  return `${finding.path}:${finding.line}:${finding.title}`;
}

function toIdString(value) {
  return value === null || value === undefined ? null : String(value);
}

function stringifyError(error) {
  if (!error) {
    return null;
  }

  if (typeof error === "string") {
    return redact(error).slice(0, 5000);
  }

  return JSON.stringify(serializeError(error)).slice(0, 5000);
}

module.exports = {
  recordWebhookDelivery,
  markWebhookDeliveryIgnored,
  markWebhookDeliveryProcessed,
  markWebhookDeliveryFailed,
  upsertInstallationAndRepo,
  syncInstallationEvent,
  syncInstallationRepositoriesEvent,
  createReviewJob,
  updateReviewJobStatus,
  createReviewRecord
};
