const { Redis } = require('@upstash/redis');
const { createBlobClient, hasBlobCredentials } = require('./blobStore');

const memoryStore = new Map();
const memoryLocks = new Map();
let redis;
let blobClient;

function redisCredentials() {
  return {
    url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '',
    token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '',
  };
}

function getRedis() {
  const { url, token } = redisCredentials();
  if (url && token) {
    if (!redis) redis = new Redis({ url, token });
    return redis;
  }
  if (hasBlobCredentials()) {
    if (!blobClient) blobClient = createBlobClient();
    return blobClient;
  }
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    throw new Error('Learner storage is not configured. Set Upstash Redis or Vercel Blob credentials.');
  }
  return null;
}

function emptyProgress() {
  return {
    activity_events: 0,
    completed_activities: 0,
    practice_minutes: 0,
    active_days: [],
    activity_breakdown: {},
    exercise_attempts: 0,
    exercise_correct: 0,
    skill_breakdown: {},
    version: 0,
    updated_at: new Date().toISOString(),
  };
}

function progressKey(user) {
  return `brightwords:progress:${user.sub}`;
}

function exercisesKey(user) {
  return `brightwords:exercises:${user.sub}`;
}

function lockKey(user) {
  return `brightwords:lock:${user.sub}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withLearnerLock(user, fn) {
  const client = getRedis();
  const key = lockKey(user);
  if (!client) {
    const previous = memoryLocks.get(key) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    memoryLocks.set(key, previous.then(() => current));
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const acquired = await client.set(key, '1', { nx: true, ex: 8 });
    if (acquired) {
      try {
        return await fn();
      } finally {
        await client.del(key);
      }
    }
    await sleep(40 + attempt * 10);
  }
  throw new Error('Could not update learning progress because another save is in progress.');
}

async function read(user) {
  const key = progressKey(user);
  const client = getRedis();
  const saved = client ? await client.get(key) : memoryStore.get(key);
  return { ...emptyProgress(), ...(saved || {}) };
}

async function write(user, progress) {
  const key = progressKey(user);
  const client = getRedis();
  if (client) {
    await client.set(key, progress);
  } else {
    memoryStore.set(key, progress);
  }
}

function sanitizeEvent(event = {}) {
  const activity = typeof event.activity === 'string' ? event.activity.trim().slice(0, 64) : '';
  const action = typeof event.action === 'string' ? event.action.trim().slice(0, 64) : '';
  const durationSeconds = Number(event.durationSeconds);
  if (!activity || !action) throw new Error('Activity and action are required.');
  return {
    activity,
    action,
    completed: event.completed === true,
    durationSeconds: Number.isFinite(durationSeconds) ? Math.max(0, Math.min(durationSeconds, 60 * 60)) : 0,
  };
}

function applyActivityEvent(progress, event) {
  const day = new Date().toISOString().slice(0, 10);
  const activity = progress.activity_breakdown[event.activity] || { opened: 0, completed: 0 };

  progress.activity_events += 1;
  if (event.action === 'opened') activity.opened += 1;
  if (event.completed) {
    progress.completed_activities += 1;
    activity.completed += 1;
  }
  progress.practice_minutes += Math.round(event.durationSeconds / 60);
  progress.activity_breakdown[event.activity] = activity;
  progress.active_days = Array.from(new Set([...progress.active_days, day])).slice(-90);
  progress.updated_at = new Date().toISOString();
  progress.version = (progress.version || 0) + 1;
  return progress;
}

async function record(user, rawEvent) {
  const event = sanitizeEvent(rawEvent);
  return withLearnerLock(user, async () => {
    const progress = applyActivityEvent(await read(user), event);
    await write(user, progress);
    return progress;
  });
}

const ALLOWED_ACTIVITIES = new Set(['phonics', 'spelling', 'memory', 'stories', 'writing', 'reading']);
const ALLOWED_SKILLS = new Set([
  'letter-sound',
  'word-recognition',
  'spelling',
  'memory',
  'reading-comprehension',
  'writing',
  'storytelling',
]);

function sanitizeExerciseOutcome(raw = {}) {
  const activity = typeof raw.activity === 'string' ? raw.activity.trim().toLowerCase() : '';
  const skill = typeof raw.skill === 'string' ? raw.skill.trim().toLowerCase() : '';
  if (!ALLOWED_ACTIVITIES.has(activity)) throw new Error('Unsupported activity.');
  if (!ALLOWED_SKILLS.has(skill)) throw new Error('Unsupported skill.');

  const difficulty = Number(raw.difficulty);
  const attempts = Number(raw.attempts);
  const durationSeconds = Number(raw.durationSeconds);
  const hintsUsed = Number(raw.hintsUsed);

  return {
    exerciseId: typeof raw.exerciseId === 'string' && raw.exerciseId.trim()
      ? raw.exerciseId.trim().slice(0, 80)
      : `ex_${Date.now()}`,
    sessionId: typeof raw.sessionId === 'string' ? raw.sessionId.trim().slice(0, 80) : '',
    activity,
    skill,
    difficulty: Number.isFinite(difficulty) ? Math.max(1, Math.min(5, Math.round(difficulty))) : 1,
    correct: raw.correct === true,
    attempts: Number.isFinite(attempts) ? Math.max(1, Math.min(20, Math.round(attempts))) : 1,
    durationSeconds: Number.isFinite(durationSeconds) ? Math.max(0, Math.min(durationSeconds, 60 * 60)) : 0,
    hintsUsed: Number.isFinite(hintsUsed) ? Math.max(0, Math.min(10, Math.round(hintsUsed))) : 0,
    timestamp: new Date().toISOString(),
  };
}

function applyExerciseOutcome(progress, outcome) {
  const day = outcome.timestamp.slice(0, 10);
  progress.exercise_attempts = (progress.exercise_attempts || 0) + 1;
  if (outcome.correct) progress.exercise_correct = (progress.exercise_correct || 0) + 1;
  progress.practice_minutes += Math.round(outcome.durationSeconds / 60);

  const skill = progress.skill_breakdown[outcome.skill] || {
    attempts: 0,
    correct: 0,
    hintsUsed: 0,
    lastDifficulty: outcome.difficulty,
    recent: [],
  };
  skill.attempts += 1;
  if (outcome.correct) skill.correct += 1;
  skill.hintsUsed += outcome.hintsUsed;
  skill.lastDifficulty = outcome.difficulty;
  skill.recent = [...(skill.recent || []), outcome.correct ? 1 : 0].slice(-12);
  progress.skill_breakdown[outcome.skill] = skill;

  const activityLabel = {
    phonics: 'Phonics Fun',
    spelling: 'Spelling Wizard',
    memory: 'Memory Master',
    stories: 'Story Creator',
    writing: 'Writing Artist',
    reading: 'Story Explorer',
  }[outcome.activity] || outcome.activity;
  const activity = progress.activity_breakdown[activityLabel] || { opened: 0, completed: 0 };
  if (outcome.correct) {
    progress.completed_activities += 1;
    activity.completed += 1;
  }
  progress.activity_breakdown[activityLabel] = activity;
  progress.active_days = Array.from(new Set([...(progress.active_days || []), day])).slice(-90);
  progress.updated_at = outcome.timestamp;
  progress.version = (progress.version || 0) + 1;
  return progress;
}

async function listExerciseOutcomes(user, limit = 200) {
  const client = getRedis();
  const key = exercisesKey(user);
  if (client) {
    const items = await client.lrange(key, 0, Math.max(0, limit - 1));
    return Array.isArray(items) ? items : [];
  }
  const items = memoryStore.get(key) || [];
  return items.slice(0, limit);
}

async function recordExerciseOutcome(user, rawOutcome) {
  const outcome = sanitizeExerciseOutcome(rawOutcome);
  return withLearnerLock(user, async () => {
    const client = getRedis();
    const key = exercisesKey(user);
    if (client) {
      await client.lpush(key, outcome);
      await client.ltrim(key, 0, 499);
    } else {
      const items = memoryStore.get(key) || [];
      memoryStore.set(key, [outcome, ...items].slice(0, 500));
    }
    const progress = applyExerciseOutcome(await read(user), outcome);
    await write(user, progress);
    return { progress, outcome };
  });
}

function resetMemoryForTests() {
  memoryStore.clear();
  memoryLocks.clear();
}

module.exports = {
  read,
  record,
  write,
  getRedis,
  withLearnerLock,
  listExerciseOutcomes,
  recordExerciseOutcome,
  sanitizeExerciseOutcome,
  emptyProgress,
  resetMemoryForTests,
  ALLOWED_ACTIVITIES,
  ALLOWED_SKILLS,
};
