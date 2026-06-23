const { config } = require("../config");
const logger = require("../logger");
const {
  markWebhookDeliveryProcessed,
  createReviewRecord
} = require("../persistence");
const {
  getGitHubTokenForPayload,
  fetchPullRequestFiles,
  createPullRequestReview
} = require("./githubService");
const { requestAiReview } = require("./aiReviewService");
const {
  getReviewableFiles,
  buildDiffContext,
  buildValidLinesByPath,
  buildInlineComments,
  buildReviewBody
} = require("./diffService");

async function processReviewJob(job) {
  if (!job?.payload) {
    throw new Error(`Review job ${job?.id || "unknown"} is missing payload`);
  }

  return processPullRequestPayload(job.payload, job.deliveryId, job.id);
}

async function processPullRequestPayload(payload, deliveryId, reviewJobId = null) {
  const repository = payload.repository;
  const pullRequest = payload.pull_request;

  if (!repository || !pullRequest) {
    throw new Error("Review payload is missing repository or pull_request");
  }

  const owner = repository.owner.login;
  const repo = repository.name;
  const pullNumber = pullRequest.number;
  const githubToken = await getGitHubTokenForPayload(payload);

  logger.info(`Reviewing ${repository.full_name}#${pullNumber}`, { deliveryId });

  const files = await fetchPullRequestFiles(owner, repo, pullNumber, githubToken);
  const reviewableFiles = getReviewableFiles(files);

  logger.info("Fetched pull request files", {
    repository: repository.full_name,
    pullNumber,
    fileCount: files.length,
    reviewableFileCount: reviewableFiles.length
  });

  if (reviewableFiles.length === 0) {
    const githubReview = await createPullRequestReview(owner, repo, pullNumber, {
      commit_id: pullRequest.head.sha,
      event: "COMMENT",
      body: "AI code review skipped: no reviewable text diffs were found."
    }, githubToken);

    await markWebhookDeliveryProcessed(deliveryId);

    return {
      status: "SKIPPED",
      githubReviewId: githubReview?.id
    };
  }

  const diffContext = buildDiffContext(reviewableFiles);
  const review = await requestAiReview({
    repository: repository.full_name,
    pullNumber,
    pullTitle: pullRequest.title,
    pullBody: pullRequest.body || "",
    diffContext
  });

  const validLinesByPath = buildValidLinesByPath(reviewableFiles);
  const { inlineComments, unattachedFindings, attachedFindings } = buildInlineComments(
    review.findings || [],
    validLinesByPath
  );
  const reviewBody = buildReviewBody(review, inlineComments.length, unattachedFindings);

  logger.info("AI review generated", {
    repository: repository.full_name,
    pullNumber,
    findingCount: (review.findings || []).length,
    inlineCommentCount: inlineComments.length,
    provider: config.ai.provider
  });

  const githubReview = await createPullRequestReview(owner, repo, pullNumber, {
    commit_id: pullRequest.head.sha,
    event: "COMMENT",
    body: reviewBody,
    comments: inlineComments
  }, githubToken);

  await createReviewRecord({
    reviewJobId,
    provider: config.ai.provider,
    review,
    inlineCount: inlineComments.length,
    githubReviewId: githubReview?.id,
    attachedFindings
  });
  await markWebhookDeliveryProcessed(deliveryId);

  logger.info("Posted AI review", {
    repository: repository.full_name,
    pullNumber,
    githubReviewId: githubReview?.id
  });

  return {
    status: "COMPLETED",
    githubReviewId: githubReview?.id
  };
}

function buildQueuePayload(payload) {
  const repository = payload.repository || {};
  const pullRequest = payload.pull_request || {};

  return {
    action: payload.action,
    installation: payload.installation
      ? {
          id: payload.installation.id,
          account: payload.installation.account
            ? {
                id: payload.installation.account.id,
                login: payload.installation.account.login,
                type: payload.installation.account.type
              }
            : undefined
        }
      : undefined,
    organization: payload.organization
      ? {
          id: payload.organization.id,
          login: payload.organization.login,
          type: payload.organization.type
        }
      : undefined,
    repository: {
      id: repository.id,
      full_name: repository.full_name,
      name: repository.name,
      private: repository.private,
      default_branch: repository.default_branch,
      owner: {
        id: repository.owner?.id,
        login: repository.owner?.login,
        type: repository.owner?.type
      }
    },
    pull_request: {
      id: pullRequest.id,
      number: pullRequest.number,
      title: pullRequest.title,
      body: pullRequest.body || "",
      state: pullRequest.state,
      draft: pullRequest.draft,
      user: pullRequest.user
        ? {
            id: pullRequest.user.id,
            login: pullRequest.user.login
          }
        : undefined,
      head: {
        sha: pullRequest.head?.sha
      },
      base: {
        sha: pullRequest.base?.sha
      }
    }
  };
}

module.exports = {
  processReviewJob,
  processPullRequestPayload,
  buildQueuePayload
};
