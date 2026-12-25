import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'mdsi.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      event_date TEXT NOT NULL,
      location TEXT NOT NULL,
      format TEXT NOT NULL DEFAULT 'Medtech Fireside',
      tags_json TEXT NOT NULL DEFAULT '[]',
      summary TEXT NOT NULL,
      recap_markdown TEXT NOT NULL,
      takeaways_json TEXT NOT NULL DEFAULT '[]',
      speakers_json TEXT NOT NULL DEFAULT '[]',
      resources_json TEXT NOT NULL DEFAULT '[]',
      luma_url TEXT NOT NULL DEFAULT '',
      linkedin_url TEXT NOT NULL DEFAULT '',
      attendee_count INTEGER NOT NULL DEFAULT 0,
      cover_photo_id INTEGER DEFAULT NULL,
      is_featured INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'draft')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_events_status_date ON events (status, event_date DESC);

    CREATE TABLE IF NOT EXISTS event_photos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      thumb_url TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      alt_text TEXT NOT NULL DEFAULT '',
      width INTEGER NOT NULL DEFAULT 1600,
      height INTEGER NOT NULL DEFAULT 900,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_event_photos_event ON event_photos (event_id, sort_order ASC, id ASC);

    CREATE TABLE IF NOT EXISTS publications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      pub_type TEXT NOT NULL DEFAULT 'Data Report',
      pub_date TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL,
      highlights_json TEXT NOT NULL DEFAULT '[]',
      download_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'coming_soon' CHECK (status IN ('published', 'coming_soon', 'draft')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subscribers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      organization TEXT NOT NULL DEFAULT '',
      opt_in_events INTEGER NOT NULL DEFAULT 0,
      opt_in_research INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK (kind IN ('speaker', 'host', 'topic', 'sponsor')),
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      organization TEXT NOT NULL DEFAULT '',
      role_title TEXT NOT NULL DEFAULT '',
      linkedin_url TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewed', 'archived')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS site_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  seedDefaultSettings();
  seedInitialEventsIfEmpty();
  migrateAug22RealPhotosIfNeeded();
  seedInitialPublicationsIfEmpty();
}

const DEFAULT_SETTINGS = {
  org_short_name: 'MDSI',
  org_full_name: 'Medical Device Safety and Integrity',
  luma_url: 'https://luma.com/mdsi',
  linkedin_url: 'https://www.linkedin.com/company/joinmdsi',
  hero_announcement: 'Upcoming 2027 Medtech Fireside & Monthly Webinars — Request a seat on Luma',
  hero_announcement_url: 'https://luma.com/mdsi',
  location_label: 'Silicon Valley · California Nonprofit'
};

