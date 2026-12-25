/* MDSI Organizer Admin Studio Logic */

const state = {
  events: [],
  publications: [],
  subscribers: [],
  submissions: [],
  settings: {},
  selectedEventId: null
};

const loginView = document.getElementById('login-view');
const workspaceView = document.getElementById('workspace-view');
const logoutBtn = document.getElementById('logout-btn');
const toastEl = document.getElementById('admin-toast');
let toastTimer;

function showToast(msg, isError = false) {
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.className = isError ? 'toast is-error' : 'toast';
  toastEl.hidden = false;
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 3200);
}

async function api(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs)) {
    if (val === undefined || val === null || val === false) continue;
    if (key === 'className') node.className = val;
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

// ---------------- AUTH ----------------

async function checkAuth() {
  const data = await api('/api/admin/me');
  if (data.authenticated) {
    loginView.hidden = true;
    workspaceView.hidden = false;
    logoutBtn.hidden = false;
    await loadWorkspace();
  } else {
    loginView.hidden = false;
    workspaceView.hidden = true;
    logoutBtn.hidden = true;
  }
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errBox = document.getElementById('login-error');
  errBox.hidden = true;
  const submit = document.getElementById('login-submit');
  submit.disabled = true;
  try {
    const body = Object.fromEntries(new FormData(e.target).entries());
    await api('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    e.target.reset();
    await checkAuth();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.hidden = false;
  } finally {
    submit.disabled = false;
  }
});

logoutBtn.addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST' });
  await checkAuth();
});

// ---------------- TABS ----------------

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach((b) => b.setAttribute('aria-selected', b === btn ? 'true' : 'false'));
    ['events', 'publications', 'subscribers', 'submissions', 'settings'].forEach((t) => {
      const panel = document.getElementById(`tab-${t}`);
      if (panel) panel.hidden = target !== t;
    });
  });
});

// ---------------- LOAD DATA ----------------

async function loadWorkspace() {
  const data = await api('/api/admin/events');
  state.events = data.events || [];
  state.publications = data.publications || [];
  state.subscribers = data.subscribers || [];
  state.submissions = data.submissions || [];
  state.settings = data.settings || {};

  renderEventList();
  renderPublicationsAdmin();
  renderSubscribersAdmin();
  renderSubmissions();
  populateSettings();

  if (state.selectedEventId) {
    const found = state.events.find((e) => e.id === state.selectedEventId);
    if (found) selectEvent(found);
    else if (state.events[0]) selectEvent(state.events[0]);
    else startNewEvent();
  } else if (state.events[0]) {
    selectEvent(state.events[0]);
  } else {
    startNewEvent();
  }
}

// ---------------- EVENT LIST & EDITOR ----------------

function renderEventList() {
  const list = document.getElementById('admin-event-list');
  list.replaceChildren();
  if (state.events.length === 0) {
    list.append(el('p', { style: 'padding:12px;color:var(--ink-500);font-size:0.88rem;' }, 'No events yet. Click "+ New Event" to publish your first recap.'));
    return;
  }
  for (const ev of state.events) {
    list.append(
      el(
        'button',
        {
          type: 'button',
          className: `event-list-item ${ev.id === state.selectedEventId ? 'is-active' : ''}`,
          onClick: () => selectEvent(ev)
        },
        el('div', { className: 'event-list-title' }, ev.title),
        el(
          'div',
          { className: 'event-list-meta' },
          el('span', {}, ev.event_date),
          el('span', {}, `${ev.photo_count} photos`),
          el('span', { className: `pill ${ev.status === 'published' ? 'pill-published' : 'pill-draft'}` }, ev.status),
          ev.is_featured ? el('span', { className: 'pill pill-featured' }, 'Featured') : null
        )
      )
    );
  }
}

function setFormTags(tags) {
  const set = new Set((tags || []).map((t) => t.toLowerCase()));
  document.querySelectorAll('#ev-tags-group input[type="checkbox"]').forEach((cb) => {
    cb.checked = set.has(cb.value.toLowerCase());
  });
}

function getFormTags() {
  return [...document.querySelectorAll('#ev-tags-group input[type="checkbox"]:checked')].map((cb) => cb.value);
}

