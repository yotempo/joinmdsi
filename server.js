import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import {
  db,
  initDatabase,
  getSettings,
  updateSettings,
  listEvents,
  listPublications,
  getEventBySlug,
  getEventById,
  ensureUniqueSlug,
  slugify
} from './src/db.js';
import {
  checkLoginRateLimit,
  resetLoginRateLimit,
  verifyAdminCredentials,
  createSessionToken,
  setSessionCookie,
  clearSessionCookie,
  getAdminFromRequest,
  requireAdmin
} from './src/auth.js';
import {
  UPLOADS_DIR,
  photoUpload,
  processAndStorePhoto,
  deleteStoredPhotoFiles
} from './src/media.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

initDatabase();

const app = express();
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');

if (process.env.TRUST_PROXY === '1' || process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'self'"]
      }
    },
    crossOriginResourcePolicy: { policy: 'same-origin' }
  })
);
app.use(compression());
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));

// Static uploaded photos (immutable cache since filenames are UUIDs)
app.use(
  '/uploads',
  express.static(UPLOADS_DIR, {
    maxAge: '365d',
    immutable: true,
    fallthrough: false
  })
);

// Public static assets
app.use(
  express.static(PUBLIC_DIR, {
    extensions: ['html'],
    maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0
  })
);

// Lightweight rate limit for public forms
const formHits = new Map();
function checkFormRate(ip) {
  const now = Date.now();
  const entry = formHits.get(ip);
  if (!entry || now > entry.resetAt) {
    formHits.set(ip, { count: 1, resetAt: now + 60 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 12) return false;
  entry.count += 1;
  return true;
}

function sanitizeUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function sanitizeStringArray(arr, maxItems = 20, maxLen = 400) {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((x) => String(x || '').trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function sanitizeSpeakers(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((s) => ({
      name: String(s?.name || '').trim().slice(0, 120),
      role: String(s?.role || '').trim().slice(0, 160),
      org: String(s?.org || '').trim().slice(0, 160)
    }))
    .filter((s) => s.name)
    .slice(0, 20);
}

function sanitizeResources(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((r) => ({
      label: String(r?.label || '').trim().slice(0, 160),
      url: sanitizeUrl(r?.url)
    }))
    .filter((r) => r.label && r.url)
    .slice(0, 20);
}

// ---------------- PUBLIC API ----------------

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'mdsi-web', timestamp: new Date().toISOString() });
});

app.get('/api/public/bootstrap', (_req, res) => {
  const settings = getSettings();
  const events = listEvents({ includeDrafts: false });
  const publications = listPublications({ includeDrafts: false });
  const years = [...new Set(events.map((e) => String(e.event_date).slice(0, 4)).filter(Boolean))].sort(
    (a, b) => b.localeCompare(a)
  );
  const tags = [...new Set(events.flatMap((e) => e.tags))].sort();
  const totalPhotos = events.reduce((acc, e) => acc + e.photo_count, 0);

  res.json({
    settings,
    events,
    publications,
    facets: { years, tags },
    stats: {
      event_count: events.length,
      photo_count: totalPhotos
    }
  });
});

app.get('/api/events', (req, res) => {
  const { tag = '', year = '', q = '' } = req.query;
  const events = listEvents({
    includeDrafts: false,
    tag: String(tag),
    year: String(year),
    q: String(q)
  });
  res.json({ events });
});

app.get('/api/events/:slug', (req, res) => {
  const event = getEventBySlug(req.params.slug, { includeDrafts: false });
  if (!event) return res.status(404).json({ error: 'Event not found' });
  res.json({ event });
});

