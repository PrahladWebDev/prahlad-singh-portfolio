'use strict';
/**
 * Portfolio API
 *  - GET  /api/presence      Server-Sent Events: live visitors online + wave events
 *  - GET  /api/wave          total waves        POST /api/wave   add a wave
 *  - GET  /api/guestbook     entries            POST /api/guestbook   sign the guestbook
 *  - DELETE /api/guestbook/:id   (admin token)
 *  - POST /api/contact       sends the contact form to your Gmail
 *  - GET  /api/articles[/:slug]   published articles (public)
 *  - /api/admin/*            OTP login (code mailed to ADMIN_EMAIL) + article CRUD + image upload
 */
require('dotenv').config();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const nodemailer = require('nodemailer');

const PORT = Number(process.env.PORT) || 4000;
const GMAIL_USER = process.env.GMAIL_USER || '';
const GMAIL_APP_PASSWORD = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
const MAIL_TO = process.env.MAIL_TO || GMAIL_USER;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '';
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || MAIL_TO || GMAIL_USER || '').trim().toLowerCase();
const SITE_URL = (process.env.SITE_URL || 'https://prahladsingh.in').replace(/\/+$/, '');

const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'store.json');
fs.mkdirSync(DATA_DIR, { recursive: true });

// ───────────────────────── persistence (tiny JSON file) ─────────────────────────
let store = { waves: 0, guestbook: [], countries: {}, likes: {}, sections: {}, artViews: {}, artViewers: {}, game: { plays: 0, best: 0, hist: [] }, ghBadges: { at: 0, items: [] } };
try {
  const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  store.waves = Number(raw.waves) || 0;
  store.guestbook = Array.isArray(raw.guestbook) ? raw.guestbook : [];
  store.countries = raw.countries && typeof raw.countries === 'object' ? raw.countries : {};
  store.likes = raw.likes && typeof raw.likes === 'object' ? raw.likes : {};
  store.sections = raw.sections && typeof raw.sections === 'object' ? raw.sections : {};
  store.artViews = raw.artViews && typeof raw.artViews === 'object' ? raw.artViews : {};        // slug -> unique view count
  store.artViewers = raw.artViewers && typeof raw.artViewers === 'object' ? raw.artViewers : {}; // slug -> [hashed visitor keys] (no raw IPs)
  if (raw.ghBadges && Array.isArray(raw.ghBadges.items)) store.ghBadges = { at: Number(raw.ghBadges.at) || 0, items: raw.ghBadges.items };
  if (raw.game && typeof raw.game === 'object') store.game = { plays: Number(raw.game.plays) || 0, best: Number(raw.game.best) || 0, hist: Array.isArray(raw.game.hist) ? raw.game.hist.map((n) => Number(n) || 0) : [] };
} catch (_) { /* first run */ }

let saveTimer = null;
function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const tmp = DATA_FILE + '.tmp';
    fs.writeFile(tmp, JSON.stringify(store), (err) => {
      if (err) return console.error('save failed', err.message);
      fs.rename(tmp, DATA_FILE, (e) => e && console.error('rename failed', e.message));
    });
  }, 400);
}
process.on('SIGTERM', () => { try { fs.writeFileSync(DATA_FILE, JSON.stringify(store)); } catch (_) {} process.exit(0); });
process.on('SIGINT', () => { try { fs.writeFileSync(DATA_FILE, JSON.stringify(store)); } catch (_) {} process.exit(0); });

let geoip = null;
try { geoip = require('geoip-lite'); } catch (_) { console.warn('geoip-lite not installed - visitor map will only work behind Cloudflare (CF-IPCountry).'); }

// ───────────────────────── helpers ─────────────────────────
const app = express();
app.set('trust proxy', 1); // behind nginx
app.disable('x-powered-by');
const jsonSmall = express.json({ limit: '10kb' });
app.use((req, res, next) => (req.path.startsWith('/api/admin/articles') || req.path.startsWith('/api/admin/upload') ? next() : jsonSmall(req, res, next)));
app.use(express.urlencoded({ extended: false, limit: '5kb' }));

app.use((req, res, next) => {
  if (ALLOWED_ORIGIN) {
    res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

const clean = (v, max) => String(v == null ? '' : v)
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
  .replace(/\s+\n/g, '\n').trim().slice(0, max);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) && s.length <= 120;
const ipKey = (req) => crypto.createHash('sha256').update(String(req.ip)).digest('hex').slice(0, 16);

// simple in-memory rate limiter: allow `max` hits per `windowMs` per ip+bucket
const hits = new Map();
function limit(bucket, max, windowMs) {
  return (req, res, next) => {
    const key = bucket + ':' + ipKey(req);
    const now = Date.now();
    const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (arr.length >= max) {
      res.setHeader('Retry-After', Math.ceil((windowMs - (now - arr[0])) / 1000));
      return res.status(429).json({ ok: false, error: 'Slow down a little and try again soon.' });
    }
    arr.push(now);
    hits.set(key, arr);
    next();
  };
}
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of hits) { const f = arr.filter((t) => now - t < 3600e3); f.length ? hits.set(k, f) : hits.delete(k); }
}, 10 * 60e3).unref();

// ───────────────────────── mail ─────────────────────────
let transporter = null;
if (GMAIL_USER && GMAIL_APP_PASSWORD) {
  transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD }
  });
  transporter.verify().then(
    () => console.log('Gmail SMTP ready for', GMAIL_USER),
    (e) => console.error('Gmail SMTP check failed:', e.message)
  );
} else {
  console.warn('GMAIL_USER / GMAIL_APP_PASSWORD not set - emails are disabled.');
}

async function sendMail({ subject, text, html, replyTo, to }) {
  if (!transporter) throw new Error('mail not configured');
  return transporter.sendMail({
    from: `"Portfolio" <${GMAIL_USER}>`,
    to: to || MAIL_TO,
    replyTo: replyTo || undefined,
    subject,
    text,
    html
  });
}

// ───────────────────────── presence (SSE) ─────────────────────────
// A "visitor" = one browser (id from localStorage); several tabs count once.
const clients = new Set();               // active SSE responses
const visitors = new Map();              // visitorId -> open connection count
const visitorCountry = new Map();        // visitorId -> ISO country (only while online, never saved)
const lastCounted = new Map();           // visitorId -> time of last counted visit (memory only)

const onlineCount = () => visitors.size;
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) { try { res.write(msg); } catch (_) {} }
}

