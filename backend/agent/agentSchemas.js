const ACTIVITY_IDS = ['phonics', 'spelling', 'memory', 'stories', 'writing', 'reading'];
const SKILL_IDS = [
  'letter-sound',
  'word-recognition',
  'spelling',
  'memory',
  'reading-comprehension',
  'writing',
  'storytelling',
];

const ACTIVITY_SKILL = {
  phonics: 'letter-sound',
  spelling: 'spelling',
  memory: 'memory',
  stories: 'storytelling',
  writing: 'writing',
  reading: 'reading-comprehension',
};

const ACTIVITY_LABELS = {
  phonics: 'Phonics Fun',
  spelling: 'Spelling Wizard',
  memory: 'Memory Master',
  stories: 'Story Creator',
  writing: 'Writing Artist',
  reading: 'Story Explorer',
};

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asString(value, max = 200) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

function asInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function validateAgainstSchema(schema, input) {
  if (!isPlainObject(input) && schema.type === 'object') {
    return { ok: false, error: 'Arguments must be an object.' };
  }
  const value = isPlainObject(input) ? { ...input } : {};
  const properties = schema.properties || {};
  const required = schema.required || [];

  for (const key of required) {
    if (value[key] === undefined || value[key] === null || value[key] === '') {
      return { ok: false, error: `Missing required argument: ${key}` };
    }
  }

  const cleaned = {};
  for (const [key, prop] of Object.entries(properties)) {
    if (value[key] === undefined) continue;
    if (prop.type === 'string') {
      if (typeof value[key] !== 'string') return { ok: false, error: `${key} must be a string.` };
      const text = value[key].trim();
      if (prop.enum && !prop.enum.includes(text)) {
        return { ok: false, error: `${key} is not an allowed value.` };
      }
      cleaned[key] = text.slice(0, prop.maxLength || 240);
    } else if (prop.type === 'integer' || prop.type === 'number') {
      const n = Number(value[key]);
      if (!Number.isFinite(n)) return { ok: false, error: `${key} must be a number.` };
      cleaned[key] = prop.type === 'integer' ? Math.round(n) : n;
      if (prop.minimum !== undefined && cleaned[key] < prop.minimum) {
        return { ok: false, error: `${key} is below the allowed minimum.` };
      }
      if (prop.maximum !== undefined && cleaned[key] > prop.maximum) {
        return { ok: false, error: `${key} is above the allowed maximum.` };
      }
    } else if (prop.type === 'boolean') {
      if (typeof value[key] !== 'boolean') return { ok: false, error: `${key} must be a boolean.` };
      cleaned[key] = value[key];
    } else if (prop.type === 'array') {
      if (!Array.isArray(value[key])) return { ok: false, error: `${key} must be an array.` };
      cleaned[key] = value[key].slice(0, prop.maxItems || 12);
    } else if (prop.type === 'object') {
      if (!isPlainObject(value[key])) return { ok: false, error: `${key} must be an object.` };
      cleaned[key] = value[key];
    }
  }

  return { ok: true, value: cleaned };
}

function parseToolArguments(raw) {
  if (raw == null || raw === '') return {};
  if (isPlainObject(raw)) return raw;
  if (typeof raw !== 'string') throw new Error('Tool arguments must be JSON.');
  try {
    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed)) throw new Error('Tool arguments must be a JSON object.');
    return parsed;
  } catch {
    throw new Error('Malformed tool arguments.');
  }
}

module.exports = {
  ACTIVITY_IDS,
  SKILL_IDS,
  ACTIVITY_SKILL,
  ACTIVITY_LABELS,
  validateAgainstSchema,
  parseToolArguments,
  asString,
  asInt,
  isPlainObject,
};