// Privacy-first email updates signup (separate unticked opt-ins per MDSI privacy plan)
app.post('/api/subscribers', (req, res) => {
  if (req.body?.website_hp) return res.status(201).json({ ok: true });
  if (!checkFormRate(req.ip || 'unknown')) {
    return res.status(429).json({ error: 'Too many requests. Please try again later.' });
  }

  const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
  const name = String(req.body?.name || '').trim().slice(0, 120);
  const organization = String(req.body?.organization || '').trim().slice(0, 160);
  const opt_in_events = req.body?.opt_in_events ? 1 : 0;
  const opt_in_research = req.body?.opt_in_research ? 1 : 0;

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  if (!opt_in_events && !opt_in_research) {
    return res.status(400).json({ error: 'Please select at least one update preference (Events or Research).' });
  }

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO subscribers (email, name, organization, opt_in_events, opt_in_research, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET
      name = CASE WHEN excluded.name != '' THEN excluded.name ELSE subscribers.name END,
      organization = CASE WHEN excluded.organization != '' THEN excluded.organization ELSE subscribers.organization END,
      opt_in_events = MAX(subscribers.opt_in_events, excluded.opt_in_events),
      opt_in_research = MAX(subscribers.opt_in_research, excluded.opt_in_research),
      updated_at = excluded.updated_at
  `).run(email, name, organization, opt_in_events, opt_in_research, now, now);

  res.status(201).json({ ok: true });
});

app.post('/api/submissions', (req, res) => {
  if (req.body?.website_hp) {
    return res.status(201).json({ ok: true });
  }
  if (!checkFormRate(req.ip || 'unknown')) {
    return res.status(429).json({ error: 'Too many submissions. Please try again later.' });
  }

  const kind = ['speaker', 'host', 'topic', 'sponsor'].includes(req.body?.kind) ? req.body.kind : 'speaker';
  const name = String(req.body?.name || '').trim().slice(0, 120);
  const email = String(req.body?.email || '').trim().slice(0, 160);
  const organization = String(req.body?.organization || '').trim().slice(0, 160);
  const role_title = String(req.body?.role_title || '').trim().slice(0, 160);
  const linkedin_url = sanitizeUrl(req.body?.linkedin_url);
  const message = String(req.body?.message || '').trim().slice(0, 2500);

  if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.length < 10) {
    return res.status(400).json({
      error: 'Please provide your name, a valid email address, and a brief description (at least 10 characters).'
    });
  }

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT INTO submissions (kind, name, email, organization, role_title, linkedin_url, message, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'new', ?)`
    )
    .run(kind, name, email, organization, role_title, linkedin_url, message, now);

  res.status(201).json({ ok: true, id: Number(result.lastInsertRowid) });
});

// ---------------- ADMIN AUTH ----------------

app.get('/api/admin/me', (req, res) => {
  const session = getAdminFromRequest(req);
  if (!session) return res.json({ authenticated: false });
  res.json({ authenticated: true, username: session.username });
});

app.post('/api/admin/login', (req, res) => {
  const ip = req.ip || 'unknown';
  const rate = checkLoginRateLimit(ip);
  if (!rate.allowed) {
    return res.status(429).json({
      error: `Too many sign-in attempts. Please wait ${rate.retryAfterSec} seconds.`
    });
  }

  const username = String(req.body?.username || '');
  const password = String(req.body?.password || '');

  if (!verifyAdminCredentials(username, password)) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }

  resetLoginRateLimit(ip);
  const token = createSessionToken(username.trim());
  setSessionCookie(res, token, req);
  res.json({ authenticated: true, username: username.trim() });
});