// Country only. The IP is looked up and thrown away, it is never stored or logged.
function countryOf(req) {
  const h = String(req.get('cf-ipcountry') || req.get('x-country') || '').toUpperCase();
  if (/^[A-Z]{2}$/.test(h) && h !== 'XX' && h !== 'T1') return h;
  if (geoip) {
    try { const g = geoip.lookup(req.ip); if (g && /^[A-Z]{2}$/.test(g.country)) return g.country; } catch (_) {}
  }
  return null;
}

app.get('/api/presence', (req, res) => {
  const vid = clean(req.query.id, 40).replace(/[^\w-]/g, '') || crypto.randomBytes(6).toString('hex');
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no' // tell nginx not to buffer
  });
  res.write('retry: 4000\n\n');

  clients.add(res);
  const before = visitors.size;
  const isNew = !visitors.has(vid);
  visitors.set(vid, (visitors.get(vid) || 0) + 1);
  if (isNew) {
    const cc = countryOf(req);
    if (cc) {
      visitorCountry.set(vid, cc);
      const now = Date.now();
      if (now - (lastCounted.get(vid) || 0) > 30 * 60e3) {   // one visit per browser per 30 min
        lastCounted.set(vid, now);
        store.countries[cc] = (store.countries[cc] || 0) + 1;
        saveSoon();
      }
    }
  }
  res.write(`event: hello\ndata: ${JSON.stringify({ online: onlineCount(), waves: store.waves })}\n\n`);
  if (visitors.size !== before) broadcast('presence', { online: onlineCount() });

  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) {} }, 25000);
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(res);
    const n = (visitors.get(vid) || 1) - 1;
    if (n <= 0) { visitors.delete(vid); visitorCountry.delete(vid); broadcast('presence', { online: onlineCount() }); }
    else visitors.set(vid, n);
  });
});
setInterval(() => {
  const cut = Date.now() - 2 * 3600e3;
  for (const [k, t] of lastCounted) if (t < cut && !visitors.has(k)) lastCounted.delete(k);
}, 30 * 60e3).unref();

// visits per country + which countries have someone online right now
app.get('/api/countries', (_req, res) => {
  const online = {};
  for (const cc of visitorCountry.values()) online[cc] = (online[cc] || 0) + 1;
  const codes = new Set([...Object.keys(store.countries), ...Object.keys(online)]);
  const list = [...codes].map((code) => ({ code, count: store.countries[code] || 0, online: online[code] || 0 }))
    .sort((a, b) => b.count - a.count);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, total: list.reduce((n, c) => n + c.count, 0), countries: list });
});

app.get('/api/online', (_req, res) => res.json({ online: onlineCount() }));

// ───────────────────────── wave counter ─────────────────────────
app.get('/api/wave', (_req, res) => res.json({ waves: store.waves }));
app.post('/api/wave', limit('wave', 5, 60e3), (_req, res) => {
  store.waves += 1;
  saveSoon();
  broadcast('wave', { waves: store.waves });
  res.json({ ok: true, waves: store.waves });
});

// ───────────────────────── guestbook (moderated) ─────────────────────────
// New entries start as pending (approved:false) and are hidden until you approve
// them from the link in the notification email. Older entries without the flag stay visible.
const isApproved = (e) => e.approved !== false;
const publicEntry = (e) => ({ id: e.id, name: e.name, message: e.message, at: e.at });

// signed links so only the email recipient can approve/delete (key = ADMIN_TOKEN)
const sign = (id, action) =>
  crypto.createHmac('sha256', ADMIN_TOKEN).update(id + ':' + action).digest('hex').slice(0, 32);
const validSig = (id, action, sig) => {
  if (!ADMIN_TOKEN || !/^(approve|delete)$/.test(action)) return false;
  const want = sign(id, action);
  const got = String(sig || '');
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
};
const modLink = (id, action) => `${SITE_URL}/api/guestbook/moderate?id=${id}&action=${action}&sig=${sign(id, action)}`;

app.get('/api/guestbook', (req, res) => {
  const n = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
  const visible = store.guestbook.filter(isApproved);
  res.json({ ok: true, total: visible.length, entries: visible.slice(-n).reverse().map(publicEntry) });
});

app.post('/api/guestbook', limit('gb', 2, 10 * 60e3), (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true, pending: true }); // honeypot: pretend success to bots
  const name = clean(b.name, 40);
  const message = clean(b.message, 280);
  if (!name || !message) return res.status(400).json({ ok: false, error: 'Please add your name and a message.' });
  if (/https?:\/\/|www\./i.test(message)) return res.status(400).json({ ok: false, error: 'Links are not allowed in the guestbook.' });

  const entry = { id: crypto.randomBytes(6).toString('hex'), name, message, at: new Date().toISOString(), approved: false };
  store.guestbook.push(entry);
  if (store.guestbook.length > 500) store.guestbook.splice(0, store.guestbook.length - 500);
  saveSoon();

  if (transporter && ADMIN_TOKEN) {
    const approve = modLink(entry.id, 'approve');
    const del = modLink(entry.id, 'delete');
    const btn = (href, label, bg) => `<a href="${href}" style="display:inline-block;padding:12px 22px;margin:0 8px 8px 0;border-radius:8px;background:${bg};color:#fff;text-decoration:none;font-weight:bold;font-family:Arial,sans-serif">${label}</a>`;
    sendMail({
      subject: `Guestbook (needs approval): ${name}`,
      text: `${name} wrote in your guestbook:\n\n${message}\n\nAPPROVE: ${approve}\n\nDELETE: ${del}\n`,
      html: `<p><b>${esc(name)}</b> wrote in your guestbook (hidden until you approve):</p>` +
            `<blockquote style="border-left:3px solid #ccc;margin:0 0 16px;padding:4px 14px">${esc(message).replace(/\n/g, '<br>')}</blockquote>` +
            btn(approve, 'Approve', '#1a9d6c') + btn(del, 'Delete', '#d64545')
    }).catch((e) => console.error('guestbook mail failed:', e.message));
  } else {
    console.warn('Guestbook entry is pending but cannot be emailed (mail or ADMIN_TOKEN missing).');
  }
  res.json({ ok: true, pending: true, message: 'Thanks! Your note will appear once it has been approved.' });
});

