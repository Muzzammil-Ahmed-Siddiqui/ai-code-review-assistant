const crypto = require("crypto");
const { config } = require("../config");

async function requireDashboardAuth(req, res, next) {
  if (!config.auth.provider) {
    return res.status(503).json({
      error: "Dashboard auth is not configured",
      nextStep: "Set AUTH_PROVIDER=supabase before using dashboard features."
    });
  }

  const bearer = getBearerToken(req);

  if (!bearer) {
    return res.status(401).json({ error: "Missing bearer token" });
  }

  if (config.auth.provider === "shared_token") {
    if (!config.auth.dashboardToken) {
      return res.status(503).json({
        error: "Dashboard token is not configured",
        nextStep: "Set DASHBOARD_AUTH_TOKEN before using shared_token dashboard auth."
      });
    }

    if (isSafeEqual(bearer, config.auth.dashboardToken)) {
      req.user = { id: "admin", provider: "shared_token" };
      return next();
    }

    return res.status(401).json({ error: "Invalid bearer token" });
  }

  if (config.auth.provider === "supabase") {
    const payload = await verifySupabaseAccessToken(bearer);

    if (payload) {
      req.user = {
        id: payload.id || payload.sub,
        email: payload.email,
        provider: "supabase",
        claims: payload
      };
      return next();
    }

    return res.status(401).json({ error: "Invalid Supabase JWT" });
  }

  return res.status(503).json({
    error: `Unsupported AUTH_PROVIDER: ${config.auth.provider}`
  });
}

async function verifySupabaseAccessToken(token) {
  if (!config.auth.supabaseUrl || !config.auth.supabaseAnonKey) {
    return verifySupabaseJwt(token);
  }

  try {
    const response = await fetch(`${config.auth.supabaseUrl.replace(/\/$/, "")}/auth/v1/user`, {
      headers: {
        apikey: config.auth.supabaseAnonKey,
        authorization: `Bearer ${token}`
      }
    });

    if (!response.ok) {
      return null;
    }

    const user = await response.json();

    return {
      id: user.id,
      sub: user.id,
      email: user.email,
      app_metadata: user.app_metadata,
      user_metadata: user.user_metadata,
      aud: user.aud,
      role: user.role
    };
  } catch (error) {
    return null;
  }
}

function verifySupabaseJwt(token) {
  if (!config.auth.supabaseJwtSecret) {
    return null;
  }

  try {
    const parts = token.split(".");

    if (parts.length !== 3) {
      return null;
    }

    const [encodedHeader, encodedPayload, signature] = parts;
    const header = JSON.parse(base64UrlDecode(encodedHeader));

    if (header.alg !== "HS256") {
      return null;
    }

    const expected = crypto
      .createHmac("sha256", config.auth.supabaseJwtSecret)
      .update(`${encodedHeader}.${encodedPayload}`)
      .digest("base64url");

    if (!isSafeEqual(signature, expected)) {
      return null;
    }

    const payload = JSON.parse(base64UrlDecode(encodedPayload));

    if (payload.exp && payload.exp * 1000 < Date.now()) {
      return null;
    }

    return payload;
  } catch (error) {
    return null;
  }
}

function getBearerToken(req) {
  const header = req.get("authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : "";
}

function base64UrlDecode(value) {
  return Buffer.from(value, "base64url").toString("utf8");
}

function isSafeEqual(a, b) {
  if (!a || !b) {
    return false;
  }

  const left = Buffer.from(a);
  const right = Buffer.from(b);

  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

module.exports = {
  requireDashboardAuth
};