app.post('/api/admin/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

// ---------------- ADMIN WORKSPACE DATA ----------------

app.get('/api/admin/events', requireAdmin, (_req, res) => {
  const events = listEvents({ includeDrafts: true });
  const publications = listPublications({ includeDrafts: true });
  const settings = getSettings();
  const submissions = db
    .prepare('SELECT * FROM submissions ORDER BY created_at DESC LIMIT 100')
    .all();
  const subscribers = db
    .prepare('SELECT * FROM subscribers ORDER BY created_at DESC LIMIT 500')
    .all();
  res.json({ events, publications, settings, submissions, subscribers });
});

app.post('/api/admin/events', requireAdmin, (req, res) => {
  const body = req.body || {};
  const title = String(body.title || '').trim().slice(0, 200);
  const subtitle = String(body.subtitle || '').trim().slice(0, 320);
  const event_date = String(body.event_date || '').trim();
  const location = String(body.location || '').trim().slice(0, 140);
  const format = String(body.format || 'Medtech Fireside').trim().slice(0, 80);
  const summary = String(body.summary || '').trim().slice(0, 1200);
  const recap_markdown = String(body.recap_markdown || '').trim().slice(0, 20000);

  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(event_date) || !location || !summary) {
    return res.status(400).json({
      error: 'Title, valid date (YYYY-MM-DD), location, and summary are required.'
    });
  }

  const slug = ensureUniqueSlug(body.slug || title);
  const tags = sanitizeStringArray(body.tags, 8, 48);
  const takeaways = sanitizeStringArray(body.takeaways, 15, 500);
  const speakers = sanitizeSpeakers(body.speakers);
  const resources = sanitizeResources(body.resources);
  const luma_url = sanitizeUrl(body.luma_url);
  const linkedin_url = sanitizeUrl(body.linkedin_url);
  const attendee_count = Math.max(0, Math.min(100000, Number.parseInt(body.attendee_count, 10) || 0));
  const is_featured = body.is_featured ? 1 : 0;
  const status = body.status === 'draft' ? 'draft' : 'published';
  const now = new Date().toISOString();

  if (is_featured) {
    db.prepare('UPDATE events SET is_featured = 0').run();
  }

  const result = db
    .prepare(
      `INSERT INTO events (
        slug, title, subtitle, event_date, location, format,
        tags_json, summary, recap_markdown, takeaways_json, speakers_json,
        resources_json, luma_url, linkedin_url, attendee_count,
        is_featured, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      slug,
      title,
      subtitle,
      event_date,
      location,
      format,
      JSON.stringify(tags),
      summary,
      recap_markdown || summary,
      JSON.stringify(takeaways),
      JSON.stringify(speakers),
      JSON.stringify(resources),
      luma_url,
      linkedin_url,
      attendee_count,
      is_featured,
      status,
      now,
      now
    );

  res.status(201).json({ event: getEventById(Number(result.lastInsertRowid)) });
});

app.put('/api/admin/events/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const existing = getEventById(id);
  if (!existing) return res.status(404).json({ error: 'Event not found' });

  const body = req.body || {};
  const title = String(body.title ?? existing.title).trim().slice(0, 200);
  const subtitle = String(body.subtitle ?? existing.subtitle).trim().slice(0, 320);
  const event_date = String(body.event_date ?? existing.event_date).trim();
  const location = String(body.location ?? existing.location).trim().slice(0, 140);
  const format = String(body.format ?? existing.format).trim().slice(0, 80);
  const summary = String(body.summary ?? existing.summary).trim().slice(0, 1200);
  const recap_markdown = String(body.recap_markdown ?? existing.recap_markdown).trim().slice(0, 20000);

  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(event_date) || !location || !summary) {
    return res.status(400).json({
      error: 'Title, valid date (YYYY-MM-DD), location, and summary are required.'
    });
  }

  const slug = body.slug ? ensureUniqueSlug(body.slug, id) : existing.slug;
  const tags = body.tags !== undefined ? sanitizeStringArray(body.tags, 8, 48) : existing.tags;
  const takeaways = body.takeaways !== undefined ? sanitizeStringArray(body.takeaways, 15, 500) : existing.takeaways;
  const speakers = body.speakers !== undefined ? sanitizeSpeakers(body.speakers) : existing.speakers;
  const resources = body.resources !== undefined ? sanitizeResources(body.resources) : existing.resources;
  const luma_url = body.luma_url !== undefined ? sanitizeUrl(body.luma_url) : existing.luma_url;
  const linkedin_url = body.linkedin_url !== undefined ? sanitizeUrl(body.linkedin_url) : existing.linkedin_url;
  const attendee_count =
    body.attendee_count !== undefined
      ? Math.max(0, Math.min(100000, Number.parseInt(body.attendee_count, 10) || 0))
      : existing.attendee_count;
  const is_featured = body.is_featured !== undefined ? (body.is_featured ? 1 : 0) : existing.is_featured ? 1 : 0;
  const status = body.status === 'draft' ? 'draft' : 'published';
  const now = new Date().toISOString();

  if (is_featured) {
    db.prepare('UPDATE events SET is_featured = 0 WHERE id != ?').run(id);
  }

  db.prepare(
    `UPDATE events SET
      slug = ?, title = ?, subtitle = ?, event_date = ?, location = ?, format = ?,
      tags_json = ?, summary = ?, recap_markdown = ?, takeaways_json = ?, speakers_json = ?,
      resources_json = ?, luma_url = ?, linkedin_url = ?, attendee_count = ?,
      is_featured = ?, status = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    slug,
    title,
    subtitle,
    event_date,
    location,
    format,
    JSON.stringify(tags),
    summary,
    recap_markdown || summary,
    JSON.stringify(takeaways),
    JSON.stringify(speakers),
    JSON.stringify(resources),
    luma_url,
    linkedin_url,
    attendee_count,
    is_featured,
    status,
    now,
    id
  );

  res.json({ event: getEventById(id) });
});

app.delete('/api/admin/events/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const existing = getEventById(id);
  if (!existing) return res.status(404).json({ error: 'Event not found' });

  db.prepare('DELETE FROM events WHERE id = ?').run(id);
  await Promise.all(existing.photos.map((p) => deleteStoredPhotoFiles(p)));
  res.json({ ok: true });
});

