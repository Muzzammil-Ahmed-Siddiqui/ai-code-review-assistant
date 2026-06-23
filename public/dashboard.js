const sharedTokenKey = "code-review-dashboard-token";
const supabaseSessionKey = "code-review-supabase-session";

const loginView = document.querySelector("[data-login-view]");
const dashboardView = document.querySelector("[data-dashboard-view]");
const authForm = document.querySelector("[data-auth-form]");
const emailFields = document.querySelector("[data-email-fields]");
const tokenFields = document.querySelector("[data-token-fields]");
const formMessage = document.querySelector("[data-form-message]");
const passwordInput = document.querySelector("#dashboard-password");
const signOutButton = document.querySelector("[data-sign-out]");
const refreshButton = document.querySelector("[data-refresh]");
const authProvider = document.querySelector("[data-auth-provider]");
const productionState = document.querySelector("[data-production-state]");
const authModeButtons = [...document.querySelectorAll("[data-auth-mode]")];
const submitLabel = document.querySelector("[data-submit-label]");

const metricTargets = {
  installations: document.querySelector("[data-metric-installations]"),
  repositories: document.querySelector("[data-metric-repositories]"),
  pulls: document.querySelector("[data-metric-pulls]"),
  reviews: document.querySelector("[data-metric-reviews]")
};

const jobTargets = {
  queued: document.querySelector("[data-job-queued]"),
  running: document.querySelector("[data-job-running]"),
  completed: document.querySelector("[data-job-completed]"),
  failed: document.querySelector("[data-job-failed]")
};

const recentJobs = document.querySelector("[data-recent-jobs]");
const repositories = document.querySelector("[data-repositories]");
const deliveries = document.querySelector("[data-deliveries]");

let publicConfig = {
  authProvider: "",
  supabaseUrl: "",
  supabaseAnonKey: ""
};
let authMode = "login";
let pendingAuthMessage = "";

authModeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    setAuthMode(button.dataset.authMode || "login");
  });
});

authForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(authForm);

  if (publicConfig.authProvider === "supabase") {
    const email = String(formData.get("email") || "").trim();
    const password = String(formData.get("password") || "");

    if (!email || !password) {
      setMessage("Enter your Supabase Auth email and password.");
      return;
    }

    if (authMode === "signup") {
      await signUpWithSupabase(email, password);
      return;
    }

    await signInWithSupabase(email, password);
    return;
  }

  const token = String(formData.get("token") || "").trim();

  if (!token) {
    setMessage("Enter the dashboard token.");
    return;
  }

  localStorage.setItem(sharedTokenKey, token);
  await loadDashboard();
});

signOutButton?.addEventListener("click", async () => {
  await signOut();
  showLogin();
});

refreshButton?.addEventListener("click", () => {
  loadDashboard();
});

async function initDashboard() {
  await loadPublicConfig();
  captureSupabaseRedirectSession();
  await loadSetupStatus();
  configureLoginForm();
  await loadDashboard();
}

async function loadPublicConfig() {
  try {
    const response = await fetch("/api/public-config", {
      headers: { accept: "application/json" }
    });

    publicConfig = await response.json();
  } catch (error) {
    publicConfig = {
      authProvider: "",
      supabaseUrl: "",
      supabaseAnonKey: ""
    };
  }
}

function configureLoginForm() {
  const isSupabase = publicConfig.authProvider === "supabase";

  if (emailFields) {
    emailFields.hidden = !isSupabase;
  }

  if (tokenFields) {
    tokenFields.hidden = isSupabase;
  }

  if (isSupabase) {
    setAuthMode(authMode);
    return;
  }

  if (submitLabel) {
    submitLabel.textContent = "Unlock dashboard";
  }
}

async function loadSetupStatus() {
  try {
    const response = await fetch("/api/setup-status", {
      headers: {
        accept: "application/json"
      }
    });
    const status = await response.json();

    if (authProvider) {
      authProvider.textContent = status.dashboardAuthProvider
        ? `Auth: ${status.dashboardAuthProvider}`
        : "Auth: not configured";
    }

    if (productionState) {
      productionState.textContent = status.productionReady ? "Production ready" : "Production checks pending";
      productionState.classList.toggle("is-ready", Boolean(status.productionReady));
    }
  } catch (error) {
    if (authProvider) {
      authProvider.textContent = "Auth status unavailable";
    }
  }
}

