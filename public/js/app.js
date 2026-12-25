/* MDSI — Medical Device Security and Integrity
 * Public Site Application Logic
 * Follows Modern Web Guidance for native <dialog> light-dismiss fallback,
 * accessible :user-invalid ARIA synchronization, and safe DOM rendering.
 */

const state = {
  events: [],
  settings: {},
  filters: { tag: '', year: '', q: '' },
  activeEvent: null,
  lightboxPhotos: [],
  lightboxIndex: 0
};

// ---------------- UTILITIES ----------------

function formatDate(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = String(isoDate).split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs)) {
    if (val === undefined || val === null || val === false) continue;
    if (key === 'className') node.className = val;
    else if (key === 'dataset') Object.assign(node.dataset, val);
    else if (key.startsWith('on') && typeof val === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), val);
    } else if (val === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(val));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return node;
}

// ---------------- NATIVE <dialog> LIGHT-DISMISS FALLBACK ----------------

function initDialogFallbacks() {
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
    });
  }

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e, dialog)) dialog.close();
      });
    }
  }
}

// ---------------- ACCESSIBLE :user-invalid ARIA SYNC ----------------

function initAccessibleFormValidation() {
  const announcer = document.createElement('div');
  announcer.setAttribute('aria-live', 'polite');
  announcer.classList.add('visually-hidden');
  document.body.append(announcer);

  let announceTimer;
  let announcedField;
  const flagged = new WeakSet();
  const announced = new WeakSet();
  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');

  const linkError = (input, shown) => {
    const errorId = input.dataset.error;
    if (!errorId) return;
    const ids = (input.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
    else input.removeAttribute('aria-describedby');
  };

  const announceError = (input) => {
    const errorEl = document.getElementById(input.dataset.error);
    if (!errorEl) return;
    const label = input.labels?.[0] ? `${input.labels[0].textContent.trim()}: ` : '';
    clearTimeout(announceTimer);
    announcer.textContent = '';
    announcedField = input;
    announceTimer = setTimeout(() => {
      announcer.textContent = label + errorEl.textContent.trim();
    }, 450);
  };

  const syncAria = (field, announce = false, forceCheck = false) => {
    if (!field?.matches?.('input, select, textarea')) return;
    const invalid = supportsUserInvalid
      ? field.matches(':user-invalid') || (forceCheck && !field.validity.valid)
      : forceCheck
        ? !field.validity.valid
        : field.classList.contains('user-invalid-fallback') && !field.validity.valid;

    if (!supportsUserInvalid && forceCheck) {
      field.classList.toggle('user-invalid-fallback', !field.validity.valid);
    }

    if (invalid) {
      if (announce && !announced.has(field)) {
        announceError(field);
        announced.add(field);
      }
      field.setAttribute('aria-invalid', 'true');
      linkError(field, true);
      flagged.add(field);
    } else if (flagged.has(field) || field.getAttribute('aria-invalid') !== 'true') {
      field.setAttribute('aria-invalid', 'false');
      field.classList.remove('user-invalid-fallback');
      linkError(field, false);
      flagged.delete(field);
      announced.delete(field);
      if (announcedField === field) {
        clearTimeout(announceTimer);
        announcer.textContent = '';
      }
    }
  };

  document.querySelectorAll('#proposal-form input, #proposal-form select, #proposal-form textarea').forEach((el) => {
    syncAria(el);
  });

  document.addEventListener('blur', (e) => {
    if (!supportsUserInvalid && e.target.matches?.('input, select, textarea')) {
      e.target.classList.toggle('user-invalid-fallback', !e.target.validity.valid);
    }
    syncAria(e.target, true);
  }, true);

  document.addEventListener('input', (e) => {
    if (e.target.hasAttribute?.('aria-invalid')) {
      if (!supportsUserInvalid && e.target.classList.contains('user-invalid-fallback')) {
        e.target.classList.toggle('user-invalid-fallback', !e.target.validity.valid);
      }
      syncAria(e.target);
    }
  });

  return { syncAria };
}

// ---------------- SETTINGS & HERO ----------------

function applySettings(settings, stats) {
  const lumaUrl = settings.luma_url || 'https://luma.com/mdsi';
  const linkedinUrl = settings.linkedin_url || 'https://www.linkedin.com/company/joinmdsi';

  ['nav-luma', 'hero-luma-link', 'community-luma-link', 'footer-luma', 'mobile-luma'].forEach((id) => {
    const a = document.getElementById(id);
    if (a) a.href = lumaUrl;
  });
  ['nav-linkedin', 'hero-linkedin-link', 'community-linkedin-link', 'footer-linkedin', 'mobile-linkedin'].forEach((id) => {
    const a = document.getElementById(id);
    if (a) a.href = linkedinUrl;
  });

  const bar = document.getElementById('announcement-bar');
  const barText = document.getElementById('announcement-text');
  const barLink = document.getElementById('announcement-link');
  if (settings.hero_announcement && bar && barText) {
    barText.textContent = settings.hero_announcement;
    if (barLink) barLink.href = settings.hero_announcement_url || lumaUrl;
    bar.hidden = false;
  } else if (bar) {
    bar.hidden = true;
  }

  const heroStats = document.getElementById('hero-stats-label');
  if (heroStats && stats) {
    const loc = settings.location_label || 'Silicon Valley';
    heroStats.textContent = `${loc} · ${stats.event_count} Archived Gatherings · ${stats.photo_count} Photos`;
  }
}

function renderHeroSpotlight(events) {
  const spotlight = document.getElementById('hero-spotlight');
  if (!spotlight) return;
  const featured = events.find((e) => e.is_featured) || events[0];
  if (!featured) {
    spotlight.hidden = true;
    return;
  }
  spotlight.hidden = false;

  const img = document.getElementById('hero-spotlight-img');
  const meta = document.getElementById('hero-spotlight-meta');
  const title = document.getElementById('hero-spotlight-title');
  const count = document.getElementById('hero-spotlight-count');
  const btn = document.getElementById('hero-spotlight-btn');

  if (featured.cover_photo) {
    img.src = featured.cover_photo.url;
    img.alt = featured.cover_photo.alt_text || featured.title;
  }
  meta.replaceChildren(
    el('span', {}, formatDate(featured.event_date)),
    el('span', {}, featured.location),
    el('span', {}, featured.format)
  );
  title.textContent = featured.title;
  count.textContent = `${featured.photo_count} ${featured.photo_count === 1 ? 'photo' : 'photos'} · Field notes`;
  btn.onclick = () => openEventModal(featured);
}

// ---------------- PAST EVENTS ARCHIVE ----------------

function getFilteredEvents() {
  const { tag, year, q } = state.filters;
  const needle = q.trim().toLowerCase();
  return state.events.filter((e) => {
    if (tag && !e.tags.some((t) => t.toLowerCase() === tag.toLowerCase())) return false;
    if (year && !String(e.event_date).startsWith(year)) return false;
    if (needle) {
      const hay = [
        e.title,
        e.subtitle,
        e.location,
        e.format,
        e.summary,
        e.recap_markdown,
        ...e.tags,
        ...e.speakers.map((s) => `${s.name} ${s.role} ${s.org}`)
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

function photoCountBadge(count) {
  return el('span', { className: 'media-photo-badge' }, `${count} ${count === 1 ? 'Photo' : 'Photos'}`);
}

function renderFeaturedSpread(event) {
  const thumbs = event.photos.slice(0, 3);
  return el(
    'article',
    { className: 'featured-event' },
    el(
      'div',
      {
        className: 'featured-media',
        onClick: () => openEventModal(event)
      },
      event.cover_photo
        ? el('img', {
            src: event.cover_photo.url,
            alt: event.cover_photo.alt_text || event.title,
            width: event.cover_photo.width || 1600,
            height: event.cover_photo.height || 900,
            loading: 'lazy'
          })
        : null,
      photoCountBadge(event.photo_count)
    ),
    el(
      'div',
      { className: 'featured-body' },
      el(
        'div',
        {},
        el(
          'div',
          { className: 'event-meta-row' },
          el('span', { className: 'meta-format' }, event.format),
          el('span', {}, formatDate(event.event_date)),
          el('span', {}, event.location),
          event.attendee_count > 0 ? el('span', {}, `${event.attendee_count} attendees`) : null
        ),
        el('h3', {}, event.title),
        el('p', { className: 'event-summary' }, event.summary),
        el(
          'div',
          { className: 'tag-row' },
          ...event.tags.map((t) => el('span', { className: 'tag-chip' }, t))
        ),
        thumbs.length > 1
          ? el(
              'div',
              { className: 'featured-thumbs', 'aria-label': 'Preview photographs' },
              ...thumbs.map((photo, idx) =>
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'featured-thumb-btn',
                    'aria-label': `Open photo ${idx + 1}: ${photo.caption || event.title}`,
                    onClick: () => openLightbox(event.photos, idx)
                  },
                  el('img', {
                    src: photo.thumb_url || photo.url,
                    alt: photo.alt_text || photo.caption || event.title,
                    width: 480,
                    height: 300,
                    loading: 'lazy'
                  })
                )
              )
            )
          : null
      ),
      el(
        'div',
        { className: 'featured-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            onClick: () => openEventModal(event)
          },
          'Read Recap & Photos →'
        ),
        event.linkedin_url
          ? el(
              'a',
              {
                className: 'btn btn-light-outline btn-sm',
                href: event.linkedin_url,
                target: '_blank',
                rel: 'noopener noreferrer'
              },
              'LinkedIn ↗'
            )
          : null
      )
    )
  );
}

function renderEventCard(event) {
  return el(
    'article',
    { className: 'event-card' },
    el(
      'div',
      {
        className: 'event-card-media',
        onClick: () => openEventModal(event)
      },
      event.cover_photo
        ? el('img', {
            src: event.cover_photo.thumb_url || event.cover_photo.url,
            alt: event.cover_photo.alt_text || event.title,
            width: 800,
            height: 450,
            loading: 'lazy'
          })
        : null,
      photoCountBadge(event.photo_count)
    ),
    el(
      'div',
      { className: 'event-card-body' },
      el(
        'div',
        { className: 'event-meta-row' },
        el('span', { className: 'meta-format' }, event.format),
        el('span', {}, formatDate(event.event_date)),
        el('span', {}, event.location)
      ),
      el('h3', {}, event.title),
      el('p', { className: 'event-summary' }, event.summary),
      el(
        'div',
        { className: 'tag-row' },
        ...event.tags.map((t) => el('span', { className: 'tag-chip' }, t))
      ),
      el(
        'div',
        { className: 'event-card-footer' },
        el(
          'button',
          {
            type: 'button',
            className: 'text-action-btn',
            onClick: () => openEventModal(event)
          },
          'Open Recap & Gallery →'
        ),
        event.speakers.length > 0
          ? el(
              'span',
              { className: 'event-meta-row' },
              `${event.speakers.length} ${event.speakers.length === 1 ? 'speaker' : 'speakers'}`
            )
          : null
      )
    )
  );
}

function renderEventsArchive() {
  const featuredSlot = document.getElementById('featured-event-slot');
  const grid = document.getElementById('events-grid');
  const empty = document.getElementById('events-empty');
  const statEl = document.getElementById('archive-summary-stat');

  const filtered = getFilteredEvents();
  const totalPhotos = filtered.reduce((acc, e) => acc + e.photo_count, 0);
  if (statEl) {
    statEl.textContent = `${filtered.length} ${filtered.length === 1 ? 'event' : 'events'} · ${totalPhotos} photographs`;
  }

  featuredSlot.replaceChildren();
  grid.replaceChildren();

  if (filtered.length === 0) {
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  const isUnfiltered = !state.filters.tag && !state.filters.year && !state.filters.q.trim();
  let gridEvents = filtered;

  if (isUnfiltered && filtered.length > 0) {
    const featured = filtered.find((e) => e.is_featured) || filtered[0];
    featuredSlot.append(renderFeaturedSpread(featured));
    gridEvents = filtered.filter((e) => e.id !== featured.id);
  }

  for (const ev of gridEvents) {
    grid.append(renderEventCard(ev));
  }
}

// ---------------- EVENT DETAIL MODAL ----------------

const eventModal = document.getElementById('event-modal');
const eventModalTitle = document.getElementById('event-modal-title');
const eventModalMeta = document.getElementById('event-modal-meta');
const eventModalBody = document.getElementById('event-modal-body');

function openEventModal(event, pushUrl = true) {
  state.activeEvent = event;
  eventModalTitle.textContent = event.title;
  eventModalMeta.replaceChildren(
    el('span', {}, event.format),
    el('span', {}, formatDate(event.event_date)),
    el('span', {}, event.location),
    event.attendee_count > 0 ? el('span', {}, `${event.attendee_count} attendees`) : null
  );

  const gallery =
    event.photos.length > 0
      ? el(
          'div',
          { className: 'modal-gallery', 'aria-label': 'Event photograph gallery' },
          ...event.photos.map((photo, idx) =>
            el(
              'button',
              {
                type: 'button',
                className: 'modal-photo-card',
                'aria-label': `View photograph ${idx + 1} of ${event.photos.length}`,
                onClick: () => openLightbox(event.photos, idx)
              },
              el('img', {
                src: photo.thumb_url || photo.url,
                alt: photo.alt_text || photo.caption || event.title,
                width: 640,
                height: 400,
                loading: 'lazy'
              }),
              photo.caption ? el('span', { className: 'modal-photo-caption' }, photo.caption) : null
            )
          )
        )
      : null;

  const paragraphs = String(event.recap_markdown || event.summary)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const proseCol = el(
    'div',
    { className: 'recap-prose' },
    event.subtitle ? el('p', { style: 'font-size:1.08rem;font-weight:500;color:var(--ink-900);' }, event.subtitle) : null,
    el('h2', {}, 'Event Recap'),
    ...paragraphs.map((p) => el('p', {}, p)),
    event.takeaways.length > 0
      ? el(
          'div',
          { style: 'margin-top:26px;' },
          el('h2', {}, 'Key Takeaways'),
          el(
            'ol',
            { className: 'takeaways-list' },
            ...event.takeaways.map((item, idx) =>
              el(
                'li',
                {},
                el('span', { className: 'takeaways-num' }, String(idx + 1).padStart(2, '0')),
                el('span', {}, item)
              )
            )
          )
        )
      : null
  );

  const copyBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-light-outline btn-sm',
      style: 'width:100%;',
      onClick: async () => {
        const shareUrl = `${window.location.origin}/events/${encodeURIComponent(event.slug)}`;
        try {
          await navigator.clipboard.writeText(shareUrl);
          copyBtn.textContent = 'Link Copied ✓';
          setTimeout(() => {
            copyBtn.textContent = 'Copy Shareable Link';
          }, 2200);
        } catch {
          copyBtn.textContent = shareUrl;
        }
      }
    },
    'Copy Shareable Link'
  );

  const sidebarCol = el(
    'aside',
    { className: 'recap-sidebar' },
    event.speakers.length > 0
      ? el(
          'div',
          { className: 'recap-sidebar-box' },
          el('h2', {}, 'Speakers & Panelists'),
          ...event.speakers.map((sp) =>
            el(
              'div',
              { className: 'speaker-item' },
              el('div', { className: 'speaker-name' }, sp.name),
              el('div', { className: 'speaker-role' }, [sp.role, sp.org].filter(Boolean).join(' · '))
            )
          )
        )
      : null,
    el(
      'div',
      { className: 'recap-sidebar-box' },
      el('h2', {}, 'Topics & Share'),
      el('div', { className: 'tag-row', style: 'margin-top:0;margin-bottom:14px;' }, ...event.tags.map((t) => el('span', { className: 'tag-chip' }, t))),
      el(
        'div',
        { style: 'display:grid;gap:8px;' },
        copyBtn,
        event.linkedin_url
          ? el(
              'a',
              {
                className: 'btn btn-light-outline btn-sm',
                href: event.linkedin_url,
                target: '_blank',
                rel: 'noopener noreferrer'
              },
              'View Discussion on LinkedIn →'
            )
          : null,
        event.luma_url
          ? el(
              'a',
              {
                className: 'btn btn-primary btn-sm',
                href: event.luma_url,
                target: '_blank',
                rel: 'noopener noreferrer'
              },
              'Upcoming Events on Luma →'
            )
          : null
      )
    ),
    event.resources.length > 0
      ? el(
          'div',
          { className: 'recap-sidebar-box' },
          el('h2', {}, 'Referenced Resources'),
          el(
            'ul',
            { className: 'resource-list' },
            ...event.resources.map((res) =>
              el(
                'li',
                {},
                el('a', { href: res.url, target: '_blank', rel: 'noopener noreferrer' }, `${res.label} ↗`)
              )
            )
          )
        )
      : null
  );

  eventModalBody.replaceChildren(
    gallery,
    el('div', { className: 'recap-layout' }, proseCol, sidebarCol)
  );

  if (pushUrl && window.location.pathname !== `/events/${event.slug}`) {
    history.pushState({ slug: event.slug }, '', `/events/${event.slug}`);
  }
  if (!eventModal.open) {
    eventModal.showModal();
  }
  eventModalBody.scrollTop = 0;
}

eventModal.addEventListener('close', () => {
  if (window.location.pathname.startsWith('/events/')) {
    history.pushState({}, '', '/');
  }
});

// ---------------- FULLSCREEN PHOTO LIGHTBOX ----------------

const lightbox = document.getElementById('lightbox-dialog');
const lightboxImg = document.getElementById('lightbox-img');
const lightboxCounter = document.getElementById('lightbox-counter');
const lightboxCaption = document.getElementById('lightbox-caption-text');
const lightboxDownload = document.getElementById('lightbox-download');
const lightboxPrev = document.getElementById('lightbox-prev');
const lightboxNext = document.getElementById('lightbox-next');

function renderLightboxSlide() {
  const photos = state.lightboxPhotos;
  if (!photos.length) return;
  const idx = ((state.lightboxIndex % photos.length) + photos.length) % photos.length;
  state.lightboxIndex = idx;
  const photo = photos[idx];

  lightboxImg.src = photo.url;
  lightboxImg.alt = photo.alt_text || photo.caption || 'MDSI event photograph';
  lightboxCounter.textContent = `${String(idx + 1).padStart(2, '0')} / ${String(photos.length).padStart(2, '0')}`;
  lightboxCaption.textContent = photo.caption || 'MDSI community event photograph';
  lightboxDownload.href = photo.url;

  const hasMultiple = photos.length > 1;
  lightboxPrev.hidden = !hasMultiple;
  lightboxNext.hidden = !hasMultiple;
}

function openLightbox(photos, startIndex = 0) {
  if (!photos?.length) return;
  state.lightboxPhotos = photos;
  state.lightboxIndex = startIndex;
  renderLightboxSlide();
  if (!lightbox.open) lightbox.showModal();
}

lightboxPrev.addEventListener('click', () => {
  state.lightboxIndex -= 1;
  renderLightboxSlide();
});

lightboxNext.addEventListener('click', () => {
  state.lightboxIndex += 1;
  renderLightboxSlide();
});

lightbox.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    state.lightboxIndex -= 1;
    renderLightboxSlide();
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    state.lightboxIndex += 1;
    renderLightboxSlide();
  }
});