app.post('/api/admin/events/:id/photos', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const event = getEventById(id);
  if (!event) return res.status(404).json({ error: 'Event not found' });

  photoUpload.array('photos', 20)(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Upload failed' });
    }
    const files = req.files || [];
    if (files.length === 0) {
      return res.status(400).json({ error: 'No image files provided.' });
    }

    const editorialEnhance = req.body?.enhance !== 'false';
    const captions = Array.isArray(req.body?.captions)
      ? req.body.captions
      : req.body?.captions
        ? [req.body.captions]
        : [];

    const maxOrderRow = db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM event_photos WHERE event_id = ?')
      .get(id);
    let nextOrder = (maxOrderRow?.max_order ?? -1) + 1;

    const insertPhoto = db.prepare(`
      INSERT INTO event_photos (event_id, url, thumb_url, caption, alt_text, width, height, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const added = [];
    const now = new Date().toISOString();

    try {
      for (let i = 0; i < files.length; i++) {
        const processed = await processAndStorePhoto(files[i].buffer, { editorialEnhance });
        const caption = String(captions[i] || '').trim().slice(0, 400);
        const alt = caption || `${event.title} — event photograph`;
        const info = insertPhoto.run(
          id,
          processed.url,
          processed.thumb_url,
          caption,
          alt,
          processed.width,
          processed.height,
          nextOrder++,
          now
        );
        added.push(Number(info.lastInsertRowid));
      }

      if (!event.cover_photo_id && added.length > 0) {
        db.prepare('UPDATE events SET cover_photo_id = ?, updated_at = ? WHERE id = ?').run(
          added[0],
          now,
          id
        );
      }

      res.status(201).json({ event: getEventById(id) });
    } catch (procErr) {
      console.error('[media] Image processing failed:', procErr);
      res.status(400).json({ error: 'One or more files could not be processed as valid images.' });
    }
  });
});

app.patch('/api/admin/photos/:photoId', requireAdmin, (req, res) => {
  const photoId = Number(req.params.photoId);
  const photo = db.prepare('SELECT * FROM event_photos WHERE id = ?').get(photoId);
  if (!photo) return res.status(404).json({ error: 'Photo not found' });

  const caption =
    req.body?.caption !== undefined
      ? String(req.body.caption).trim().slice(0, 400)
      : photo.caption;
  const alt_text =
    req.body?.alt_text !== undefined
      ? String(req.body.alt_text).trim().slice(0, 300)
      : caption || photo.alt_text;
  const sort_order =
    req.body?.sort_order !== undefined
      ? Number.parseInt(req.body.sort_order, 10) || 0
      : photo.sort_order;

  db.prepare(
    'UPDATE event_photos SET caption = ?, alt_text = ?, sort_order = ? WHERE id = ?'
  ).run(caption, alt_text, sort_order, photoId);

  res.json({ event: getEventById(photo.event_id) });
});

app.post('/api/admin/events/:id/cover/:photoId', requireAdmin, (req, res) => {
  const eventId = Number(req.params.id);
  const photoId = Number(req.params.photoId);
  const photo = db
    .prepare('SELECT id FROM event_photos WHERE id = ? AND event_id = ?')
    .get(photoId, eventId);
  if (!photo) return res.status(404).json({ error: 'Photo not found for this event' });

  db.prepare('UPDATE events SET cover_photo_id = ?, updated_at = ? WHERE id = ?').run(
    photoId,
    new Date().toISOString(),
    eventId
  );
  res.json({ event: getEventById(eventId) });
});

app.delete('/api/admin/photos/:photoId', requireAdmin, async (req, res) => {
  const photoId = Number(req.params.photoId);
  const photo = db.prepare('SELECT * FROM event_photos WHERE id = ?').get(photoId);
  if (!photo) return res.status(404).json({ error: 'Photo not found' });

  db.prepare('DELETE FROM event_photos WHERE id = ?').run(photoId);

  const eventRow = db.prepare('SELECT cover_photo_id FROM events WHERE id = ?').get(photo.event_id);
  if (eventRow && eventRow.cover_photo_id === photoId) {
    const nextPhoto = db
      .prepare('SELECT id FROM event_photos WHERE event_id = ? ORDER BY sort_order ASC, id ASC LIMIT 1')
      .get(photo.event_id);
    db.prepare('UPDATE events SET cover_photo_id = ?, updated_at = ? WHERE id = ?').run(
      nextPhoto ? nextPhoto.id : null,
      new Date().toISOString(),
      photo.event_id
    );
  }

  await deleteStoredPhotoFiles(photo);
  res.json({ event: getEventById(photo.event_id) });
});

// ---------------- ADMIN PUBLICATIONS, SUBSCRIBERS, SUBMISSIONS & SETTINGS ----------------

app.post('/api/admin/publications', requireAdmin, (req, res) => {
  const body = req.body || {};
  const title = String(body.title || '').trim().slice(0, 200);
  const summary = String(body.summary || '').trim().slice(0, 1200);
  if (!title || !summary) return res.status(400).json({ error: 'Title and summary are required.' });

  const slug = slugify(body.slug || title) + '-' + Date.now().toString(36);
  const pub_type = String(body.pub_type || 'Data Report').trim().slice(0, 60);
  const pub_date = String(body.pub_date || '').trim().slice(0, 40);
  const highlights = sanitizeStringArray(body.highlights, 8, 300);
  const download_url = sanitizeUrl(body.download_url);
  const status = ['published', 'coming_soon', 'draft'].includes(body.status) ? body.status : 'draft';
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO publications (slug, title, pub_type, pub_date, summary, highlights_json, download_url, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(slug, title, pub_type, pub_date, summary, JSON.stringify(highlights), download_url, status, now, now);

  res.status(201).json({ publications: listPublications({ includeDrafts: true }) });
});

app.put('/api/admin/publications/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM publications WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Publication not found' });

  const body = req.body || {};
  const title = String(body.title ?? existing.title).trim().slice(0, 200);
  const pub_type = String(body.pub_type ?? existing.pub_type).trim().slice(0, 60);
  const pub_date = String(body.pub_date ?? existing.pub_date).trim().slice(0, 40);
  const summary = String(body.summary ?? existing.summary).trim().slice(0, 1200);
  const highlights = body.highlights !== undefined ? JSON.stringify(sanitizeStringArray(body.highlights, 8, 300)) : existing.highlights_json;
  const download_url = body.download_url !== undefined ? sanitizeUrl(body.download_url) : existing.download_url;
  const status = ['published', 'coming_soon', 'draft'].includes(body.status) ? body.status : existing.status;

  db.prepare(`
    UPDATE publications SET title = ?, pub_type = ?, pub_date = ?, summary = ?, highlights_json = ?, download_url = ?, status = ?, updated_at = ?
    WHERE id = ?
  `).run(title, pub_type, pub_date, summary, highlights, download_url, status, new Date().toISOString(), id);

  res.json({ publications: listPublications({ includeDrafts: true }) });
});

app.delete('/api/admin/publications/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM publications WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

app.get('/api/admin/subscribers.csv', requireAdmin, (_req, res) => {
  const rows = db.prepare('SELECT email, name, organization, opt_in_events, opt_in_research, created_at FROM subscribers ORDER BY created_at DESC').all();
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [
    'email,name,organization,opt_in_events,opt_in_research,created_at',
    ...rows.map((r) => [r.email, r.name, r.organization, r.opt_in_events ? 'yes' : 'no', r.opt_in_research ? 'yes' : 'no', r.created_at].map(esc).join(','))
  ].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="mdsi-subscribers.csv"');
  res.send(csv);
});

app.delete('/api/admin/subscribers/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM subscribers WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

app.patch('/api/admin/submissions/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const status = ['new', 'reviewed', 'archived'].includes(req.body?.status)
    ? req.body.status
    : 'reviewed';
  db.prepare('UPDATE submissions SET status = ? WHERE id = ?').run(status, id);
  res.json({ ok: true });
});

app.delete('/api/admin/submissions/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM submissions WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

app.put('/api/admin/settings', requireAdmin, (req, res) => {
  const body = req.body || {};
  const cleaned = {};
  if (body.luma_url !== undefined) cleaned.luma_url = sanitizeUrl(body.luma_url) || 'https://luma.com/mdsi';
  if (body.linkedin_url !== undefined) {
    cleaned.linkedin_url = sanitizeUrl(body.linkedin_url) || 'https://www.linkedin.com/company/joinmdsi';
  }
  if (body.hero_announcement !== undefined) cleaned.hero_announcement = String(body.hero_announcement).trim();
  if (body.hero_announcement_url !== undefined) {
    cleaned.hero_announcement_url = sanitizeUrl(body.hero_announcement_url) || 'https://luma.com/mdsi';
  }
  if (body.location_label !== undefined) cleaned.location_label = String(body.location_label).trim();

  const updated = updateSettings(cleaned);
  res.json({ settings: updated });
});

// ---------------- PAGE ROUTES ----------------

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

app.get('/events/:slug', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.get('/', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// Error handler
app.use((err, _req, res, _next) => {
  console.error('[server] Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, HOST, () => {
  console.log(`MDSI web server listening on http://localhost:${PORT}`);
});
