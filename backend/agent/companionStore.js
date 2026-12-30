const { getRedis, withLearnerLock } = require('../progressStore');
const { DEFAULT_SETTINGS, normalizeSettings } = require('./safetyRules');
const { createEvent } = require('./agentLogger');

const memory = new Map();

function settingsKey(user) {
  return `brightwords:settings:${user.sub}`;
}
function sessionKey(user, sessionId) {
  return `brightwords:session:${user.sub}:${sessionId}`;
}
function sessionIndexKey(user) {
  return `brightwords:sessions:${user.sub}`;
}
function traceKey(user, sessionId) {
  return `brightwords:trace:${user.sub}:${sessionId}`;
}
function idempotencyKey(user, attemptId) {
  return `brightwords:idempotency:${user.sub}:${attemptId}`;
}

async function readJson(key, fallback) {
  const client = getRedis();
  if (client) {
    const value = await client.get(key);
    return value == null ? fallback : value;
  }
  return memory.has(key) ? memory.get(key) : fallback;
}

async function writeJson(key, value, ttlSeconds) {
  const client = getRedis();
  if (client) {
    if (ttlSeconds) await client.set(key, value, { ex: ttlSeconds });
    else await client.set(key, value);
    return;
  }
  memory.set(key, value);
}

async function getSettings(user) {
  const saved = await readJson(settingsKey(user), null);
  return normalizeSettings(saved || DEFAULT_SETTINGS);
}

async function saveSettings(user, raw, { parentApproved = true } = {}) {
  const next = normalizeSettings({
    ...raw,
    parentApproved,
    updatedAt: new Date().toISOString(),
  });
  await writeJson(settingsKey(user), next);
  return next;
}

async function getSession(user, sessionId) {
  if (!sessionId) return null;
  return readJson(sessionKey(user, sessionId), null);
}

async function saveSession(user, session) {
  await writeJson(sessionKey(user, session.sessionId), session, 60 * 60 * 24 * 7);
  const client = getRedis();
  const indexKey = sessionIndexKey(user);
  if (client) {
    await client.lpush(indexKey, session.sessionId);
    await client.ltrim(indexKey, 0, 29);
  } else {
    const index = memory.get(indexKey) || [];
    memory.set(indexKey, [session.sessionId, ...index.filter((id) => id !== session.sessionId)].slice(0, 30));
  }
  return session;
}

async function listSessions(user) {
  const client = getRedis();
  const indexKey = sessionIndexKey(user);
  const ids = client ? await client.lrange(indexKey, 0, 19) : (memory.get(indexKey) || []);
  const sessions = [];
  for (const id of ids || []) {
    const session = await getSession(user, id);
    if (session) {
      sessions.push({
        sessionId: session.sessionId,
        status: session.status,
        createdAt: session.createdAt,
        completedAt: session.completedAt || null,
        estimatedMinutes: session.plan?.estimatedMinutes || null,
        activities: (session.plan?.activities || []).map((item) => item.activity),
      });
    }
  }
  return sessions;
}

async function appendTrace(user, sessionId, event) {
  const key = traceKey(user, sessionId);
  const current = (await readJson(key, [])) || [];
  const next = [...current, event].slice(-200);
  await writeJson(key, next, 60 * 60 * 24 * 14);
  return next;
}

async function getTrace(user, sessionId) {
  return (await readJson(traceKey(user, sessionId), [])) || [];
}

async function rememberIdempotent(user, attemptId, result) {
  if (!attemptId) return null;
  const key = idempotencyKey(user, attemptId);
  const existing = await readJson(key, null);
  if (existing) return existing;
  if (result) await writeJson(key, result, 60 * 60 * 24);
  return null;
}

async function logEvent(user, sessionId, type, summary, details) {
  const event = createEvent(type, summary, details);
  if (sessionId) await appendTrace(user, sessionId, event);
  return event;
}

function resetCompanionMemoryForTests() {
  memory.clear();
}

module.exports = {
  getSettings,
  saveSettings,
  getSession,
  saveSession,
  listSessions,
  appendTrace,
  getTrace,
  rememberIdempotent,
  logEvent,
  resetCompanionMemoryForTests,
  withLearnerLock,
};