// ---------------- FILTERS, PROPOSAL FORM & NAVIGATION ----------------

function bindFilterControls(facets) {
  const yearSelect = document.getElementById('year-filter');
  yearSelect.replaceChildren(el('option', { value: '' }, 'All Years'));
  for (const year of facets.years || []) {
    yearSelect.append(el('option', { value: year }, year));
  }

  const tagBar = document.getElementById('tag-filter-bar');
  tagBar.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tag]');
    if (!btn) return;
    state.filters.tag = btn.dataset.tag;
    tagBar.querySelectorAll('button[data-tag]').forEach((b) => {
      b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
    });
    renderEventsArchive();
  });

  yearSelect.addEventListener('change', () => {
    state.filters.year = yearSelect.value;
    renderEventsArchive();
  });

  const searchInput = document.getElementById('event-search');
  searchInput.addEventListener('input', () => {
    state.filters.q = searchInput.value;
    renderEventsArchive();
  });

  document.getElementById('reset-filters-btn').addEventListener('click', () => {
    state.filters = { tag: '', year: '', q: '' };
    searchInput.value = '';
    yearSelect.value = '';
    tagBar.querySelectorAll('button[data-tag]').forEach((b) => {
      b.setAttribute('aria-pressed', b.dataset.tag === '' ? 'true' : 'false');
    });
    renderEventsArchive();
  });
}