// Review page. GET only shows a confirm button (mail scanners that prefetch links can't change anything).
const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{font-family:Arial,sans-serif;background:#0e1526;color:#e9ecf6;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:16px}
.c{background:#162038;border-radius:14px;padding:26px;max-width:460px;width:100%}h1{font-size:18px;margin:0 0 14px}
blockquote{margin:0 0 18px;padding:8px 14px;border-left:3px solid #f2a93b;background:#0e1526;border-radius:6px;overflow-wrap:anywhere;white-space:pre-wrap}
button{width:100%;padding:14px;border:0;border-radius:10px;color:#fff;font-size:16px;font-weight:bold}.a{background:#1a9d6c}.d{background:#d64545}p{margin:0}</style></head><body><div class="c">${body}</div></body></html>`;

app.get('/api/guestbook/moderate', (req, res) => {
  const id = clean(req.query.id, 20), action = clean(req.query.action, 10), sig = clean(req.query.sig, 64);
  res.setHeader('Cache-Control', 'no-store');
  if (!validSig(id, action, sig)) return res.status(403).send(page('Invalid link', '<h1>Invalid or expired link</h1>'));
  const e = store.guestbook.find((x) => x.id === id);
  if (!e) return res.send(page('Not found', '<h1>This entry no longer exists</h1><p>It was already deleted.</p>'));
  const isDel = action === 'delete';
  if (!isDel && isApproved(e)) return res.send(page('Approved', '<h1>Already approved ✓</h1><p>It is visible on the site.</p>'));
  res.send(page('Moderate guestbook',
    `<h1>${isDel ? 'Delete' : 'Approve'} this entry?</h1><p><b>${esc(e.name)}</b></p><blockquote>${esc(e.message)}</blockquote>` +
    `<form method="post" action="${SITE_URL}/api/guestbook/moderate"><input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="action" value="${esc(action)}"><input type="hidden" name="sig" value="${esc(sig)}">` +
    `<button class="${isDel ? 'd' : 'a'}" type="submit">${isDel ? 'Yes, delete it' : 'Yes, approve it'}</button></form>`));
});

app.post('/api/guestbook/moderate', (req, res) => {
  const id = clean(req.body.id, 20), action = clean(req.body.action, 10), sig = clean(req.body.sig, 64);
  res.setHeader('Cache-Control', 'no-store');
  if (!validSig(id, action, sig)) return res.status(403).send(page('Invalid link', '<h1>Invalid or expired link</h1>'));
  const i = store.guestbook.findIndex((x) => x.id === id);
  if (i === -1) return res.send(page('Done', '<h1>Already removed ✓</h1>'));
  if (action === 'delete') { store.guestbook.splice(i, 1); saveSoon(); return res.send(page('Deleted', '<h1>Deleted ✓</h1><p>The entry is gone.</p>')); }
  store.guestbook[i].approved = true; saveSoon();
  res.send(page('Approved', '<h1>Approved ✓</h1><p>It is now visible in the guestbook.</p>'));
});

// admin helpers (Bearer ADMIN_TOKEN)
const isAdmin = (req) => {
  const given = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return !!ADMIN_TOKEN && given.length === ADMIN_TOKEN.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(ADMIN_TOKEN));
};
app.get('/api/guestbook/pending', (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ ok: false });
  res.json({ ok: true, entries: store.guestbook.filter((e) => !isApproved(e)) });
});
app.delete('/api/guestbook/:id', (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ ok: false });
  const i = store.guestbook.findIndex((e) => e.id === req.params.id);
  if (i === -1) return res.status(404).json({ ok: false });
  store.guestbook.splice(i, 1);
  saveSoon();
  res.json({ ok: true });
});

// ───────────────────────── contact form -> Gmail ─────────────────────────
app.post('/api/contact', limit('contact', 3, 10 * 60e3), async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true }); // honeypot
  const name = clean(b.name, 80);
  const message = clean(b.message, 2000);
  const email = clean(b.email, 120);
  if (!name || !message) return res.status(400).json({ ok: false, error: 'Name and message are required.' });
  if (email && !isEmail(email)) return res.status(400).json({ ok: false, error: 'That email address looks invalid.' });
  if (!transporter) return res.status(503).json({ ok: false, error: 'Email is not available right now.' });

  try {
    await sendMail({
      subject: `Portfolio enquiry from ${name}`,
      replyTo: email || undefined,
      text: `${message}\n\n— ${name}${email ? ' <' + email + '>' : ''}`,
      html: `<p>${esc(message).replace(/\n/g, '<br>')}</p><hr><p><b>${esc(name)}</b>${email ? ' &lt;' + esc(email) + '&gt;' : ''}<br><span style="color:#888">sent from prahladsingh.in</span></p>`
    });
    res.json({ ok: true });
  } catch (e) {
    console.error('contact mail failed:', e.message);
    res.status(502).json({ ok: false, error: 'Could not send the email right now.' });
  }
});

// ───────────────────────── project likes ─────────────────────────
// One heart per project per visitor is enforced in the browser; the server just counts and rate-limits.
app.get('/api/likes', (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, likes: store.likes }); });
app.post('/api/likes/:slug', limit('like', 30, 60e3), (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(slug)) return res.status(400).json({ ok: false, error: 'bad project' });
  if (!(slug in store.likes) && Object.keys(store.likes).length >= 100) return res.status(400).json({ ok: false, error: 'unknown project' });
  store.likes[slug] = (store.likes[slug] || 0) + 1;
  saveSoon();
  res.json({ ok: true, slug, likes: store.likes[slug] });
});

// ───────────────────────── GitHub achievements ─────────────────────────
// GitHub has no API for achievement badges, so read them from the public profile page. Only badges GitHub really
// shows are returned. Refreshed every 6 hours; if GitHub is unreachable the last good list is kept.
const GH_USER = 'PrahladWebDev';
const GH_PROFILE_URL = process.env.GH_PROFILE_URL || `https://github.com/${GH_USER}`;
const GH_BADGE_TTL = 6 * 3600e3;
const GH_BADGE_RETRY = 15 * 60e3;
let ghBadgeTriedAt = 0;
let ghBadgeJob = null;

function parseGhBadges(html) {
  const found = new Map();
  const re = /<a\b[^>]*\bhref="[^"]*[?&](?:amp;)?achievement=([a-z0-9-]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const [, rawSlug, inner] of html.matchAll(re)) {
    const slug = rawSlug.toLowerCase();
    const name = (/alt="Achievement: ([^"<>]{1,60})"/i.exec(inner) || [])[1];
    const image = (/src="(https:\/\/github\.githubassets\.com\/[\w./-]+)"/i.exec(inner) || [])[1];
    if (!name || !image || found.has(slug)) continue;        // the page lists each badge twice (desktop + mobile)
    const tier = (/>\s*x(\d{1,2})\s*</i.exec(inner) || [])[1];
    found.set(slug, { slug, name, image, tier: tier ? Number(tier) : 1 });
  }
  return [...found.values()].slice(0, 20);
}

