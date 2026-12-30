const SECRET_PATTERN = /(api[_-]?key|token|authorization|cookie|session_secret|password)/i;

function redact(value) {
  if (value == null) return value;
  if (typeof value === 'string') {
    return SECRET_PATTERN.test(value) ? '[redacted]' : value.slice(0, 500);
  }
  if (Array.isArray(value)) return value.slice(0, 20).map(redact);
  if (typeof value === 'object') {
    const out = {};
    for (const [key, nested] of Object.entries(value)) {
      out[key] = SECRET_PATTERN.test(key) ? '[redacted]' : redact(nested);
    }
    return out;
  }
  return value;
}

function createEvent(type, summary, details = {}) {
  return {
    type,
    summary: String(summary || '').slice(0, 240),
    details: redact(details),
    timestamp: new Date().toISOString(),
  };
}

module.exports = { createEvent, redact };