async function signInWithSupabase(email, password) {
  if (!publicConfig.supabaseUrl || !publicConfig.supabaseAnonKey) {
    setMessage("Supabase Auth is not configured yet.");
    return;
  }

  setMessage("Signing in...");

  try {
    const response = await fetch(`${publicConfig.supabaseUrl.replace(/\/$/, "")}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        apikey: publicConfig.supabaseAnonKey,
        "content-type": "application/json"
      },
      body: JSON.stringify({ email, password })
    });
    const payload = await response.json();

    if (!response.ok) {
      setMessage(payload.error_description || payload.msg || payload.error || "Sign in failed.");
      return;
    }

    saveSupabaseSession(payload);
    await loadDashboard();
  } catch (error) {
    setMessage("Could not reach Supabase Auth.");
  }
}

async function signUpWithSupabase(email, password) {
  if (!publicConfig.supabaseUrl || !publicConfig.supabaseAnonKey) {
    setMessage("Supabase Auth is not configured yet.");
    return;
  }

  setMessage("Creating account...");

  try {
    const response = await fetch(`${publicConfig.supabaseUrl.replace(/\/$/, "")}/auth/v1/signup`, {
      method: "POST",
      headers: {
        apikey: publicConfig.supabaseAnonKey,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        email,
        password,
        data: {
          product: "code-review-assistant"
        }
      })
    });
    const payload = await response.json();

    if (!response.ok) {
      setMessage(payload.error_description || payload.msg || payload.error || "Sign up failed.");
      return;
    }

    if (payload.access_token) {
      saveSupabaseSession(payload);
      await loadDashboard();
      return;
    }

    setAuthMode("login");
    setMessage("Account created. Check your email to confirm, then log in.");
  } catch (error) {
    setMessage("Could not reach Supabase Auth.");
  }
}

function captureSupabaseRedirectSession() {
  if (!window.location.hash) {
    return;
  }

  const params = new URLSearchParams(window.location.hash.slice(1));
  const authError = params.get("error_description") || params.get("error");

  if (authError) {
    pendingAuthMessage = authError;
    setMessage(authError);
    window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
    return;
  }

  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  const expiresIn = Number(params.get("expires_in") || 3600);

  if (!accessToken) {
    return;
  }

  saveSupabaseSession({
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: expiresIn
  });

  window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
}

async function refreshSupabaseSession() {
  const session = getSupabaseSession();

  if (!session?.refresh_token || !publicConfig.supabaseUrl || !publicConfig.supabaseAnonKey) {
    return false;
  }

  try {
    const response = await fetch(`${publicConfig.supabaseUrl.replace(/\/$/, "")}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: {
        apikey: publicConfig.supabaseAnonKey,
        "content-type": "application/json"
      },
      body: JSON.stringify({ refresh_token: session.refresh_token })
    });
    const payload = await response.json();

    if (!response.ok) {
      clearAuth();
      return false;
    }

    saveSupabaseSession(payload);
    return true;
  } catch (error) {
    return false;
  }
}

