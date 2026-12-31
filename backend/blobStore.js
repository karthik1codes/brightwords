const { put, get, del } = require('@vercel/blob');

function blobPath(key) {
  return `${String(key).replace(/:/g, '/')}.json`;
}

async function readJson(key) {
  const result = await get(blobPath(key), { access: 'private', useCache: false });
  if (!result || result.statusCode !== 200 || !result.stream) return null;
  const text = await new Response(result.stream).text();
  if (!text) return null;
  return JSON.parse(text);
}

async function writeJson(key, value, { overwrite = true, ttlDays } = {}) {
  const options = {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: overwrite,
    contentType: 'application/json',
    cacheControlMaxAge: 0,
  };
  if (ttlDays) options.ttlDays = ttlDays;
  await put(blobPath(key), JSON.stringify(value), options);
}

function ttlDaysFromSeconds(seconds) {
  if (!seconds) return undefined;
  return Math.max(1, Math.ceil(Number(seconds) / (60 * 60 * 24)));
}

function createBlobClient() {
  return {
    async get(key) {
      const saved = await readJson(key);
      if (!saved) return null;
      if (saved.expiresAt && Date.parse(saved.expiresAt) <= Date.now()) {
        await del(blobPath(key)).catch(() => {});
        return null;
      }
      return Object.prototype.hasOwnProperty.call(saved, 'value') ? saved.value : saved;
    },

    async set(key, value, options = {}) {
      const envelope = { value };
      if (options.ex) envelope.expiresAt = new Date(Date.now() + Number(options.ex) * 1000).toISOString();

      if (options.nx) {
        const existing = await this.get(key);
        if (existing != null) return null;
        try {
          await writeJson(key, envelope, { overwrite: false, ttlDays: ttlDaysFromSeconds(options.ex) });
          return 'OK';
        } catch (error) {
          if (String(error.message || '').toLowerCase().includes('exist')) return null;
          throw error;
        }
      }

      await writeJson(key, envelope, { overwrite: true, ttlDays: ttlDaysFromSeconds(options.ex) });
      return 'OK';
    },

    async del(key) {
      await del(blobPath(key));
    },

    async lrange(key, start, end) {
      const items = await this.get(key);
      if (!Array.isArray(items)) return [];
      const last = end < 0 ? items.length + end : end;
      return items.slice(start, last + 1);
    },

    async lpush(key, value) {
      const items = await this.lrange(key, 0, -1);
      const next = [value, ...items];
      await this.set(key, next);
      return next.length;
    },

    async ltrim(key, start, end) {
      const items = await this.lrange(key, 0, -1);
      const last = end < 0 ? items.length + end : end;
      await this.set(key, items.slice(start, last + 1));
    },
  };
}

function hasBlobCredentials() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

module.exports = { createBlobClient, hasBlobCredentials };
