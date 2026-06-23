const crypto = require("crypto");
const axios = require("axios");
const { config, hasGitHubAppConfig, getGitHubAppPrivateKey } = require("../config");

const installationTokenCache = new Map();

function isValidGitHubSignature(req) {
  const webhookSecret = config.github.webhookSecret;

  if (!webhookSecret) {
    return !config.isProduction;
  }

  const signature = req.get("x-hub-signature-256");
  if (!signature || !req.rawBody) {
    return false;
  }

  const expected = `sha256=${crypto.createHmac("sha256", webhookSecret).update(req.rawBody).digest("hex")}`;
  const expectedBuffer = Buffer.from(expected);
  const signatureBuffer = Buffer.from(signature);

  return expectedBuffer.length === signatureBuffer.length && crypto.timingSafeEqual(expectedBuffer, signatureBuffer);
}

async function getGitHubTokenForPayload(payload) {
  const installationId = payload.installation?.id;

  if (installationId && hasGitHubAppConfig()) {
    return getInstallationAccessToken(installationId);
  }

  if (config.github.token && config.github.allowLocalToken) {
    return config.github.token;
  }

  throw new Error("GitHub App authentication is required for this webhook payload");
}

async function getInstallationAccessToken(installationId) {
  const cacheKey = String(installationId);
  const cached = installationTokenCache.get(cacheKey);

  if (cached && cached.expiresAt > Date.now() + 60000) {
    return cached.token;
  }

  const appJwt = createGitHubAppJwt();
  const response = await axios.post(
    `${config.github.apiUrl}/app/installations/${installationId}/access_tokens`,
    {},
    {
      headers: getGitHubHeaders(appJwt),
      timeout: 30000
    }
  );

  const expiresAt = new Date(response.data.expires_at).getTime();
  installationTokenCache.set(cacheKey, {
    token: response.data.token,
    expiresAt
  });

  return response.data.token;
}

async function fetchPullRequestFiles(owner, repo, pullNumber, githubToken) {
  const allFiles = [];
  let page = 1;

  while (true) {
    const response = await githubRequest(
      "GET",
      `/repos/${owner}/${repo}/pulls/${pullNumber}/files`,
      null,
      {
        per_page: 100,
        page
      },
      githubToken
    );

    allFiles.push(...response.data);

    if (response.data.length < 100) {
      return allFiles;
    }

    page += 1;
  }
}

async function createPullRequestReview(owner, repo, pullNumber, review, githubToken) {
  const body = {
    commit_id: review.commit_id,
    body: review.body,
    event: review.event
  };

  if (review.comments?.length) {
    body.comments = review.comments;
  }

  const response = await githubRequest("POST", `/repos/${owner}/${repo}/pulls/${pullNumber}/reviews`, body, null, githubToken);
  return response.data;
}

async function githubRequest(method, requestPath, data, params, githubToken) {
  return axios.request({
    method,
    url: `${config.github.apiUrl}${requestPath}`,
    data,
    params,
    headers: getGitHubHeaders(githubToken),
    timeout: 30000
  });
}

function createGitHubAppJwt() {
  const now = Math.floor(Date.now() / 1000) - 60;
  const encodedHeader = toBase64UrlJson({ alg: "RS256", typ: "JWT" });
  const encodedPayload = toBase64UrlJson({
    iat: now,
    exp: now + 540,
    iss: config.github.appId
  });
  const body = `${encodedHeader}.${encodedPayload}`;
  const signer = crypto.createSign("RSA-SHA256");

  signer.update(body);
  signer.end();

  return `${body}.${signer.sign(getGitHubAppPrivateKey()).toString("base64url")}`;
}

function toBase64UrlJson(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function getGitHubHeaders(token) {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": config.github.apiVersion,
    "User-Agent": "ai-code-review-assistant"
  };
}

module.exports = {
  isValidGitHubSignature,
  getGitHubTokenForPayload,
  fetchPullRequestFiles,
  createPullRequestReview
};