function refreshGhBadges() {
  const now = Date.now();
  if (ghBadgeJob) return ghBadgeJob;
  if (now - store.ghBadges.at < GH_BADGE_TTL || now - ghBadgeTriedAt < GH_BADGE_RETRY) return Promise.resolve();
  ghBadgeTriedAt = now;
  ghBadgeJob = (async () => {
    try {
      const r = await fetch(GH_PROFILE_URL, { headers: { 'User-Agent': 'prahladsingh.in portfolio', Accept: 'text/html' }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const items = parseGhBadges(await r.text());
      // Badges aren't lost, so an empty result means the page changed: keep what we have.
      if (!items.length && store.ghBadges.items.length) throw new Error('no badges found on the page');
      store.ghBadges = { at: Date.now(), items };
      saveSoon();
    } catch (e) {
      console.error('github achievements refresh failed:', e.message);
    } finally {
      ghBadgeJob = null;
    }
  })();
  return ghBadgeJob;
}

app.get('/api/github/achievements', async (_req, res) => {
  const job = refreshGhBadges();
  if (!store.ghBadges.items.length) await job;                // first ever load waits; later ones refresh in the background
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({ ok: true, items: store.ghBadges.items });
});

// ───────────────────────── newest from GathaLok and Ansuljhi (About page, "From the journal") ─────────────────────────
// GathaLok has a public API. Ansuljhi has none, so its public list of files is read (newest first).
// Refreshed every 15 minutes in the background. If a site is down, its last good list stays.
const GATHALOK_URL = (process.env.GATHALOK_URL || 'https://gathalok.prahladsingh.in').replace(/\/+$/, '');
const ANSULJHI_URL = (process.env.ANSULJHI_URL || 'https://ansuljhi.prahladsingh.in').replace(/\/+$/, '');
const FEED_EACH = 3;
const FEED_TTL = 15 * 60e3;
const FEED_RETRY = 60e3;
const unHtml = (t) => textOf(t).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
const FEEDS = {
  gathalok: {
    at: 0, triedAt: 0, job: null, items: [],
    async read() {
      const j = JSON.parse(await feedGet(`${GATHALOK_URL}/api/stories?sort=-createdAt&limit=${FEED_EACH}`));
      return (j.data || []).filter((x) => x && x.slug && x.title).map((x) => ({
        title: String(x.title), url: `${GATHALOK_URL}/stories/${encodeURIComponent(x.slug)}`, place: String(x.country || ''),
        // a small copy is enough for the thumbnail (Cloudinary makes it from the address)
        cover: /^https:\/\//.test(x.coverImage?.url || '') ? x.coverImage.url.replace(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(?!c_)/, '$1c_fill,w_228,h_138,q_auto,f_auto/') : '',
      }));
    },
  },
  ansuljhi: {
    at: 0, triedAt: 0, job: null, items: [],
    async read() {
      const html = await feedGet(`${ANSULJHI_URL}/files?sort=newest`), out = [];
      for (const [, slug, row] of html.matchAll(/<a\b[^>]*\bhref="\/file\/([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
        const title = unHtml((/<b>([\s\S]*?)<\/b>/.exec(row) || [])[1]);
        const photo = (/\/media\/[a-f0-9]{16}\.webp/.exec(row) || [])[0];
        if (title) out.push({ title, url: `${ANSULJHI_URL}/file/${slug}`, place: unHtml((/class="where">([^<]*)/.exec(row) || [])[1]), cover: photo ? ANSULJHI_URL + photo : '' });
        if (out.length === FEED_EACH) break;
      }
      return out;
    },
  },
};
async function feedGet(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'prahladsingh.in portfolio' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}
function refreshFeed(name) {
  const f = FEEDS[name], now = Date.now();
  if (f.job) return f.job;
  if (now - f.at < FEED_TTL || now - f.triedAt < FEED_RETRY) return Promise.resolve();
  f.triedAt = now;
  f.job = f.read().then((items) => {
    if (!items.length) throw new Error('nothing found');
    f.items = items; f.at = Date.now();
  }).catch((e) => console.error(`${name} feed failed:`, e.message)).finally(() => { f.job = null; });
  return f.job;
}
app.get('/api/feeds', async (_req, res) => {
  // the first load after a restart waits for the sites, later ones get the saved list at once
  await Promise.all(Object.keys(FEEDS).map((n) => { const job = refreshFeed(n); return FEEDS[n].items.length ? null : job; }));
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({ ok: true, gathalok: FEEDS.gathalok.items, ansuljhi: FEEDS.ansuljhi.items });
});

// ───────────────────────── section popularity + private stats page ─────────────────────────
// Counts how often each section is opened (no IPs, no identifiers). Only you can read it, via /api/stats.
const SECTION_IDS = ['about', 'skills', 'experience', 'projects', 'store', 'github', 'articles', 'education', 'contact'];
const istDay = (offsetDays = 0) => new Date(Date.now() + 19800000 - offsetDays * 864e5).toISOString().slice(0, 10);

app.post('/api/sections/:id', limit('sec', 40, 60e3), (req, res) => {
  const id = String(req.params.id || '');
  if (!SECTION_IDS.includes(id)) return res.status(400).json({ ok: false });
  const rec = store.sections[id] || (store.sections[id] = { total: 0, days: {} });
  rec.total += 1;
  const d = istDay();
  rec.days[d] = (rec.days[d] || 0) + 1;
  const keep = istDay(35);
  for (const k of Object.keys(rec.days)) if (k < keep) delete rec.days[k];
  saveSoon();
  res.json({ ok: true });
});

app.get('/api/stats/data', (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ ok: false });
  const days7 = Array.from({ length: 7 }, (_, i) => istDay(i));
  const sections = SECTION_IDS.map((id) => {
    const r = store.sections[id] || { total: 0, days: {} };
    return { id, total: r.total, today: r.days[istDay()] || 0, week: days7.reduce((n, d) => n + (r.days[d] || 0), 0) };
  }).sort((a, b) => b.week - a.week || b.total - a.total);
  const countries = Object.entries(store.countries).map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count);
  const likes = Object.entries(store.likes).map(([slug, count]) => ({ slug, count })).sort((a, b) => b.count - a.count);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true, online: onlineCount(), waves: store.waves, sections,
    visits: countries.reduce((n, c) => n + c.count, 0), countries: countries.slice(0, 8), likes: likes.slice(0, 8),
    guestbook: { approved: store.guestbook.filter(isApproved).length, pending: store.guestbook.filter((e) => !isApproved(e)).length }
  });
});