function bindProposalForm(validation) {
  const dialog = document.getElementById('proposal-dialog');
  const form = document.getElementById('proposal-form');
  const feedback = document.getElementById('proposal-feedback');
  const submitBtn = document.getElementById('proposal-submit-btn');

  document.getElementById('open-proposal-btn').addEventListener('click', () => {
    feedback.hidden = true;
    dialog.showModal();
  });

  document.getElementById('proposal-cancel-btn').addEventListener('click', () => {
    dialog.close();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    feedback.hidden = true;

    const fields = [...form.querySelectorAll('input, select, textarea')];
    let firstInvalid = null;
    for (const f of fields) {
      if (f.name === 'website_hp') continue;
      if (!f.validity.valid) {
        validation.syncAria(f, false, true);
        if (!firstInvalid) firstInvalid = f;
      }
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending…';

    try {
      const payload = Object.fromEntries(new FormData(form).entries());
      const res = await fetch('/api/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Submission failed.');

      form.reset();
      fields.forEach((f) => validation.syncAria(f, false, false));
      feedback.className = 'form-feedback is-success';
      feedback.textContent = 'Thank you — your proposal has been received by the MDSI organizers.';
      feedback.hidden = false;
    } catch (err) {
      feedback.className = 'form-feedback is-error';
      feedback.textContent = err.message || 'Could not submit form. Please try again.';
      feedback.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Send to Organizers';
    }
  });
}

function bindMobileDrawer() {
  const drawer = document.getElementById('mobile-nav-dialog');
  document.getElementById('open-mobile-nav').addEventListener('click', () => {
    drawer.showModal();
  });
  drawer.querySelectorAll('[data-close-drawer]').forEach((link) => {
    link.addEventListener('click', () => drawer.close());
  });
}

function renderPublications(publications) {
  const grid = document.getElementById('publications-grid');
  if (!grid) return;
  grid.replaceChildren();
  for (const pub of publications || []) {
    const isLive = pub.status === 'published' && pub.download_url;
    grid.append(
      el(
        'article',
        { className: 'pub-card' },
        el(
          'div',
          {},
          el(
            'div',
            { className: 'pub-meta' },
            el('span', { className: 'pub-type' }, pub.pub_type || 'Research'),
            el(
              'span',
              { className: `pub-status ${isLive ? 'is-live' : ''}` },
              isLive ? pub.pub_date || 'Published' : pub.pub_date || 'Coming Soon'
            )
          ),
          el('h3', {}, pub.title),
          el('p', {}, pub.summary),
          pub.highlights?.length
            ? el(
                'ul',
                { className: 'pub-highlights' },
                ...pub.highlights.map((h) => el('li', {}, h))
              )
            : null
        ),
        el(
          'div',
          {},
          isLive
            ? el(
                'a',
                {
                  className: 'btn btn-primary btn-sm',
                  href: pub.download_url,
                  target: '_blank',
                  rel: 'noopener noreferrer'
                },
                'Download Report (PDF) ↗'
              )
            : el(
                'a',
                {
                  className: 'btn btn-light-outline btn-sm',
                  href: '#updates'
                },
                'Notify Me When Published →'
              )
        )
      )
    );
  }
}

function bindSubscribeForm() {
  const form = document.getElementById('subscribe-form');
  if (!form) return;
  const feedback = document.getElementById('subscribe-feedback');
  const btn = document.getElementById('sub-submit-btn');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    feedback.hidden = true;
    const email = document.getElementById('sub-email').value.trim();
    const organization = document.getElementById('sub-org').value.trim();
    const opt_in_events = document.getElementById('sub-events').checked;
    const opt_in_research = document.getElementById('sub-research').checked;

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      feedback.className = 'form-feedback is-error';
      feedback.textContent = 'Please enter a valid email address.';
      feedback.hidden = false;
      return;
    }
    if (!opt_in_events && !opt_in_research) {
      feedback.className = 'form-feedback is-error';
      feedback.textContent = 'Please check at least one option above (Events or Research).';
      feedback.hidden = false;
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
      const res = await fetch('/api/subscribers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          organization,
          opt_in_events,
          opt_in_research,
          website_hp: form.querySelector('input[name="website_hp"]').value
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not subscribe.');
      form.reset();
      feedback.className = 'form-feedback is-success';
      feedback.textContent = 'Subscribed! You will only receive the MDSI updates you selected.';
      feedback.hidden = false;
    } catch (err) {
      feedback.className = 'form-feedback is-error';
      feedback.textContent = err.message;
      feedback.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Subscribe';
    }
  });
}