function seedDefaultSettings() {
  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT OR IGNORE INTO site_settings (key, value, updated_at)
    VALUES (?, ?, ?)
  `);
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    insert.run(key, value, now);
  }
}

function seedInitialEventsIfEmpty() {
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM events').get();
  if (row && row.cnt > 0) return;

  const now = new Date().toISOString();

  const insertEvent = db.prepare(`
    INSERT INTO events (
      slug, title, subtitle, event_date, location, format,
      tags_json, summary, recap_markdown, takeaways_json, speakers_json,
      resources_json, luma_url, linkedin_url, attendee_count,
      is_featured, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, ?)
  `);

  const insertPhoto = db.prepare(`
    INSERT INTO event_photos (
      event_id, url, thumb_url, caption, alt_text, width, height, sort_order, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const setCover = db.prepare('UPDATE events SET cover_photo_id = ? WHERE id = ?');

  const seedEvents = [
    {
      slug: 'silicon-valley-medtech-threat-briefing-oct-2026',
      title: 'Silicon Valley Medtech Threat Briefing: ShinyHunters Postmortem',
      subtitle: 'An approval-required, closed-door Medtech Fireside hosted at Google Sunnyvale examining real-world threat actors, initial access, and operational resilience.',
      event_date: '2026-10-29',
      location: 'Sunnyvale, CA · Hosted at Google',
      format: 'Medtech Fireside',
      tags: ['Product Security', 'Regulatory', 'Quality'],
      summary: 'More than sixty medical device product security, regulatory, and quality practitioners convened at Google Sunnyvale for a closed-room, unrecorded Cybersecurity Awareness Month briefing with FBI San Francisco Cyber Branch leadership.',
      recap_markdown: `On Thursday, October 29, 2026, MDSI brought together product security engineers, regulatory affairs directors, and quality leaders at Google Sunnyvale for our Cybersecurity Awareness Month Medtech Fireside.

True to MDSI's operating principles, the evening was approval-required, off the record, and unrecorded—giving practitioners and federal cyber leadership space to discuss threat actor tradecraft, initial access patterns, and incident readiness candidly rather than reciting polished compliance checklists.

Following opening remarks by MDSI President Immanuel Chavoya, guest speaker Scott Hellman (Assistant Special Agent in Charge, Cyber Branch, FBI San Francisco) shared perspective on cybercrime disruption, private-sector engagement, and how medical technology organizations can build practical operational resilience before an incident occurs.

MDSI thanks Google for opening its doors as venue host, Ridge Security for supporting dinner and the room, and the volunteer coordinators who brought the Silicon Valley medtech community together. (All photography shown here is limited to room scenes, networking, and introductory acknowledgments in accordance with our off-the-record policy.)`,
      takeaways: [
        'Closed-room, unrecorded practitioner forums enable honest conversation around initial access, incident response, and cross-functional constraints.',
        'Product security, regulatory reporting, and quality teams benefit from rehearsing escalation paths together long before an active threat lands.',
        'Establishing trusted communication channels with law enforcement and regional cyber resilience partners strengthens enterprise readiness across MedTech Top 100 and startup teams alike.'
      ],
      speakers: [
        { name: 'Scott Hellman', role: 'Assistant Special Agent in Charge, Cyber Branch', org: 'FBI San Francisco' },
        { name: 'Immanuel Chavoya', role: 'Host · President', org: 'MDSI' }
      ],
      resources: [
        { label: 'Upcoming Medtech Fireside Events on Luma', url: 'https://luma.com/mdsi' },
        { label: 'Follow MDSI Community Updates on LinkedIn', url: 'https://www.linkedin.com/company/joinmdsi' }
      ],
      luma_url: 'https://luma.com/mdsi',
      linkedin_url: 'https://www.linkedin.com/company/joinmdsi',
      attendee_count: 65,
      is_featured: 1,
      photos: [
        {
          url: '/seed-media/fireside-2026-10-29/02-packed-room-briefing-full.webp',
          thumb_url: '/seed-media/fireside-2026-10-29/02-packed-room-briefing-thumb.webp',
          caption: 'A full room of Silicon Valley regulatory, quality, and product security practitioners introducing guest speaker Scott Hellman.',
          alt_text: 'Packed auditorium of medtech practitioners listening during the guest speaker introduction at Google Sunnyvale.'
        },
        {
          url: '/seed-media/fireside-2026-10-29/01-opening-keynote-full.webp',
          thumb_url: '/seed-media/fireside-2026-10-29/01-opening-keynote-thumb.webp',
          caption: 'Immanuel Chavoya opening the Silicon Valley Medtech Threat Briefing at Google Sunnyvale.',
          alt_text: 'MDSI President Immanuel Chavoya addressing the room in front of the Silicon Valley Medtech Threat Briefing title screen.'
        },
        {
          url: '/seed-media/fireside-2026-10-29/03-community-acknowledgments-full.webp',
          thumb_url: '/seed-media/fireside-2026-10-29/03-community-acknowledgments-thumb.webp',
          caption: 'Thanking venue host Google, dinner supporter Ridge Security, guest speaker Scott Hellman, and volunteer coordinators.',
          alt_text: 'Evening closing acknowledgments thanking community hosts, supporters, and volunteers.'
        },
        {
          url: '/seed-media/fireside-2026-10-29/04-speaker-spotlight-full.webp',
          thumb_url: '/seed-media/fireside-2026-10-29/04-speaker-spotlight-thumb.webp',
          caption: 'Community remarks on stage alongside the MDSI shield emblem.',
          alt_text: 'Speaker with microphone on stage next to the MDSI shield and ECG emblem.'
        },
        {
          url: '/seed-media/fireside-2026-10-29/05-atrium-arrivals-full.webp',
          thumb_url: '/seed-media/fireside-2026-10-29/05-atrium-arrivals-thumb.webp',
          caption: 'Practitioners arriving and connecting across MedTech Top 100 companies and startups before the briefing.',
          alt_text: 'Medtech security and quality professionals networking in the venue atrium before doors opened.'
        },
        {
          url: '/seed-media/fireside-2026-10-29/06-venue-setup-full.webp',
          thumb_url: '/seed-media/fireside-2026-10-29/06-venue-setup-thumb.webp',
          caption: 'The Google Sunnyvale gathering space prepared ahead of the October 29 Medtech Fireside.',
          alt_text: 'Sunlit auditorium seating prepared for the Silicon Valley Medtech Threat Briefing.'
        },
        {
          url: '/seed-media/fireside-2026-10-29/07-practitioner-networking-full.webp',
          thumb_url: '/seed-media/fireside-2026-10-29/07-practitioner-networking-thumb.webp',
          caption: 'Evening reception conversations spanning embedded product security, clinical quality, and regulatory readiness.',
          alt_text: 'Medtech engineers and leaders conversing around high-top tables during the reception.'
        },
        {
          url: '/seed-media/fireside-2026-10-29/08-evening-reception-full.webp',
          thumb_url: '/seed-media/fireside-2026-10-29/08-evening-reception-thumb.webp',
          caption: 'Cross-functional networking following the closed-door briefing.',
          alt_text: 'Large group of medtech practitioners engaged in discussion after the briefing.'
        },
        {
          url: '/seed-media/fireside-2026-10-29/09-full-auditorium-full.webp',
          thumb_url: '/seed-media/fireside-2026-10-29/09-full-auditorium-thumb.webp',
          caption: 'Audience Q&A and peer discussion during the October 29 Medtech Fireside.',
          alt_text: 'Audience members seated attentively in the Sunnyvale auditorium during the Fireside session.'
        }
      ]
    },
    {
      slug: 'mdsi-inaugural-forum-milpitas-aug-2026',
      title: 'MDSI Inaugural Forum: Cybersecurity, AI & Cross-Functional Handoffs',
      subtitle: 'Our founding Silicon Valley forum in Milpitas bringing regulatory, quality, and product security leaders into one candid room under Chatham House Rule.',
      event_date: '2026-08-22',
      location: 'Milpitas, CA · Hosted by StellarTech',
      format: 'Inaugural Forum',
      tags: ['Regulatory', 'Quality', 'Product Security'],
      summary: 'A fireside conversation across three lenses—Product Security, International Regulatory Affairs, and Quality Assurance—unpacking FDA Section 524B cyber device scope, RTA prevention, AI/PCCP boundaries, and postmarket CVE-to-CAPA handoffs.',
      recap_markdown: `Hosted by StellarTech in Milpitas on August 22, 2026, the MDSI Inaugural Forum launched Medical Device Safety and Integrity around a clear conviction: human harm is the highest level of risk, and patient safety is the calling—not compliance theater.

Held under Chatham House Rule, the panel examined six real-world pressure points where connected medical device teams routinely lose months or introduce risk: determining when a device crosses into Section 524B "cyber device" scope, catching Design History File (DHF) gaps long before premarket filing, distinguishing validated AI tools from AI-enabled device features requiring a Predetermined Change Control Plan (PCCP), governing AI-assisted regulatory drafting, triaging postmarket CVEs against SBOMs and CAPA criteria, and closing recurring handoff gaps between Regulatory, Quality, and Product Security.

Panelists highlighted the stark submission math: while an early FDA Q-Submission takes roughly 90 days, cybersecurity deficiencies have become the leading trigger of Refuse to Accept (RTA) decisions—adding 3 to 6 months of avoidable delay inside FDA's strict 15-business-day acceptance window.`,
      takeaways: [
        'Scope cyber-device status early: a Q-Submission costs ~90 days, whereas a Refuse to Accept (RTA) decision adds 3–6 months of schedule delay.',
        'Treat Section 524B and QMSR alignment as an ongoing engineering-quality loop, tracing threat models directly into Design History File verification.',
        'Clarify AI boundaries early—separating validated internal process tools from device functionality that requires a Predetermined Change Control Plan (PCCP).',
        'Define shared postmarket triggers across Security (SBOM/CVE monitoring), Regulatory (reportability), and Quality (CAPA vs. file note) before a vulnerability lands.'
      ],
      speakers: [
        { name: 'Immanuel Chavoya', role: 'Host & Moderator · Head of Product Security', org: 'J&J MedTech' },
        { name: 'Katie Bessette', role: 'Senior Director, International Regulatory Affairs', org: 'Shockwave Medical (J&J MedTech)' },
        { name: 'George J. Marcel', role: '40+ Years QA Leadership · ASQ Senior Member', org: 'Medical Device, Pharma & High-Tech' }
      ],
      resources: [
        { label: 'FDA Cybersecurity in Medical Devices Final Guidance (Feb 2026)', url: 'https://www.fda.gov/medical-devices/digital-health-center-excellence/cybersecurity' },
        { label: 'RSVP for Upcoming MDSI Gatherings on Luma', url: 'https://luma.com/mdsi' }
      ],
      luma_url: 'https://luma.com/mdsi',
      linkedin_url: 'https://www.linkedin.com/company/joinmdsi',
      attendee_count: 28,
      is_featured: 0,
      photos: AUG22_REAL_PHOTOS
    }
  ];

  for (const ev of seedEvents) {
    const result = insertEvent.run(
      ev.slug,
      ev.title,
      ev.subtitle,
      ev.event_date,
      ev.location,
      ev.format,
      JSON.stringify(ev.tags),
      ev.summary,
      ev.recap_markdown,
      JSON.stringify(ev.takeaways),
      JSON.stringify(ev.speakers),
      JSON.stringify(ev.resources),
      ev.luma_url,
      ev.linkedin_url,
      ev.attendee_count,
      ev.is_featured,
      now,
      now
    );
    const eventId = Number(result.lastInsertRowid);
    let firstPhotoId = null;

    ev.photos.forEach((photo, idx) => {
      const photoRes = insertPhoto.run(
        eventId,
        photo.url,
        photo.thumb_url,
        photo.caption,
        photo.alt_text,
        1600,
        900,
        idx,
        now
      );
      if (idx === 0) firstPhotoId = Number(photoRes.lastInsertRowid);
    });

    if (firstPhotoId) {
      setCover.run(firstPhotoId, eventId);
    }
  }
}

const AUG22_REAL_PHOTOS = [
  {
    url: '/seed-media/forum-2026-08-22/01-inaugural-panel-why-it-matters-full.webp',
    thumb_url: '/seed-media/forum-2026-08-22/01-inaugural-panel-why-it-matters-thumb.webp',
    caption: 'Katie Bessette, George J. Marcel, and Immanuel Chavoya on the inaugural MDSI panel: "A single vulnerability can compromise patient safety, regulatory standing, and commercial viability."',
    alt_text: 'Three medtech leaders seated on the MDSI Inaugural Forum panel in Milpitas under the Why It Matters slide.'
  },
  {
    url: '/seed-media/forum-2026-08-22/02-forum-room-audience-full.webp',
    thumb_url: '/seed-media/forum-2026-08-22/02-forum-room-audience-thumb.webp',
    caption: 'Founding practitioners gathered at StellarTech in Milpitas for the Chatham House Rule fireside discussion.',
    alt_text: 'Audience of medical device practitioners seated in red chairs listening to the three-person panel in Milpitas.'
  },
  {
    url: '/seed-media/forum-2026-08-22/03-inaugural-class-group-full.webp',
    thumb_url: '/seed-media/forum-2026-08-22/03-inaugural-class-group-thumb.webp',
    caption: 'The MDSI Inaugural Class — regulatory, quality, and product security practitioners after the August 22 forum.',
    alt_text: 'Group portrait of the MDSI Inaugural Forum attendees and panelists smiling together.'
  },
  {
    url: '/seed-media/forum-2026-08-22/04-immanuel-george-opening-full.webp',
    thumb_url: '/seed-media/forum-2026-08-22/04-immanuel-george-opening-thumb.webp',
    caption: 'Immanuel Chavoya and George J. Marcel framing cross-functional product security and quality assurance trade-offs.',
    alt_text: 'Immanuel Chavoya speaking with a handheld microphone beside George J. Marcel at the front of the room.'
  },
  {
    url: '/seed-media/forum-2026-08-22/05-panel-dialogue-closeup-full.webp',
    thumb_url: '/seed-media/forum-2026-08-22/05-panel-dialogue-closeup-thumb.webp',
    caption: 'Candid dialogue on where Design History File handoffs and cybersecurity threat models intersect.',
    alt_text: 'George J. Marcel and Immanuel Chavoya seated during the Milpitas fireside Q&A.'
  },
  {
    url: '/seed-media/forum-2026-08-22/06-three-lenses-panel-full.webp',
    thumb_url: '/seed-media/forum-2026-08-22/06-three-lenses-panel-thumb.webp',
    caption: 'Examining AI/SaMD, QMSR, and postmarket CAPA decisions from Regulatory, Quality, and Product Security lenses.',
    alt_text: 'George J. Marcel speaking while Katie Bessette and Immanuel Chavoya listen during the panel.'
  },
  {
    url: '/seed-media/forum-2026-08-22/07-sbom-architecture-panel-full.webp',
    thumb_url: '/seed-media/forum-2026-08-22/07-sbom-architecture-panel-thumb.webp',
    caption: 'Unpacking software bills of materials (SBOMs) and third-party embedded component visibility across connected medical devices.',
    alt_text: 'Panelists discussing embedded software components and SBOM traceability.'
  },
  {
    url: '/seed-media/forum-2026-08-22/08-stellartech-venue-setup-full.webp',
    thumb_url: '/seed-media/forum-2026-08-22/08-stellartech-venue-setup-thumb.webp',
    caption: 'Preparing the forum space at StellarTech in Milpitas ahead of the August 22 Inaugural Forum.',
    alt_text: 'Organizers setting up tables and seating inside the StellarTech venue before attendees arrived.'
  }
];

function migrateAug22RealPhotosIfNeeded() {
  const ev = db.prepare("SELECT id FROM events WHERE slug = 'mdsi-inaugural-forum-milpitas-aug-2026'").get();
  if (!ev) return;
  const placeholder = db
    .prepare("SELECT id FROM event_photos WHERE event_id = ? AND url = '/seed-media/event-panel.jpg'")
    .get(ev.id);
  if (!placeholder) return;

  const now = new Date().toISOString();
  db.prepare('DELETE FROM event_photos WHERE event_id = ?').run(ev.id);
  const insertPhoto = db.prepare(`
    INSERT INTO event_photos (event_id, url, thumb_url, caption, alt_text, width, height, sort_order, created_at)
    VALUES (?, ?, ?, ?, ?, 1600, 900, ?, ?)
  `);
  let firstId = null;
  AUG22_REAL_PHOTOS.forEach((p, idx) => {
    const res = insertPhoto.run(ev.id, p.url, p.thumb_url, p.caption, p.alt_text, idx, now);
    if (idx === 0) firstId = Number(res.lastInsertRowid);
  });
  if (firstId) {
    db.prepare('UPDATE events SET cover_photo_id = ?, updated_at = ? WHERE id = ?').run(firstId, now, ev.id);
  }
}

function seedInitialPublicationsIfEmpty() {
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM publications').get();
  if (row && row.cnt > 0) return;
  const now = new Date().toISOString();

  const insertPub = db.prepare(`
    INSERT INTO publications (
      slug, title, pub_type, pub_date, summary, highlights_json, download_url, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertPub.run(
    'mdsi-medtech-security-data-report-2026',
    'MDSI Medtech Security Data Report (Inaugural Edition)',
    'Annual Data Report',
    'Early 2027',
    'An annual public-record analysis of medical device cybersecurity built strictly from openFDA device recalls, 510(k) clearance lineage, and CISA medical advisories—published with full query transparency and reproducible counting rules.',
    JSON.stringify([
      'Built exclusively on public FDA and CISA regulatory records—zero vendor network spin.',
      'Pairs longitudinal recall and CISA medical advisory trends with clear methodology and "as of" dates.',
      'Currently undergoing multi-reviewer verification prior to board sign-off and open PDF release.'
    ]),
    '',
    'coming_soon',
    now,
    now
  );

  insertPub.run(
    'mdsi-2026-data-brief',
    'MDSI 2026 Data Brief & Methodology Sheet',
    'Data Brief',
    'In Review',
    'A concise one-page reference brief documenting the exact public openFDA and CISA queries, counting rules, and review provenance behind MDSI’s year-in-review figures.',
    JSON.stringify([
      'Separates unique recall events from individual product records so every number is verifiable.',
      'Documents reproducible API queries and peer-review verification steps.'
    ]),
    '',
    'coming_soon',
    now,
    now
  );
}

export function safeJsonParse(str, fallback = []) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

export function getSettings() {
  const rows = db.prepare('SELECT key, value FROM site_settings').all();
  const map = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return map;
}

export function updateSettings(updates) {
  const now = new Date().toISOString();
  const allowedKeys = new Set(Object.keys(DEFAULT_SETTINGS));
  const upsert = db.prepare(`
    INSERT INTO site_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `);
  for (const [key, value] of Object.entries(updates)) {
    if (allowedKeys.has(key) && typeof value === 'string') {
      upsert.run(key, value.trim().slice(0, 500), now);
    }
  }
  return getSettings();
}

export function hydrateEvent(row, photos = []) {
  if (!row) return null;
  const coverPhoto =
    photos.find((p) => p.id === row.cover_photo_id) ||
    photos[0] ||
    null;

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    event_date: row.event_date,
    location: row.location,
    format: row.format,
    tags: safeJsonParse(row.tags_json, []),
    summary: row.summary,
    recap_markdown: row.recap_markdown,
    takeaways: safeJsonParse(row.takeaways_json, []),
    speakers: safeJsonParse(row.speakers_json, []),
    resources: safeJsonParse(row.resources_json, []),
    luma_url: row.luma_url,
    linkedin_url: row.linkedin_url,
    attendee_count: row.attendee_count,
    cover_photo_id: row.cover_photo_id,
    cover_photo: coverPhoto,
    is_featured: Boolean(row.is_featured),
    status: row.status,
    photo_count: photos.length,
    photos,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function listEvents({ includeDrafts = false, tag = '', year = '', q = '' } = {}) {
  const rows = includeDrafts
    ? db.prepare('SELECT * FROM events ORDER BY is_featured DESC, event_date DESC, id DESC').all()
    : db.prepare("SELECT * FROM events WHERE status = 'published' ORDER BY is_featured DESC, event_date DESC, id DESC").all();

  if (rows.length === 0) return [];

  const photosRows = db
    .prepare('SELECT * FROM event_photos ORDER BY sort_order ASC, id ASC')
    .all();

  const photosByEvent = new Map();
  for (const photo of photosRows) {
    if (!photosByEvent.has(photo.event_id)) photosByEvent.set(photo.event_id, []);
    photosByEvent.get(photo.event_id).push(photo);
  }

  let hydrated = rows.map((r) => hydrateEvent(r, photosByEvent.get(r.id) || []));

  if (tag) {
    const tagLower = tag.toLowerCase();
    hydrated = hydrated.filter((e) =>
      e.tags.some((t) => String(t).toLowerCase() === tagLower)
    );
  }
  if (year) {
    hydrated = hydrated.filter((e) => String(e.event_date).startsWith(String(year)));
  }
  if (q) {
    const needle = q.toLowerCase();
    hydrated = hydrated.filter((e) => {
      const haystack = [
        e.title,
        e.subtitle,
        e.location,
        e.format,
        e.summary,
        e.recap_markdown,
        ...e.tags,
        ...e.speakers.map((s) => `${s.name} ${s.org} ${s.role}`)
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }

  return hydrated;
}

export function listPublications({ includeDrafts = false } = {}) {
  const rows = includeDrafts
    ? db.prepare('SELECT * FROM publications ORDER BY id ASC').all()
    : db.prepare("SELECT * FROM publications WHERE status IN ('published', 'coming_soon') ORDER BY id ASC").all();
  return rows.map((r) => ({
    ...r,
    highlights: safeJsonParse(r.highlights_json, [])
  }));
}

export function getEventBySlug(slug, { includeDrafts = false } = {}) {
  const row = includeDrafts
    ? db.prepare('SELECT * FROM events WHERE slug = ?').get(slug)
    : db.prepare("SELECT * FROM events WHERE slug = ? AND status = 'published'").get(slug);
  if (!row) return null;
  const photos = db
    .prepare('SELECT * FROM event_photos WHERE event_id = ? ORDER BY sort_order ASC, id ASC')
    .all(row.id);
  return hydrateEvent(row, photos);
}

export function getEventById(id) {
  const row = db.prepare('SELECT * FROM events WHERE id = ?').get(id);
  if (!row) return null;
  const photos = db
    .prepare('SELECT * FROM event_photos WHERE event_id = ? ORDER BY sort_order ASC, id ASC')
    .all(row.id);
  return hydrateEvent(row, photos);
}

export function slugify(input) {
  return String(input || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72) || `event-${Date.now()}`;
}

export function ensureUniqueSlug(desiredSlug, excludeId = null) {
  const base = slugify(desiredSlug);
  let candidate = base;
  let suffix = 2;
  while (true) {
    const existing = excludeId
      ? db.prepare('SELECT id FROM events WHERE slug = ? AND id != ?').get(candidate, excludeId)
      : db.prepare('SELECT id FROM events WHERE slug = ?').get(candidate);
    if (!existing) return candidate;
    candidate = `${base}-${suffix++}`;
  }
}

export { DATA_DIR };