function selectEvent(ev) {
  state.selectedEventId = ev.id;
  document.getElementById('editor-heading').textContent = `Edit Event #${ev.id}`;
  document.getElementById('delete-event-btn').hidden = false;
  document.getElementById('photo-manager-panel').hidden = false;

  document.getElementById('ev-title').value = ev.title || '';
  document.getElementById('ev-slug').value = ev.slug || '';
  document.getElementById('ev-subtitle').value = ev.subtitle || '';
  document.getElementById('ev-date').value = ev.event_date || '';
  document.getElementById('ev-location').value = ev.location || '';
  document.getElementById('ev-format').value = ev.format || '';
  document.getElementById('ev-attendees').value = ev.attendee_count || 0;
  document.getElementById('ev-status').value = ev.status || 'published';
  document.getElementById('ev-featured').checked = Boolean(ev.is_featured);
  setFormTags(ev.tags);

  document.getElementById('ev-summary').value = ev.summary || '';
  document.getElementById('ev-recap').value = ev.recap_markdown || '';
  document.getElementById('ev-takeaways').value = (ev.takeaways || []).join('\n');
  document.getElementById('ev-speakers').value = (ev.speakers || [])
    .map((s) => [s.name, s.role, s.org].filter(Boolean).join(' | '))
    .join('\n');
  document.getElementById('ev-resources').value = (ev.resources || [])
    .map((r) => `${r.label} | ${r.url}`)
    .join('\n');
  document.getElementById('ev-luma').value = ev.luma_url || '';
  document.getElementById('ev-linkedin').value = ev.linkedin_url || '';

  renderEventList();
  renderPhotoManager(ev);
}

function startNewEvent() {
  state.selectedEventId = null;
  document.getElementById('editor-heading').textContent = 'Create New Past Event';
  document.getElementById('delete-event-btn').hidden = true;
  document.getElementById('photo-manager-panel').hidden = true;
  document.getElementById('event-form').reset();
  document.getElementById('ev-date').value = new Date().toISOString().slice(0, 10);
  document.getElementById('ev-location').value = 'Silicon Valley, CA';
  document.getElementById('ev-format').value = 'Roundtable';
  document.getElementById('ev-luma').value = state.settings.luma_url || 'https://luma.com/mdsi';
  document.getElementById('ev-linkedin').value = state.settings.linkedin_url || 'https://www.linkedin.com/company/joinmdsi';
  setFormTags(['Product Security']);
  renderEventList();
}

document.getElementById('new-event-btn').addEventListener('click', startNewEvent);

