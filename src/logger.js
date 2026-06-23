const fs = require("fs");
const { config } = require("./config");

const SECRET_KEY_PATTERN = /(token|secret|authorization|api[_-]?key|private[_-]?key|password|cookie|jwt)/i;
const SECRET_VALUE_PATTERNS = [
  /github_pat_[A-Za-z0-9_]+/g,
  /ghp_[A-Za-z0-9_]+/g,
  /sk-[A-Za-z0-9_-]+/g,
  /AIza[A-Za-z0-9_-]+/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /sha256=[a-f0-9]{64}/gi,
  /-----BEGIN [^-]+PRIVATE KEY-----[\s\S]*?-----END [^-]+PRIVATE KEY-----/g
];

function info(message, details) {
  write("info", message, details);
}

function warn(message, details) {
  write("warn", message, details);
}

function error(message, details) {
  write("error", message, details);
}

function write(level, message, details) {
  const line = {
    time: new Date().toISOString(),
    level,
    message,
    details: redact(details)
  };

  fs.appendFileSync(config.paths.logFile, `${JSON.stringify(line)}\n`);

  const printable = details === undefined ? "" : redact(details);

  if (level === "error") {
    console.error(message, printable);
  } else if (level === "warn") {
    console.warn(message, printable);
  } else {
    console.log(message, printable);
  }
}

function serializeError(errorValue) {
  if (!errorValue) {
    return null;
  }

  if (errorValue.response) {
    return redact({
      status: errorValue.response.status,
      statusText: errorValue.response.statusText,
      data: errorValue.response.data
    });
  }

  return redact({
    name: errorValue.name,
    message: errorValue.message || String(errorValue),
    stack: config.isProduction ? undefined : errorValue.stack
  });
}

function redact(value, depth = 0) {
  if (depth > 6) {
    return "[MaxDepth]";
  }

  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string") {
    return redactString(value);
  }

  if (typeof value !== "object") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redact(item, depth + 1));
  }

  const output = {};

  for (const [key, item] of Object.entries(value)) {
    output[key] = SECRET_KEY_PATTERN.test(key) ? "[REDACTED]" : redact(item, depth + 1);
  }

  return output;
}

function redactString(value) {
  return SECRET_VALUE_PATTERNS.reduce((text, pattern) => text.replace(pattern, "[REDACTED]"), value);
}

module.exports = {
  info,
  warn,
  error,
  redact,
  serializeError
};
