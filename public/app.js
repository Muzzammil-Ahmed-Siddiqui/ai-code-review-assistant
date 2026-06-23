const workflowSteps = [
  {
    kicker: "Event received",
    title: "Pull request opened",
    copy: "A selected repository sends a pull request event as soon as new code is ready for review.",
    trace: ["event: pull_request.opened", "repo: acme/payments", "pull: #184"]
  },
  {
    kicker: "Payload verified",
    title: "Signed webhook checked",
    copy: "The service checks GitHub's signature before accepting the payload or starting review work.",
    trace: ["POST /github-webhook", "signature: sha256 verified", "delivery: unique"]
  },
  {
    kicker: "Diff prepared",
    title: "Changed lines mapped",
    copy: "The app fetches pull request files, skips generated output, and maps valid new-line targets.",
    trace: ["files: 8 changed", "ignored: package-lock.json", "reviewable lines: 126"]
  },
  {
    kicker: "Review generated",
    title: "Risk-focused findings",
    copy: "The model receives the annotated diff and returns concise findings tied to changed code.",
    trace: ["provider: gemini", "findings: 2", "severity: major, minor"]
  },
  {
    kicker: "Review posted",
    title: "Comments land in GitHub",
    copy: "Valid findings become inline comments, with the rest summarized in one normal GitHub review.",
    trace: ["review: created", "inline comments: 2", "status: posted"]
  }
];

const workflowMap = document.querySelector("[data-workflow-map]");
const workflowNodes = [...document.querySelectorAll("[data-step]")];
const kicker = document.querySelector("[data-workflow-kicker]");
const title = document.querySelector("[data-workflow-title]");
const copy = document.querySelector("[data-workflow-copy]");
const trace = document.querySelector("[data-workflow-trace]");

let activeStep = 0;
let timer = null;

function setWorkflowStep(stepIndex) {
  activeStep = stepIndex;
  const step = workflowSteps[activeStep];

  workflowMap?.style.setProperty("--active-step", String(activeStep));
  workflowNodes.forEach((node, index) => {
    node.classList.toggle("is-active", index === activeStep);
    node.classList.toggle("is-complete", index < activeStep);
  });

  if (kicker) {
    kicker.textContent = step.kicker;
  }

  if (title) {
    title.textContent = step.title;
  }

  if (copy) {
    copy.textContent = step.copy;
  }

  if (trace) {
    trace.textContent = step.trace.join("\n");
  }
}

function startWorkflow() {
  window.clearInterval(timer);
  timer = window.setInterval(() => {
    setWorkflowStep((activeStep + 1) % workflowSteps.length);
  }, 2600);
}

workflowNodes.forEach((node) => {
  node.addEventListener("click", () => {
    setWorkflowStep(Number(node.dataset.step));
    startWorkflow();
  });
});

if (workflowMap) {
  setWorkflowStep(0);
  startWorkflow();
}

const installStatus = document.querySelector("[data-status-install]");
const githubStatus = document.querySelector("[data-status-github]");
const aiStatus = document.querySelector("[data-status-ai]");
const queueStatus = document.querySelector("[data-status-queue]");
const authStatus = document.querySelector("[data-status-auth]");

function setStatus(element, ready, readyLabel, waitingLabel) {
  if (!element) {
    return;
  }

  element.textContent = ready ? readyLabel : waitingLabel;
  element.classList.toggle("is-ready", ready);
  element.classList.toggle("is-waiting", !ready);
}

async function loadSetupStatus() {
  if (!installStatus && !githubStatus && !aiStatus && !queueStatus && !authStatus) {
    return;
  }

  try {
    const response = await fetch("/api/setup-status", {
      headers: {
        accept: "application/json"
      }
    });
    const status = await response.json();

    setStatus(installStatus, status.installReady, "Ready", "Owner setup");
    setStatus(githubStatus, status.githubAppCredentialsReady && status.webhookSecretReady, "Ready", "Owner setup");
    setStatus(aiStatus, status.aiReady, status.aiProvider || "Ready", "Missing");
    setStatus(queueStatus, status.queue === "durable", "Durable", "Local fallback");
    setStatus(authStatus, status.dashboardAuthReady, "Ready", "Missing");
  } catch (error) {
    setStatus(installStatus, false, "Ready", "Offline");
    setStatus(githubStatus, false, "Ready", "Offline");
    setStatus(aiStatus, false, "Ready", "Offline");
    setStatus(queueStatus, false, "Durable", "Offline");
    setStatus(authStatus, false, "Ready", "Offline");
  }
}

loadSetupStatus();