// ---------------- BOOTSTRAP ----------------

async function init() {
  initDialogFallbacks();
  const validation = initAccessibleFormValidation();
  bindProposalForm(validation);
  bindSubscribeForm();
  bindMobileDrawer();

  try {
    const res = await fetch('/api/public/bootstrap');
    if (!res.ok) throw new Error('Failed to load MDSI data');
    const data = await res.json();

    state.events = data.events || [];
    state.settings = data.settings || {};

    applySettings(state.settings, data.stats);
    renderHeroSpotlight(state.events);
    bindFilterControls(data.facets || { years: [], tags: [] });
    renderEventsArchive();
    renderPublications(data.publications || []);

    // Support direct shareable links like /events/<slug>
    const match = window.location.pathname.match(/^\/events\/([^/]+)$/);
    if (match) {
      const slug = decodeURIComponent(match[1]);
      const found = state.events.find((e) => e.slug === slug);
      if (found) openEventModal(found, false);
    }
  } catch (err) {
    console.error('[mdsi] Bootstrap error:', err);
  }
}

window.addEventListener('popstate', () => {
  const match = window.location.pathname.match(/^\/events\/([^/]+)$/);
  if (match) {
    const found = state.events.find((e) => e.slug === decodeURIComponent(match[1]));
    if (found) openEventModal(found, false);
  } else if (eventModal.open) {
    eventModal.close();
  }
});

init();