document.getElementById('event-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    title: document.getElementById('ev-title').value,
    slug: document.getElementById('ev-slug').value,
    subtitle: document.getElementById('ev-subtitle').value,
    event_date: document.getElementById('ev-date').value,
    location: document.getElementById('ev-location').value,
    format: document.getElementById('ev-format').value,
    attendee_count: Number(document.getElementById('ev-attendees').value) || 0,
    status: document.getElementById('ev-status').value,
    is_featured: document.getElementById('ev-featured').checked,
    tags: getFormTags(),
    summary: document.getElementById('ev-summary').value,
    recap_markdown: document.getElementById('ev-recap').value,
    takeaways: document
      .getElementById('ev-takeaways')
      .value.split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
    speakers: document
      .getElementById('ev-speakers')
      .value.split('\n')
      .map((line) => line.split('|').map((x) => x.trim()))
      .filter((parts) => parts[0])
      .map(([name, role = '', org = '']) => ({ name, role, org })),
    resources: document
      .getElementById('ev-resources')
      .value.split('\n')
      .map((line) => line.split('|').map((x) => x.trim()))
      .filter((parts) => parts[0] && parts[1])
      .map(([label, url]) => ({ label, url })),
    luma_url: document.getElementById('ev-luma').value,
    linkedin_url: document.getElementById('ev-linkedin').value
  };

  try {
    let res;
    if (state.selectedEventId) {
      res = await api(`/api/admin/events/${state.selectedEventId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      showToast('Event updated.');
    } else {
      res = await api('/api/admin/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      state.selectedEventId = res.event.id;
      showToast('Event created — you can now upload event photos below.');
    }
    await loadWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('delete-event-btn').addEventListener('click', async () => {
  if (!state.selectedEventId) return;
  if (!window.confirm('Delete this event and all of its uploaded photographs permanently?')) return;
  try {
    await api(`/api/admin/events/${state.selectedEventId}`, { method: 'DELETE' });
    state.selectedEventId = null;
    showToast('Event deleted.');
    await loadWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
});

// ---------------- PHOTO MANAGER ----------------

const dropzone = document.getElementById('photo-dropzone');
const fileInput = document.getElementById('photo-file-input');

dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});
dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('is-dragover');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('is-dragover');
  if (e.dataTransfer?.files?.length) uploadPhotos(e.dataTransfer.files);
});
fileInput.addEventListener('change', () => {
  if (fileInput.files?.length) uploadPhotos(fileInput.files);
  fileInput.value = '';
});

async function uploadPhotos(fileList) {
  if (!state.selectedEventId) return;
  const fd = new FormData();
  const enhanceBox = document.getElementById('photo-auto-enhance');
  fd.append('enhance', enhanceBox && !enhanceBox.checked ? 'false' : 'true');
  for (const file of fileList) fd.append('photos', file);

  showToast(`Uploading & optimizing ${fileList.length} photo(s)…`);
  try {
    await api(`/api/admin/events/${state.selectedEventId}/photos`, {
      method: 'POST',
      body: fd
    });
    showToast('Photos uploaded and optimized to WebP.');
    await loadWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderPublicationsAdmin() {
  const list = document.getElementById('publications-admin-list');
  if (!list) return;
  list.replaceChildren();
  for (const pub of state.publications) {
    const urlInput = el('input', {
      type: 'url',
      value: pub.download_url || '',
      placeholder: 'https://joinmdsi.org/... or Google Drive PDF link',
      style: 'flex:1;padding:7px 10px;border:1px solid var(--ink-15);border-radius:4px;'
    });
    const statusSel = el(
      'select',
      { style: 'padding:7px 10px;border:1px solid var(--ink-15);border-radius:4px;' },
      el('option', { value: 'coming_soon', selected: pub.status === 'coming_soon' }, 'Coming Soon'),
      el('option', { value: 'published', selected: pub.status === 'published' }, 'Published'),
      el('option', { value: 'draft', selected: pub.status === 'draft' }, 'Draft (Hidden)')
    );
    list.append(
      el(
        'article',
        { className: 'submission-card' },
        el(
          'div',
          { className: 'submission-head' },
          el('strong', {}, pub.title),
          el('span', { className: 'pill pill-featured' }, `${pub.pub_type} · ${pub.pub_date}`)
        ),
        el('p', { style: 'margin:6px 0 12px;font-size:0.88rem;color:var(--ink-600);' }, pub.summary),
        el(
          'div',
          { style: 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;' },
          urlInput,
          statusSel,
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-navy btn-sm',
              onClick: async () => {
                try {
                  await api(`/api/admin/publications/${pub.id}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ download_url: urlInput.value, status: statusSel.value })
                  });
                  showToast('Publication updated.');
                  await loadWorkspace();
                } catch (err) {
                  showToast(err.message, true);
                }
              }
            },
            'Save'
          )
        )
      )
    );
  }
}

function renderSubscribersAdmin() {
  const list = document.getElementById('subscribers-admin-list');
  const badge = document.getElementById('subscribers-badge');
  if (badge) {
    badge.textContent = String(state.subscribers.length);
    badge.hidden = state.subscribers.length === 0;
  }
  if (!list) return;
  list.replaceChildren();
  if (state.subscribers.length === 0) {
    list.append(el('p', { style: 'color:var(--ink-500);' }, 'No email subscribers yet. Signups from the homepage will appear here.'));
    return;
  }
  for (const sub of state.subscribers) {
    list.append(
      el(
        'article',
        { className: 'submission-card' },
        el(
          'div',
          { className: 'submission-head' },
          el(
            'div',
            {},
            el('strong', {}, sub.email),
            sub.organization ? el('span', { style: 'color:var(--ink-600);font-size:0.86rem;' }, ` · ${sub.organization}`) : null
          ),
          el(
            'div',
            { style: 'display:flex;gap:6px;align-items:center;' },
            sub.opt_in_events ? el('span', { className: 'pill pill-published' }, 'Events') : null,
            sub.opt_in_research ? el('span', { className: 'pill pill-featured' }, 'Research') : null,
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-danger btn-sm',
                onClick: async () => {
                  await api(`/api/admin/subscribers/${sub.id}`, { method: 'DELETE' });
                  showToast('Subscriber deleted.');
                  await loadWorkspace();
                }
              },
              'Delete'
            )
          )
        )
      )
    );
  }
}