app.get('/api/stats', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Portfolio stats</title>
<style>*{box-sizing:border-box}body{margin:0;font-family:system-ui,Arial,sans-serif;background:#0e1526;color:#e9ecf6;padding:20px}
.w{max-width:680px;margin:0 auto}h1{font-size:20px;margin:0 0 4px}.sub{color:#8f9ab8;font-size:13px;margin-bottom:18px}
.card{background:#162038;border-radius:14px;padding:18px;margin-bottom:14px}h2{font-size:12px;letter-spacing:1.5px;color:#8f9ab8;margin:0 0 12px;font-weight:700}
input,button{font:inherit;padding:12px;border-radius:10px;border:0}input{width:100%;background:#0e1526;color:#fff;margin-bottom:10px}
button{background:#f2a93b;color:#14100a;font-weight:700;cursor:pointer;width:100%}
.row{display:grid;grid-template-columns:96px 1fr 76px;gap:10px;align-items:center;margin:9px 0;font-size:14px}
.bar{height:12px;border-radius:99px;background:#0e1526;overflow:hidden}.bar i{display:block;height:100%;background:#f2a93b;border-radius:99px}
.n{text-align:right;color:#cfd6ec;font-variant-numeric:tabular-nums}.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
.k{background:#0e1526;border-radius:12px;padding:12px}.k b{display:block;font-size:22px}.k span{font-size:11px;color:#8f9ab8}
.tip{font-size:13px;color:#cfd6ec;line-height:1.5}.err{color:#ff7b7b;font-size:13px;min-height:1em}</style></head><body><div class="w">
<h1>Portfolio stats</h1><div class="sub">Private. Needs your ADMIN_TOKEN.</div>
<div class="card" id="login"><input id="tok" type="password" placeholder="ADMIN_TOKEN" autocomplete="current-password"><button id="go">Open stats</button><div class="err" id="err"></div></div>
<div id="out" hidden></div></div>
<script>
const $=(i)=>document.getElementById(i);
const nm={about:'About',skills:'Skills',experience:'Experience',projects:'Projects',store:'Web Store',github:'GitHub',education:'Education',contact:'Contact'};
const flag=(c)=>String.fromCodePoint(...[...c].map((x)=>127397+x.charCodeAt(0)));
let rn=null;try{rn=new Intl.DisplayNames(['en'],{type:'region'})}catch(e){}
function el(t,c,x){const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
function bars(card,items,label,val,max){items.forEach((it)=>{const r=el('div','row');r.append(el('span','',label(it)));const b=el('div','bar');const i=el('i');i.style.width=(max?Math.max(2,val(it)/max*100):0)+'%';b.append(i);r.append(b,el('span','n',val(it).toLocaleString('en-IN')));card.append(r)})}
function show(d){const o=$('out');o.textContent='';
 const g=el('div','card');const gr=el('div','grid');
 [[d.online,'online now'],[d.visits,'visits (all time)'],[d.waves,'waves'],[d.guestbook.pending+' / '+d.guestbook.approved,'guestbook pending / live']].forEach(([a,b])=>{const k=el('div','k');k.append(el('b','',String(a)),el('span','',b));gr.append(k)});g.append(gr);o.append(g);
 const s=el('div','card');s.append(el('h2','','SECTIONS OPENED, LAST 7 DAYS (ALL TIME ON THE RIGHT)'));
 const mx=Math.max(1,...d.sections.map((x)=>x.week));
 d.sections.forEach((x)=>{const r=el('div','row');r.append(el('span','',nm[x.id]||x.id));const b=el('div','bar');const i=el('i');i.style.width=Math.max(x.week?2:0,x.week/mx*100)+'%';b.append(i);r.append(b,el('span','n',x.week+' · '+x.total));s.append(r)});
 const top=d.sections.find((x)=>x.id!=='about');if(top&&top.week>0){s.append(el('div','tip','Most opened after About this week: '+(nm[top.id]||top.id)+'. If it is far down the sidebar, consider moving it up.'))}
 o.append(s);
 if(d.countries.length){const c=el('div','card');c.append(el('h2','','TOP COUNTRIES'));bars(c,d.countries,(x)=>flag(x.code)+' '+(rn?rn.of(x.code):x.code),(x)=>x.count,d.countries[0].count);o.append(c)}
 if(d.likes.length){const c=el('div','card');c.append(el('h2','','MOST LIKED PROJECTS'));bars(c,d.likes,(x)=>x.slug,(x)=>x.count,d.likes[0].count);o.append(c)}
 o.hidden=false;$('login').hidden=true}
async function load(t){const r=await fetch('/api/stats/data',{headers:{Authorization:'Bearer '+t},cache:'no-store'});if(!r.ok)throw 0;const d=await r.json();sessionStorage.setItem('ps-stats',t);try{localStorage.setItem('ps-owner','1')}catch(e){}show(d)}
$('go').onclick=()=>load($('tok').value.trim()).catch(()=>{$('err').textContent='Wrong token.'});
$('tok').onkeydown=(e)=>{if(e.key==='Enter')$('go').click()};
const saved=sessionStorage.getItem('ps-stats');if(saved)load(saved).catch(()=>{});
</script></body></html>`);
});

// ───────────────────────── Bug Squash mini-game (scores only, no names) ─────────────────────────
const GAME_MAX = 60;
app.get('/api/game', (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, plays: store.game.plays, best: store.game.best }); });
app.post('/api/game/score', limit('game', 12, 60e3), (req, res) => {
  const score = Math.floor(Number((req.body || {}).score));
  if (!Number.isFinite(score) || score < 0 || score > GAME_MAX) return res.status(400).json({ ok: false });
  const g = store.game;
  while (g.hist.length <= GAME_MAX) g.hist.push(0);
  let below = 0;
  for (let i = 0; i < score; i++) below += g.hist[i];
  const beat = g.plays > 0 ? Math.round((below / g.plays) * 100) : 0;   // % of earlier players this score beat
  g.hist[score] += 1; g.plays += 1; if (score > g.best) g.best = score;
  saveSoon();
  res.json({ ok: true, plays: g.plays, best: g.best, beat });
});


// ───────────────────────── articles: OTP login + publishing ─────────────────────────
// Only ADMIN_EMAIL can sign in. A 6-digit code is mailed to it; a correct code sets an httpOnly session cookie.
// Articles live in data/articles.json, uploaded images in data/uploads/ (served from /api/media/<file>).
const sanitizeHtml = require('sanitize-html');
const ART_FILE = path.join(DATA_DIR, 'articles.json');
const SESS_FILE = path.join(DATA_DIR, 'sessions.json');
const UP_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UP_DIR, { recursive: true });

function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; } }
function writeJson(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}
let articles = readJson(ART_FILE, []);
if (!Array.isArray(articles)) articles = [];
let sessions = readJson(SESS_FILE, {});                         // sha256(token) -> expiry ms
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const SESSION_MS = 7 * 864e5;
function saveSessions() {
  const now = Date.now();
  for (const k of Object.keys(sessions)) if (sessions[k] < now) delete sessions[k];
  try { writeJson(SESS_FILE, sessions); } catch (e) { console.error('sessions save failed', e.message); }
}

const getCookie = (req, name) => {
  const m = String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : '';
};
function isAuthed(req) {
  const t = getCookie(req, 'ps_admin');
  if (!t) return false;
  const exp = sessions[sha(t)];
  return !!exp && exp > Date.now();
}
function requireAdmin(req, res, next) {
  if (!isAuthed(req)) return res.status(401).json({ ok: false, error: 'Please sign in.' });
  if (req.method !== 'GET' && req.get('x-requested-with') !== 'ps') return res.status(403).json({ ok: false, error: 'Bad request.' });
  res.setHeader('Cache-Control', 'no-store');
  next();
}
function setSessionCookie(req, res, token, maxAgeMs) {
  const secure = req.secure || req.get('x-forwarded-proto') === 'https';
  res.setHeader('Set-Cookie', `ps_admin=${token}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAgeMs / 1000)}${secure ? '; Secure' : ''}`);
}

// --- OTP ---
const OTP_FILE = path.join(DATA_DIR, 'otp.json');
let otp = readJson(OTP_FILE, null);   // { hash, exp, tries, sentAt }  one live code at a time; kept on disk so a pm2 restart/deploy doesn't kill it
if (otp && (!otp.hash || otp.exp < Date.now())) otp = null;
function saveOtp() { try { if (otp) writeJson(OTP_FILE, otp); else fs.rmSync(OTP_FILE, { force: true }); } catch (e) { console.error('otp save failed', e.message); } }
app.post('/api/admin/otp/request', limit('otpreq', 5, 15 * 60e3), async (req, res) => {
  const email = clean((req.body || {}).email, 120).toLowerCase();
  // Same answer whether or not the address is right, so nobody can probe which address is the owner's.
  const reply = () => res.json({ ok: true, message: 'If that address is allowed, a code is on its way.' });
  if (!ADMIN_EMAIL || email !== ADMIN_EMAIL) return reply();
  if (!transporter) return res.status(503).json({ ok: false, error: 'Mail is not configured on the server.' });
  if (otp && otp.sentAt && Date.now() - otp.sentAt < 30e3) return reply();    // 30 s between mails
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  otp = { hash: sha('otp:' + code), exp: Date.now() + 10 * 60e3, tries: 0, sentAt: Date.now() };
  saveOtp();
  try {
    await sendMail({
      to: ADMIN_EMAIL,
      subject: `Your sign-in code: ${code}`,
      text: `Your portfolio publishing code is ${code}. It expires in 10 minutes. If you did not ask for it, ignore this email.`,
      html: `<p>Your portfolio publishing code is</p><p style="font:700 28px/1.2 monospace;letter-spacing:6px">${code}</p><p style="color:#888">Expires in 10 minutes. If you did not ask for it, ignore this email.</p>`
    });
  } catch (e) {
    otp = null; saveOtp();
    console.error('otp mail failed:', e.message);
    return res.status(502).json({ ok: false, error: 'Could not send the code right now.' });
  }
  reply();
});

app.post('/api/admin/otp/verify', limit('otpver', 10, 15 * 60e3), (req, res) => {
  const code = clean((req.body || {}).code, 12).replace(/\D/g, '');
  const bad = (why) => { console.warn('otp verify failed:', why); return res.status(401).json({ ok: false, error: 'Wrong or expired code.' }); };
  if (!otp) return bad('no active code (server restarted, already used, or never requested)');
  if (otp.exp < Date.now()) { otp = null; saveOtp(); return bad('expired'); }
  if (code.length !== 6) return bad('not 6 digits');
  otp.tries += 1;
  if (otp.tries > 5) { otp = null; saveOtp(); return bad('too many tries'); }
  saveOtp();
  const a = Buffer.from(sha('otp:' + code)), b = Buffer.from(otp.hash);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return bad('mismatch (likely an older code, a newer one was sent)');
  otp = null; saveOtp();                                         // single use
  const token = crypto.randomBytes(32).toString('hex');
  sessions[sha(token)] = Date.now() + SESSION_MS;
  saveSessions();
  setSessionCookie(req, res, token, SESSION_MS);
  res.json({ ok: true });
});

app.get('/api/admin/me', (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, authed: isAuthed(req) }); });
app.post('/api/admin/logout', (req, res) => {
  const t = getCookie(req, 'ps_admin');
  if (t) { delete sessions[sha(t)]; saveSessions(); }
  setSessionCookie(req, res, '', 0);
  res.json({ ok: true });
});

// --- article helpers ---
const SAFE_URL = /^(https?:\/\/|mailto:|\/api\/media\/)/i;
const MEDIA_RE = /^\/api\/media\/[a-f0-9]{24}\.(jpg|png|webp|gif)$/;
const cleanHtml = (html) => sanitizeHtml(String(html || ''), {
  allowedTags: ['h2', 'h3', 'h4', 'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'a', 'img', 'sub', 'sup'],
  allowedAttributes: {
    a: ['href', 'title'], img: ['src', 'alt', 'width', 'height'],
    pre: ['class'], p: ['class'], h2: ['class'], h3: ['class'], h4: ['class'], li: ['class'], blockquote: ['class']
  },
  allowedClasses: { '*': ['ql-syntax', 'ql-align-center', 'ql-align-right', 'ql-align-justify', 'ql-indent-1', 'ql-indent-2', 'ql-indent-3'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  transformTags: {
    a: (tag, a) => ({ tagName: 'a', attribs: { href: a.href || '', title: a.title || '', target: '_blank', rel: 'noopener noreferrer nofollow' } }),
    img: (tag, a) => ({ tagName: 'img', attribs: { src: a.src || '', alt: a.alt || '', loading: 'lazy' } })
  },
  exclusiveFilter: (f) => f.tag === 'img' && !(MEDIA_RE.test(f.attribs.src || '') || /^https:\/\//.test(f.attribs.src || ''))
    || (f.tag === 'a' && !SAFE_URL.test(f.attribs.href || ''))
});
const textOf = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const slugify = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'article';
function uniqueSlug(base, selfId) {
  let s = base, n = 2;
  while (articles.some((a) => a.slug === s && a.id !== selfId)) s = `${base.slice(0, 54)}-${n++}`;
  return s;
}
const summary = (a) => ({ id: a.id, slug: a.slug, title: a.title, excerpt: a.excerpt, cover: a.cover, tags: a.tags, status: a.status, createdAt: a.createdAt, updatedAt: a.updatedAt, publishedAt: a.publishedAt, readMins: a.readMins, views: store.artViews[a.slug] || 0 });
function saveArticles() { writeJson(ART_FILE, articles); gcUploads(); }
function gcUploads() {                                          // remove uploaded images no article uses (older than 1 h)
  try {
    const used = new Set();
    for (const a of articles) {
      const hay = (a.cover || '') + ' ' + (a.html || '');
      for (const m of hay.matchAll(/\/api\/media\/([a-f0-9]{24}\.(?:jpg|png|webp|gif))/g)) used.add(m[1]);
    }
    for (const f of fs.readdirSync(UP_DIR)) {
      if (used.has(f)) continue;
      const st = fs.statSync(path.join(UP_DIR, f));
      if (Date.now() - st.mtimeMs > 3600e3) fs.unlinkSync(path.join(UP_DIR, f));
    }
  } catch (e) { console.error('gc failed', e.message); }
}

// --- public ---
app.get('/api/articles', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  const list = articles.filter((a) => a.status === 'published')
    .sort((a, b) => b.publishedAt - a.publishedAt).map(summary);
  res.json({ ok: true, articles: list });
});
app.get('/api/articles/:slug', (req, res) => {
  const a = articles.find((x) => x.slug === req.params.slug && x.status === 'published');
  if (!a) return res.status(404).json({ ok: false });
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.json({ ok: true, article: { ...summary(a), html: a.html } });
});
// One view per visitor per article: the visitor is a salted hash of their IP (raw IPs are never stored),
// so reloads / reopening the same article never count twice. The site owner (logged in to /write) is not counted.
const ART_VIEWER_CAP = 50000;
app.post('/api/articles/:slug/view', limit('artview', 60, 60e3), (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const slug = String(req.params.slug || '').toLowerCase();
  const a = articles.find((x) => x.slug === slug && x.status === 'published');
  if (!a) return res.status(404).json({ ok: false });
  const views = () => store.artViews[a.slug] || 0;
  if (isAuthed(req)) return res.json({ ok: true, counted: false, views: views() });
  const key = crypto.createHash('sha256').update('artview:' + (ADMIN_TOKEN || '') + ':' + req.ip + ':' + a.slug).digest('hex').slice(0, 20);
  const seen = store.artViewers[a.slug] || (store.artViewers[a.slug] = []);
  if (seen.includes(key)) return res.json({ ok: true, counted: false, views: views() });
  if (seen.length < ART_VIEWER_CAP) seen.push(key);
  store.artViews[a.slug] = views() + 1;
  saveSoon();
  res.json({ ok: true, counted: true, views: views() });
});
app.get('/api/media/:file', (req, res) => {
  const f = String(req.params.file || '');
  if (!/^[a-f0-9]{24}\.(jpg|png|webp|gif)$/.test(f)) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(path.join(UP_DIR, f), (err) => { if (err && !res.headersSent) res.status(404).end(); });
});

// --- share pages: /articles/<slug> ---
// Link previews (WhatsApp, LinkedIn, X, Slack...) do not run JavaScript, so each article needs real HTML whose <head>
// carries its own title / description / image. nginx sends /articles/<slug> here (see nginx-api.conf.example);
// we take the site's index.html and swap the head tags, then the normal page JS opens the article in the reader.
const INDEX_FILE = path.join(__dirname, '..', 'index.html');
let shell = { mtime: 0, html: '' };
function siteShell() {
  const st = fs.statSync(INDEX_FILE);
  if (st.mtimeMs !== shell.mtime) shell = { mtime: st.mtimeMs, html: fs.readFileSync(INDEX_FILE, 'utf8') };
  return shell.html;
}
const escAttr = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escText = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function setTag(html, attr, key, value) {                          // <meta property="og:title" content="..."> -> new content
  const re = new RegExp(`(<meta\\s+${attr}="${key.replace(/[.:]/g, '\\$&')}"\\s+content=")[^"]*(")`, 'i');
  return re.test(html) ? html.replace(re, (_m, a, b) => a + escAttr(value) + b) : html;
}
function dropTag(html, attr, key) {
  return html.replace(new RegExp(`<meta\\s+${attr}="${key.replace(/[.:]/g, '\\$&')}"\\s+content="[^"]*">\\s*`, 'i'), '');
}
function renderArticlePage(a) {
  const url = `${SITE_URL}/articles/${encodeURIComponent(a.slug)}`;
  const title = `${a.title} | Prahlad Singh`;
  const desc = a.excerpt || textOf(a.html).slice(0, 180);
  const hasCover = MEDIA_RE.test(a.cover || '');
  const image = hasCover ? SITE_URL + a.cover : `${SITE_URL}/Prahlad-og-image.jpg`;
  let h = siteShell();
  h = h.replace(/<title>[^<]*<\/title>/i, `<title>${escText(title)}</title>`);
  h = setTag(h, 'name', 'title', title);
  h = setTag(h, 'name', 'description', desc);
  h = h.replace(/(<link\s+rel="canonical"\s+href=")[^"]*(")/i, (_m, x, y) => x + escAttr(url) + y);
  h = setTag(h, 'property', 'og:type', 'article');
  h = setTag(h, 'property', 'og:url', url);
  h = setTag(h, 'property', 'og:title', a.title);
  h = setTag(h, 'property', 'og:description', desc);
  h = setTag(h, 'property', 'og:image', image);
  h = setTag(h, 'property', 'og:image:secure_url', image);
  h = setTag(h, 'property', 'og:image:alt', hasCover ? a.title : 'Prahlad Singh — Full-Stack Developer portfolio preview');
  if (hasCover) { h = dropTag(h, 'property', 'og:image:width'); h = dropTag(h, 'property', 'og:image:height'); h = dropTag(h, 'property', 'og:image:type'); }
  h = setTag(h, 'name', 'twitter:url', url);
  h = setTag(h, 'name', 'twitter:title', a.title);
  h = setTag(h, 'name', 'twitter:description', desc);
  h = setTag(h, 'name', 'twitter:image', image);
  h = setTag(h, 'name', 'twitter:image:alt', hasCover ? a.title : 'Prahlad Singh — Full-Stack Developer portfolio preview');
  const ld = {
    '@context': 'https://schema.org', '@type': 'Article', headline: a.title, description: desc, image: [image],
    datePublished: new Date(a.publishedAt || a.createdAt).toISOString(), dateModified: new Date(a.updatedAt || a.publishedAt).toISOString(),
    mainEntityOfPage: url, keywords: (a.tags || []).join(', '),
    author: { '@type': 'Person', name: 'Prahlad Singh', url: SITE_URL + '/' }
  };
  const extra = `<meta property="article:published_time" content="${escAttr(new Date(a.publishedAt || a.createdAt).toISOString())}">\n`
    + `<meta property="article:author" content="Prahlad Singh">\n`
    + (a.tags || []).map((t) => `<meta property="article:tag" content="${escAttr(t)}">\n`).join('')
    + `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>\n`;
  h = h.replace('</head>', () => extra + '</head>');
  return h;
}
function sendShell(res, html, status, cache) {
  res.status(status).set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': cache });
  res.send(html);
}
app.get('/articles/:slug', (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase();
  const a = articles.find((x) => x.slug === slug && x.status === 'published');
  try {
    if (!a) {                                                    // unknown / unpublished: still load the site (it shows "not found"), but keep it out of search
      const h = siteShell().replace(/<meta\s+name="robots"\s+content="[^"]*">/i, '<meta name="robots" content="noindex, nofollow">');
      return sendShell(res, h, 404, 'no-cache');
    }
    sendShell(res, renderArticlePage(a), 200, 'public, max-age=60');
  } catch (e) {
    console.error('article page failed', e.message);
    res.status(500).type('text').send('Could not load this page.');
  }
});
// /articles and /articles/ -> the normal site shell. NEVER redirect here: Express treats '/articles/' and '/articles' as the same
// route, so redirecting /articles/ -> /articles loops forever (ERR_TOO_MANY_REDIRECTS). The page JS shows the list.
app.get(['/articles', '/articles/'], (_req, res) => {
  try { sendShell(res, siteShell(), 200, 'no-cache'); }
  catch (e) { console.error('articles shell failed', e.message); res.status(500).type('text').send('Could not load this page.'); }
});

// --- admin ---
app.get('/api/admin/articles', requireAdmin, (_req, res) => {
  res.json({ ok: true, articles: [...articles].sort((a, b) => b.updatedAt - a.updatedAt).map(summary) });
});
app.get('/api/admin/articles/:id', requireAdmin, (req, res) => {
  const a = articles.find((x) => x.id === req.params.id);
  if (!a) return res.status(404).json({ ok: false });
  res.json({ ok: true, article: a });
});
app.post('/api/admin/articles', requireAdmin, express.json({ limit: '2mb' }), (req, res) => {
  const b = req.body || {};
  const title = clean(b.title, 140);
  const html = cleanHtml(b.html);
  const status = b.status === 'published' ? 'published' : 'draft';
  const cover = MEDIA_RE.test(String(b.cover || '')) ? String(b.cover) : '';
  if (!title) return res.status(400).json({ ok: false, error: 'Add a title first.' });
  if (status === 'published' && textOf(html).length < 20) return res.status(400).json({ ok: false, error: 'Write something before publishing.' });
  const tags = (Array.isArray(b.tags) ? b.tags : String(b.tags || '').split(','))
    .map((t) => clean(t, 24).toLowerCase().replace(/[^a-z0-9 +#.-]/g, '').trim()).filter(Boolean).slice(0, 5);
  const plain = textOf(html);
  const excerpt = clean(b.excerpt, 220) || (plain.length > 180 ? plain.slice(0, 177).trimEnd() + '…' : plain);
  const readMins = Math.max(1, Math.round(plain.split(' ').filter(Boolean).length / 200));
  const now = Date.now();
  let a = b.id ? articles.find((x) => x.id === String(b.id)) : null;
  if (b.id && !a) return res.status(404).json({ ok: false, error: 'Article not found.' });
  if (!a) {
    if (articles.length >= 500) return res.status(400).json({ ok: false, error: 'Too many articles.' });
    a = { id: crypto.randomBytes(8).toString('hex'), slug: '', createdAt: now, publishedAt: 0 };
    articles.push(a);
  }
  if (!a.slug || a.status !== 'published') a.slug = uniqueSlug(slugify(title), a.id);   // link stays stable once live
  Object.assign(a, { title, excerpt, cover, tags, html, readMins, status, updatedAt: now });
  if (status === 'published' && !a.publishedAt) a.publishedAt = now;
  if (status === 'draft') a.publishedAt = a.publishedAt || 0;
  try { saveArticles(); } catch (e) { console.error('article save failed', e.message); return res.status(500).json({ ok: false, error: 'Could not save.' }); }
  res.json({ ok: true, article: a });
});
app.delete('/api/admin/articles/:id', requireAdmin, (req, res) => {
  const i = articles.findIndex((x) => x.id === req.params.id);
  if (i < 0) return res.status(404).json({ ok: false });
  const gone = articles[i]; delete store.artViews[gone.slug]; delete store.artViewers[gone.slug]; saveSoon();
  articles.splice(i, 1);
  saveArticles();
  res.json({ ok: true });
});
const IMG_TYPES = { 'image/jpeg': ['jpg', (b) => b[0] === 0xff && b[1] === 0xd8], 'image/png': ['png', (b) => b.slice(1, 4).toString() === 'PNG'],
  'image/webp': ['webp', (b) => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP'], 'image/gif': ['gif', (b) => b.slice(0, 3).toString() === 'GIF'] };
app.post('/api/admin/upload', requireAdmin, express.raw({ type: Object.keys(IMG_TYPES), limit: '6mb' }), (req, res) => {
  const t = String(req.get('content-type') || '').split(';')[0].trim();
  const def = IMG_TYPES[t];
  const buf = req.body;
  if (!def || !Buffer.isBuffer(buf) || buf.length < 100 || !def[1](buf)) return res.status(400).json({ ok: false, error: 'Use a JPG, PNG, WebP or GIF image (max 6 MB).' });
  const name = crypto.randomBytes(12).toString('hex') + '.' + def[0];
  fs.writeFileSync(path.join(UP_DIR, name), buf);
  res.json({ ok: true, url: '/api/media/' + name });
});
setInterval(gcUploads, 6 * 3600e3).unref();
app.use((err, _req, res, next) => {                              // body-parser errors (too large, bad JSON) -> clean JSON
  if (err && (err.type === 'entity.too.large' || err.status === 413)) return res.status(413).json({ ok: false, error: 'That is too large.' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ ok: false, error: 'Bad request.' });
  next(err);
});

app.get('/api/health', (_req, res) => res.json({ ok: true, online: onlineCount(), mail: !!transporter }));

app.use('/api', (_req, res) => res.status(404).json({ ok: false }));

app.listen(PORT, '127.0.0.1', () => { console.log(`Portfolio API on 127.0.0.1:${PORT}`); Object.keys(FEEDS).forEach(refreshFeed); });