async function loadDashboard({ retry = true } = {}) {
  const token = getAccessToken();

  if (!token) {
    showLogin(pendingAuthMessage);
    pendingAuthMessage = "";
    return;
  }

  setMessage("Checking access...");

  try {
    const response = await fetch("/api/dashboard", {
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`
      }
    });
    const payload = await response.json();

    if (response.status === 401 && publicConfig.authProvider === "supabase" && retry) {
      const refreshed = await refreshSupabaseSession();

      if (refreshed) {
        return loadDashboard({ retry: false });
      }
    }

    if (response.status === 401) {
      clearAuth();
      showLogin("Session rejected. Sign in again.");
      return;
    }

    if (!response.ok) {
      showLogin(payload.nextStep || payload.error || "Dashboard is not available yet.");
      return;
    }

    renderDashboard(payload.summary || {});
    showDashboard();
  } catch (error) {
    showLogin("Dashboard API is offline. Check the local server.");
  }
}

async function signOut() {
  const session = getSupabaseSession();

  if (publicConfig.authProvider === "supabase" && session?.access_token) {
    try {
      await fetch(`${publicConfig.supabaseUrl.replace(/\/$/, "")}/auth/v1/logout`, {
        method: "POST",
        headers: {
          apikey: publicConfig.supabaseAnonKey,
          authorization: `Bearer ${session.access_token}`
        }
      });
    } catch (error) {
      // Local sign-out still clears the browser session.
    }
  }

  clearAuth();
}

function getAccessToken() {
  if (publicConfig.authProvider === "supabase") {
    return getSupabaseSession()?.access_token || "";
  }

  return localStorage.getItem(sharedTokenKey) || "";
}

function saveSupabaseSession(payload) {
  const expiresAt = payload.expires_at || Math.floor(Date.now() / 1000) + Number(payload.expires_in || 3600);

  localStorage.setItem(
    supabaseSessionKey,
    JSON.stringify({
      access_token: payload.access_token,
      refresh_token: payload.refresh_token,
      expires_at: expiresAt,
      user: payload.user || null
    })
  );
}

function getSupabaseSession() {
  try {
    return JSON.parse(localStorage.getItem(supabaseSessionKey) || "null");
  } catch (error) {
    return null;
  }
}

function clearAuth() {
  localStorage.removeItem(sharedTokenKey);
  localStorage.removeItem(supabaseSessionKey);
}

function setAuthMode(mode) {
  authMode = mode === "signup" ? "signup" : "login";

  authModeButtons.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.authMode === authMode);
  });

  if (submitLabel) {
    submitLabel.textContent = authMode === "signup" ? "Create account" : "Log in";
  }

  if (passwordInput) {
    passwordInput.autocomplete = authMode === "signup" ? "new-password" : "current-password";
  }
}

function renderDashboard(summary) {
  const totals = summary.totals || {};
  const jobs = summary.jobs || {};

  setText(metricTargets.installations, totals.installations);
  setText(metricTargets.repositories, totals.repositories);
  setText(metricTargets.pulls, totals.pullRequests);
  setText(metricTargets.reviews, totals.reviews);
  setText(jobTargets.queued, jobs.queued);
  setText(jobTargets.running, jobs.running);
  setText(jobTargets.completed, jobs.completed);
  setText(jobTargets.failed, jobs.failed);

  renderRecentJobs(summary.recentJobs || []);
  renderRepositories(summary.connectedRepositories || []);
  renderDeliveries(summary.recentDeliveries || []);
}

function renderRecentJobs(jobs) {
  if (!recentJobs) {
    return;
  }

  if (jobs.length === 0) {
    recentJobs.innerHTML = emptyState("No review jobs yet", "Open or update a pull request to create the first job.");
    return;
  }

  recentJobs.innerHTML = jobs
    .map(
      (job) => `<div class="list-row">
        <div>
          <strong>${escapeHtml(job.repositoryName)} #${escapeHtml(job.pullNumber)}</strong>
          <span>${formatDate(job.createdAt)} | ${escapeHtml(job.provider || "provider pending")}</span>
        </div>
        <span class="status-badge ${statusClass(job.status)}">${escapeHtml(job.status)}</span>
      </div>`
    )
    .join("");
}

function renderRepositories(items) {
  if (!repositories) {
    return;
  }

  if (items.length === 0) {
    repositories.innerHTML = emptyState("No connected repositories", "Install the GitHub App on a repository.");
    return;
  }

  repositories.innerHTML = items
    .map(
      (repo) => `<div class="list-row">
        <div>
          <strong>${escapeHtml(repo.fullName)}</strong>
          <span>${escapeHtml(repo.installation?.accountLogin || "unknown account")} | ${repo.private ? "private" : "public"}</span>
        </div>
        <span class="status-badge ${statusClass(repo.installation?.status)}">${escapeHtml(repo.installation?.status || "active")}</span>
      </div>`
    )
    .join("");
}

function renderDeliveries(items) {
  if (!deliveries) {
    return;
  }

  if (items.length === 0) {
    deliveries.innerHTML = emptyState("No webhook deliveries stored", "GitHub deliveries will appear here after events arrive.");
    return;
  }

  deliveries.innerHTML = `<div class="delivery-header">
      <span>Event</span>
      <span>Repository</span>
      <span>Status</span>
      <span>Received</span>
    </div>
    ${items
      .map(
        (item) => `<div class="delivery-row">
          <span>${escapeHtml(item.event)}${item.action ? `.${escapeHtml(item.action)}` : ""}</span>
          <span>${escapeHtml(item.repository || "-")}</span>
          <span class="status-badge ${statusClass(item.status)}">${escapeHtml(item.status)}</span>
          <span>${formatDate(item.receivedAt)}</span>
        </div>`
      )
      .join("")}`;
}

function showLogin(message = "") {
  loginView.hidden = false;
  dashboardView.hidden = true;
  signOutButton.hidden = true;
  setMessage(message);
}

function showDashboard() {
  loginView.hidden = true;
  dashboardView.hidden = false;
  signOutButton.hidden = false;
  setMessage("");
}

function setMessage(message) {
  if (formMessage) {
    formMessage.textContent = message;
  }
}

function setText(element, value) {
  if (element) {
    element.textContent = String(value ?? 0);
  }
}

function emptyState(title, copy) {
  return `<div class="empty-state">
    <strong>${escapeHtml(title)}</strong>
    <span>${escapeHtml(copy)}</span>
  </div>`;
}

function statusClass(status) {
  const normalized = String(status || "").toLowerCase();

  if (["completed", "processed", "active", "durable"].includes(normalized)) {
    return "is-good";
  }

  if (["failed", "deleted", "suspended"].includes(normalized)) {
    return "is-bad";
  }

  if (["running", "queued", "received"].includes(normalized)) {
    return "is-warn";
  }

  return "";
}

function formatDate(value) {
  if (!value) {
    return "-";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "-";
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

initDashboard();