function renderPhotoManager(ev) {
  const grid = document.getElementById('photo-admin-grid');
  document.getElementById('photo-count-label').textContent = `${ev.photos.length} ${ev.photos.length === 1 ? 'photo' : 'photos'}`;
  grid.replaceChildren();

  for (const photo of ev.photos) {
    const isCover = photo.id === ev.cover_photo_id;
    const captionInput = el('input', {
      type: 'text',
      value: photo.caption || '',
      placeholder: 'Add photo caption…',
      'aria-label': 'Photo caption'
    });

    grid.append(
      el(
        'div',
        { className: 'photo-admin-card' },
        el(
          'div',
          { className: 'photo-admin-thumb' },
          el('img', { src: photo.thumb_url || photo.url, alt: photo.alt_text || 'Event photo', loading: 'lazy' }),
          isCover ? el('span', { className: 'cover-tag' }, 'Cover') : null
        ),
        el(
          'div',
          { className: 'photo-admin-controls' },
          captionInput,
          el(
            'div',
            { className: 'photo-admin-btns' },
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-navy btn-sm',
                onClick: async () => {
                  try {
                    await api(`/api/admin/photos/${photo.id}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ caption: captionInput.value })
                    });
                    showToast('Caption saved.');
                    await loadWorkspace();
                  } catch (err) {
                    showToast(err.message, true);
                  }
                }
              },
              'Save Caption'
            ),
            !isCover
              ? el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-outline btn-sm',
                    onClick: async () => {
                      await api(`/api/admin/events/${ev.id}/cover/${photo.id}`, { method: 'POST' });
                      showToast('Cover photo updated.');
                      await loadWorkspace();
                    }
                  },
                  'Set Cover'
                )
              : null,
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-danger btn-sm',
                onClick: async () => {
                  if (!window.confirm('Delete this photograph?')) return;
                  await api(`/api/admin/photos/${photo.id}`, { method: 'DELETE' });
                  showToast('Photo removed.');
                  await loadWorkspace();
                }
              },
              'Remove'
            )
          )
        )
      )
    );
  }
}

// ---------------- SUBMISSIONS ----------------

function renderSubmissions() {
  const list = document.getElementById('submissions-list');
  const badge = document.getElementById('sub-badge');
  const newCount = state.submissions.filter((s) => s.status === 'new').length;
  badge.textContent = String(newCount);
  badge.hidden = newCount === 0;

  list.replaceChildren();
  if (state.submissions.length === 0) {
    list.append(el('p', { style: 'color:var(--ink-500);' }, 'No speaker, host, or topic proposals submitted yet.'));
    return;
  }

  for (const sub of state.submissions) {
    list.append(
      el(
        'article',
        { className: 'submission-card' },
        el(
          'div',
          { className: 'submission-head' },
          el(
            'div',
            {},
            el('strong', {}, `${sub.name} `),
            el('span', { style: 'color:var(--ink-600);font-size:0.86rem;' }, `(${sub.email})`),
            sub.organization || sub.role_title
              ? el('div', { style: 'font-size:0.82rem;color:var(--ink-500);' }, [sub.role_title, sub.organization].filter(Boolean).join(' · '))
              : null
          ),
          el(
            'div',
            { style: 'display:flex;gap:8px;align-items:center;' },
            el('span', { className: 'pill pill-featured' }, sub.kind),
            el('span', { className: `pill ${sub.status === 'new' ? 'pill-draft' : 'pill-published'}` }, sub.status)
          )
        ),
        el('p', { style: 'margin:8px 0 12px;font-size:0.92rem;white-space:pre-wrap;' }, sub.message),
        el(
          'div',
          { style: 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;' },
          sub.linkedin_url
            ? el('a', { className: 'btn btn-outline btn-sm', href: sub.linkedin_url, target: '_blank', rel: 'noopener noreferrer' }, 'LinkedIn ↗')
            : null,
          sub.status !== 'reviewed'
            ? el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-navy btn-sm',
                  onClick: async () => {
                    await api(`/api/admin/submissions/${sub.id}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ status: 'reviewed' })
                    });
                    await loadWorkspace();
                  }
                },
                'Mark Reviewed'
              )
            : null,
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-danger btn-sm',
              onClick: async () => {
                await api(`/api/admin/submissions/${sub.id}`, { method: 'DELETE' });
                await loadWorkspace();
              }
            },
            'Delete'
          )
        )
      )
    );
  }
}

// ---------------- SETTINGS ----------------

function populateSettings() {
  document.getElementById('set-luma').value = state.settings.luma_url || 'https://luma.com/mdsi';
  document.getElementById('set-linkedin').value = state.settings.linkedin_url || 'https://www.linkedin.com/company/joinmdsi';
  document.getElementById('set-location').value = state.settings.location_label || 'Silicon Valley';
  document.getElementById('set-banner').value = state.settings.hero_announcement || '';
  document.getElementById('set-banner-url').value = state.settings.hero_announcement_url || 'https://luma.com/mdsi';
}

document.getElementById('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target).entries());
  try {
    await api('/api/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    showToast('Site settings saved.');
    await loadWorkspace();
  } catch (err) {
    showToast(err.message, true);
  }
});

checkAuth();
