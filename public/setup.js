const supabaseSessionKey = "code-review-supabase-session";
const statusNode = document.querySelector("[data-install-link-status]");

async function linkInstallation() {
  if (!statusNode) {
    return;
  }

  const installationId = statusNode.dataset.installationId;

  if (!installationId) {
    statusNode.textContent = "Installation connected. Open a pull request to trigger the first review.";
    return;
  }

  const session = getSupabaseSession();

  if (!session?.access_token) {
    statusNode.textContent =
      "Installation connected. Sign in to the dashboard from this browser to link it to your account.";
    return;
  }

  try {
    const response = await fetch("/api/installations/link", {
      method: "POST",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${session.access_token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ installationId })
    });
    const payload = await response.json();

    if (response.ok && payload.linked) {
      statusNode.textContent = `Dashboard linked to ${payload.membership?.customer?.login || "this GitHub account"}.`;
      return;
    }

    if (payload.reason === "installation_not_synced") {
      statusNode.textContent = "GitHub is still syncing this installation. Refresh this page in a few seconds.";
      return;
    }

    statusNode.textContent = "Installation connected. Open the dashboard to finish linking this account.";
  } catch (error) {
    statusNode.textContent = "Installation connected. Dashboard linking will retry when the app is online.";
  }
}

function getSupabaseSession() {
  try {
    return JSON.parse(localStorage.getItem(supabaseSessionKey) || "null");
  } catch (error) {
    return null;
  }
}

linkInstallation();
