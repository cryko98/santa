// POST /api/santa-hat  { image: "data:image/jpeg;base64,..." }  -> { url, remaining }
// GET  /api/santa-hat                                            -> { remaining }
//
// Puts a Santa hat on the uploaded picture with fal.ai.
// Each visitor may generate at most MAX_GENERATIONS images. The limit is enforced
// server-side by IP address (Upstash Redis / Vercel KV, if configured) and by a
// signed cookie, so clearing the browser alone doesn't reset it.
//
// Env:
//   FAL_KEY                    required, fal.ai API key
//   FAL_MODEL                  optional, defaults to fal-ai/flux-2/edit
//   UPSTASH_REDIS_REST_URL     optional (or KV_REST_API_URL), for a reliable per-IP limit
//   UPSTASH_REDIS_REST_TOKEN   optional (or KV_REST_API_TOKEN)
//   LIMIT_SECRET               optional, cookie signing secret (falls back to FAL_KEY)

import crypto from 'node:crypto';

const MAX_GENERATIONS = 3;
const MODEL = process.env.FAL_MODEL || 'fal-ai/flux-2/edit';
const COOKIE = 'sh_q';
const KEY_TTL_SECONDS = 60 * 60 * 24 * 60; // 60 days
const MAX_DATA_URL_LENGTH = 4 * 1024 * 1024;

const PROMPT =
  'Add a classic red Santa Claus hat with a fluffy white fur trim and a white pompom to the head of the main subject. ' +
  'The hat sits naturally on the head with correct scale, perspective and lighting, and matches the art style of the image. ' +
  'Keep the face, identity, expression, pose, clothing, colors, background and composition exactly the same. Change nothing else.';

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const memoryCounts = new Map(); // fallback when no Redis is configured (per server instance only)

/* ---------- helpers ---------- */

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  const ip = (Array.isArray(fwd) ? fwd[0] : fwd || '').split(',')[0].trim()
    || req.headers['x-real-ip']
    || req.socket?.remoteAddress
    || 'unknown';
  return String(ip);
}

function ipKey(ip) {
  return 'santa-hat:gen:' + crypto.createHash('sha256').update(ip).digest('hex').slice(0, 32);
}

async function redis(command) {
  const r = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  if (!r.ok) throw new Error('redis ' + r.status);
  const data = await r.json();
  return data.result;
}

async function getIpCount(key) {
  if (REDIS_URL && REDIS_TOKEN) return Number(await redis(['GET', key])) || 0;
  return memoryCounts.get(key) || 0;
}

async function incrIpCount(key) {
  if (REDIS_URL && REDIS_TOKEN) {
    const n = Number(await redis(['INCR', key]));
    await redis(['EXPIRE', key, String(KEY_TTL_SECONDS)]);
    return n;
  }
  const n = (memoryCounts.get(key) || 0) + 1;
  memoryCounts.set(key, n);
  return n;
}

async function decrIpCount(key) {
  if (REDIS_URL && REDIS_TOKEN) return redis(['DECR', key]);
  memoryCounts.set(key, Math.max(0, (memoryCounts.get(key) || 0) - 1));
}

function secret() {
  return process.env.LIMIT_SECRET || process.env.FAL_KEY || 'santa-hats';
}

function sign(value) {
  return crypto.createHmac('sha256', secret()).update(String(value)).digest('hex').slice(0, 24);
}

function readCookieCount(req) {
  const raw = req.headers.cookie || '';
  const m = raw.match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  if (!m) return 0;
  const [count, sig] = decodeURIComponent(m[1]).split('.');
  if (!sig || sign(count) !== sig) return MAX_GENERATIONS; // tampered cookie: treat as used up
  return Math.max(0, Number(count) || 0);
}

function setCookieCount(res, count) {
  const value = encodeURIComponent(`${count}.${sign(count)}`);
  res.setHeader('Set-Cookie',
    `${COOKIE}=${value}; Path=/; Max-Age=${KEY_TTL_SECONDS}; HttpOnly; SameSite=Lax; Secure`);
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_DATA_URL_LENGTH + 1024) throw new Error('too large');
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

async function callFal(image) {
  const input = /kontext/.test(MODEL)
    ? { prompt: PROMPT, image_url: image }
    : { prompt: PROMPT, image_urls: [image], num_images: 1 };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 55_000);
  try {
    const r = await fetch(`https://fal.run/${MODEL}`, {
      method: 'POST',
      headers: { Authorization: `Key ${process.env.FAL_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal: ctrl.signal,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error('fal error', r.status, JSON.stringify(data).slice(0, 500));
      throw new Error('fal ' + r.status);
    }
    const url = data?.images?.[0]?.url || data?.image?.url;
    if (!url) throw new Error('fal returned no image');
    if (data?.has_nsfw_concepts?.[0]) throw new Error('nsfw');
    return url;
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- handler ---------- */

export default async function handler(req, res) {
  const key = ipKey(clientIp(req));

  let used;
  try {
    used = Math.max(readCookieCount(req), await getIpCount(key));
  } catch (e) {
    console.error('limit lookup failed', e);
    return send(res, 503, { error: 'The Hat Stall is busy. Try again in a minute.' });
  }

  if (req.method === 'GET') {
    return send(res, 200, { remaining: Math.max(0, MAX_GENERATIONS - used), max: MAX_GENERATIONS });
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return send(res, 405, { error: 'Method not allowed' });
  }

  if (!process.env.FAL_KEY) {
    return send(res, 500, { error: 'The Hat Stall is not set up yet (missing FAL_KEY).' });
  }

  if (used >= MAX_GENERATIONS) {
    return send(res, 429, { error: `You've used all ${MAX_GENERATIONS} hats. Merry Christmas!`, remaining: 0 });
  }

  let image;
  try {
    image = (await readJson(req)).image;
  } catch {
    return send(res, 400, { error: 'Could not read that upload.' });
  }
  if (typeof image !== 'string' || !/^data:image\/(png|jpe?g|webp);base64,/.test(image)) {
    return send(res, 400, { error: 'Please upload a PNG, JPG or WEBP image.' });
  }
  if (image.length > MAX_DATA_URL_LENGTH) {
    return send(res, 413, { error: 'That image is too large.' });
  }

  // Reserve a slot before calling fal so parallel requests can't exceed the limit.
  let reserved;
  try {
    reserved = await incrIpCount(key);
  } catch (e) {
    console.error('limit reserve failed', e);
    return send(res, 503, { error: 'The Hat Stall is busy. Try again in a minute.' });
  }
  const nowUsed = Math.max(reserved, used + 1);
  if (nowUsed > MAX_GENERATIONS) {
    await decrIpCount(key).catch(() => {});
    return send(res, 429, { error: `You've used all ${MAX_GENERATIONS} hats. Merry Christmas!`, remaining: 0 });
  }

  try {
    const url = await callFal(image);
    setCookieCount(res, nowUsed);
    return send(res, 200, { url, remaining: MAX_GENERATIONS - nowUsed });
  } catch (e) {
    // Failed generations don't count against the visitor.
    await decrIpCount(key).catch(() => {});
    const msg = e.message === 'nsfw'
      ? 'That picture was flagged by the safety filter. Try a different one.'
      : 'The hat machine jammed. Try again in a moment.';
    return send(res, 502, { error: msg, remaining: MAX_GENERATIONS - used });
  }
}
