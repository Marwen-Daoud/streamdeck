/* StreamDeck — a Stremio-addon-protocol client PWA.
   Talks to addons over plain HTTP: manifest.json, /catalog, /meta, /stream. */

const LS = {
  addons: 'sd.addons',
  library: 'sd.library',
  progress: 'sd.progress',
  openExternal: 'sd.openExternal',
  serverUrl: 'sd.serverUrl'
};

const state = {
  addons: [],
  library: [],
  progress: {},
  openExternal: 'builtin',
  serverUrl: '',
  serverOnline: false,
  view: 'home',
  history: [],
  currentMeta: null,
  currentStreams: null
};

const $ = (s) => document.querySelector(s);
const view = $('#view');
const pageTitle = $('#pageTitle');
const backBtn = $('#backBtn');

/* ---------- storage ---------- */

function load() {
  try { state.addons = JSON.parse(localStorage.getItem(LS.addons) || '[]'); } catch { state.addons = []; }
  try { state.library = JSON.parse(localStorage.getItem(LS.library) || '[]'); } catch { state.library = []; }
  try { state.progress = JSON.parse(localStorage.getItem(LS.progress) || '{}'); } catch { state.progress = {}; }
  state.openExternal = localStorage.getItem(LS.openExternal) || 'builtin';
  state.serverUrl = (localStorage.getItem(LS.serverUrl) || '').replace(/\/+$/, '');
}

/* Probe the PC server. When the app is served by the server itself, the
   origin is the server; otherwise use the saved LAN URL. */
async function detectServer() {
  const candidates = [];
  if (state.serverUrl) candidates.push(state.serverUrl);
  if (location.protocol === 'http:' || location.protocol === 'https:') candidates.push(location.origin);
  for (const base of candidates) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 2500);
      const r = await fetch(base + '/api/health', { signal: ctrl.signal });
      clearTimeout(t);
      if (r.ok) {
        const j = await r.json();
        if (j && j.ok) {
          state.serverUrl = base;
          state.serverOnline = true;
          localStorage.setItem(LS.serverUrl, base);
          return true;
        }
      }
    } catch {}
  }
  state.serverOnline = false;
  return false;
}
function saveOpenExternal(v) { state.openExternal = v; localStorage.setItem(LS.openExternal, v); }
function saveAddons() { localStorage.setItem(LS.addons, JSON.stringify(state.addons)); }
function saveLibrary() { localStorage.setItem(LS.library, JSON.stringify(state.library)); }
function saveProgress() { localStorage.setItem(LS.progress, JSON.stringify(state.progress)); }

/* ---------- helpers ---------- */

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}

function normalizeBase(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

async function jget(url, timeoutMs = 30000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- addon protocol ---------- */

function addonBase(addon) { return normalizeBase(addon.transportUrl || addon.base); }

async function fetchManifest(base) {
  // some addons (Torrentio) are slow to answer; give them room
  const m = await jget(base + '/manifest.json', 45000);
  if (!m || !m.id || !m.name) throw new Error('Not a valid addon manifest');
  return m;
}

function addAddon(base, manifest) {
  const b = normalizeBase(base);
  const exists = state.addons.find(a => addonBase(a) === b);
  if (exists) {
    exists.manifest = manifest;
  } else {
    state.addons.push({ base: b, transportUrl: b, manifest });
  }
  saveAddons();
}

function removeAddon(base) {
  state.addons = state.addons.filter(a => addonBase(a) !== normalizeBase(base));
  saveAddons();
}

function addonsWithResource(resource) {
  return state.addons.filter(a => (a.manifest.resources || []).some(r => {
    const name = typeof r === 'string' ? r : r.name;
    return name === resource;
  }));
}

function catalogs() {
  const out = [];
  for (const a of state.addons) {
    const m = a.manifest;
    const cats = m.catalogs || [];
    for (const c of cats) {
      out.push({
        addon: a,
        type: c.type,
        id: c.id,
        name: c.name || (m.name + ' — ' + c.type),
        extra: c.extra || []
      });
    }
  }
  return out;
}

async function fetchCatalog(cat, opts = {}) {
  const base = addonBase(cat.addon);
  let url = base + '/catalog/' + encodeURIComponent(cat.type) + '/' + encodeURIComponent(cat.id);
  const parts = [];
  if (opts.search) parts.push('search=' + encodeURIComponent(opts.search));
  if (opts.skip) parts.push('skip=' + opts.skip);
  if (parts.length) url += '/' + parts.join('&');
  url += '.json';
  const data = await jget(url);
  return (data.metas || []).map(m => ({ ...m, _addon: addonBase(cat.addon) }));
}

async function fetchMeta(type, id, addonBaseUrl) {
  const url = normalizeBase(addonBaseUrl) + '/meta/' + encodeURIComponent(type) + '/' + encodeURIComponent(id) + '.json';
  const data = await jget(url);
  return data.meta || null;
}

async function fetchStreams(type, id) {
  const results = [];
  const addons = addonsWithResource('stream');
  await Promise.all(addons.map(async (a) => {
    try {
      const url = addonBase(a) + '/stream/' + encodeURIComponent(type) + '/' + encodeURIComponent(id) + '.json';
      const data = await jget(url);
      for (const s of (data.streams || [])) {
        results.push({ ...s, _addon: a.manifest.name || addonBase(a) });
      }
    } catch (e) { /* one addon failing must not kill the list */ }
  }));
  return results;
}

/* ---------- rendering ---------- */

function posterCard(meta) {
  const img = meta.poster || meta.background || '';
  const name = meta.name || meta.title || 'Untitled';
  return `<div class="poster" data-open="${esc(meta.type || 'movie')}|${esc(meta.id)}|${esc(meta._addon || '')}">
    ${img ? `<img loading="lazy" src="${esc(img)}" alt="">` : `<img alt="">`}
    <p>${esc(name)}</p>
  </div>`;
}

function renderHome() {
  pageTitle.textContent = 'StreamDeck';
  backBtn.classList.add('hidden');
  const cats = catalogs();
  if (!cats.length) {
    view.innerHTML = `<div class="empty"><b>No addons yet</b>
      Add a Stremio-compatible addon URL to start pulling catalogs.<br><br>
      <button class="btn" id="goAddons">Add an addon</button></div>`;
    $('#goAddons').onclick = () => switchTab('addons');
    return;
  }
  view.innerHTML = `<div class="spinner"></div>`;
  let done = 0;
  const total = cats.length;
  const rows = [];
  // disambiguate rows that share a name (e.g. "Popular" for both movie and series)
  const nameCount = {};
  cats.forEach(c => { nameCount[c.name] = (nameCount[c.name] || 0) + 1; });
  cats.forEach((cat, idx) => {
    const label = nameCount[cat.name] > 1 ? `${cat.name} · ${cat.type}` : cat.name;
    rows[idx] = `<div class="row"><div class="row-head">
      <h3 class="row-title">${esc(label)}</h3>
      <button class="row-more" data-cat="${idx}">See all</button></div>
      <div class="strip" id="strip-${idx}"><div class="spinner"></div></div></div>`;
  });
  view.innerHTML = rows.join('');

  cats.forEach(async (cat, idx) => {
    try {
      const metas = await fetchCatalog(cat);
      const strip = document.getElementById('strip-' + idx);
      if (!strip) return;
      if (!metas.length) { strip.innerHTML = `<div class="empty" style="padding:12px">No items</div>`; return; }
      strip.innerHTML = metas.slice(0, 20).map(posterCard).join('');
      strip.querySelectorAll('[data-open]').forEach(el => {
        el.onclick = () => openDetail(el.dataset.open);
      });
    } catch (e) {
      const strip = document.getElementById('strip-' + idx);
      if (strip) strip.innerHTML = `<div class="empty" style="padding:12px">Couldn't load: ${esc(e.message)}</div>`;
    }
    done++;
  });

  view.querySelectorAll('.row-more').forEach(b => {
    b.onclick = () => openCatalog(Number(b.dataset.cat));
  });
}

async function openCatalog(catIdx) {
  const cat = catalogs()[catIdx];
  if (!cat) return;
  pushHistory();
  pageTitle.textContent = cat.name;
  backBtn.classList.remove('hidden');
  view.innerHTML = `<div class="spinner"></div>`;
  try {
    const metas = await fetchCatalog(cat);
    view.innerHTML = `<div class="grid">${metas.map(posterCard).join('')}</div>`;
    view.querySelectorAll('[data-open]').forEach(el => {
      el.onclick = () => openDetail(el.dataset.open);
    });
  } catch (e) {
    view.innerHTML = `<div class="empty"><b>Failed to load</b>${esc(e.message)}</div>`;
  }
}

async function openDetail(spec) {
  const [type, id, addon] = String(spec).split('|');
  pushHistory();
  pageTitle.textContent = 'Details';
  backBtn.classList.remove('hidden');
  view.innerHTML = `<div class="spinner"></div>`;
  try {
    const meta = await fetchMeta(type, id, addon);
    if (!meta) throw new Error('No metadata returned');
    state.currentMeta = meta;
    renderDetail(meta, type, id);
  } catch (e) {
    view.innerHTML = `<div class="empty"><b>Failed to load details</b>${esc(e.message)}</div>`;
  }
}

function renderDetail(meta, type, id) {
  const bg = meta.background || meta.poster || '';
  const desc = meta.description || '';
  const metaBits = [];
  if (meta.releaseInfo) metaBits.push(meta.releaseInfo);
  if (meta.runtime) metaBits.push(meta.runtime);
  if (meta.imdbRating) metaBits.push('IMDb ' + meta.imdbRating);
  if (meta.genres && meta.genres.length) metaBits.push(meta.genres.slice(0, 3).join(', '));

  const episodes = (meta.videos || []).filter(v => v.season !== undefined || v.episode !== undefined);
  const inLib = state.library.some(x => x.id === meta.id);

  view.innerHTML = `
    <div class="detail-hero">${bg ? `<img src="${esc(bg)}" alt="">` : ''}</div>
    <div class="detail-body">
      <h2>${esc(meta.name || 'Untitled')}</h2>
      <div class="detail-meta">${metaBits.map(b => `<span>${esc(b)}</span>`).join('')}</div>
      <p class="detail-desc">${esc(desc)}</p>
      <button class="btn" id="playMain">${episodes.length ? 'Watch episodes' : 'Find streams'}</button>
      <button class="btn secondary" id="libBtn" style="margin-top:9px">${inLib ? 'Remove from Library' : 'Add to Library'}</button>
      ${episodes.length ? `<div class="section-title">Episodes</div>
        <div id="episodes">${episodes.map(v => `
          <div class="episode" data-ep="${esc(v.id)}">
            ${v.thumbnail ? `<img loading="lazy" src="${esc(v.thumbnail)}" alt="">` : `<img alt="">`}
            <div class="episode-info">
              <b>S${esc(v.season)}E${esc(v.episode)} — ${esc(v.title || v.name || '')}</b>
              <small>${esc(v.overview || '')}</small>
            </div>
          </div>`).join('')}</div>` : ''}
    </div>`;

  $('#libBtn').onclick = () => {
    const idx = state.library.findIndex(x => x.id === meta.id);
    if (idx >= 0) { state.library.splice(idx, 1); toast('Removed from Library'); }
    else {
      state.library.unshift({ id: meta.id, type, name: meta.name, poster: meta.poster, addon: addonBaseFromMeta(meta) });
      toast('Added to Library');
    }
    saveLibrary();
    renderDetail(meta, type, id);
  };

  $('#playMain').onclick = () => {
    if (episodes.length) {
      const first = episodes[0];
      openStreams(type, first.id);
    } else {
      openStreams(type, id);
    }
  };

  view.querySelectorAll('.episode').forEach(el => {
    el.onclick = () => openStreams(type, el.dataset.ep);
  });
}

function addonBaseFromMeta(meta) {
  return meta._addon || '';
}

/* Classify whether a source can play in Safari on the phone with the PC off.
   direct  = plain HTTPS video URL Safari can stream
   maybe   = direct URL, container/codec uncertain (e.g. .mkv)
   server  = needs a server to resolve or remux (infoHash, magnet, torrent)
   external= opens another app/site, not in-app playback */
function classifyStream(s) {
  const url = String(s.url || '').trim();
  const hasHash = !!(s.infoHash || s.info_hash || s.magnet || s.magnetUrl);
  const ext = String(s.externalUrl || '').trim();

  if (url) {
    let path = url;
    try { path = new URL(url).pathname.toLowerCase(); } catch {}
    if (/\.(m3u8)(\?|$)/.test(path)) return { level: 'direct', label: 'Plays directly', why: 'HLS stream' };
    if (/\.(mp4|m4v|mov)(\?|$)/.test(path)) return { level: 'direct', label: 'Plays directly', why: 'MP4/MOV' };
    if (/\.(mkv|avi|wmv|flv|ts)(\?|$)/.test(path)) return { level: 'maybe', label: 'May need server', why: 'container may not decode on iOS' };
    return { level: 'direct', label: 'Plays directly', why: 'direct URL' };
  }
  if (hasHash) {
    if (state.serverOnline) return { level: 'server', label: 'Plays via PC server', why: 'torrent / infoHash — streamed by your PC' };
    return { level: 'server', label: 'Needs server', why: 'torrent / infoHash — Safari cannot stream it' };
  }
  if (ext) return { level: 'external', label: 'Opens externally', why: 'external link' };
  return { level: 'server', label: 'Needs server', why: 'no direct URL' };
}

async function openStreams(type, id) {
  pushHistory();
  pageTitle.textContent = 'Streams';
  backBtn.classList.remove('hidden');
  view.innerHTML = `<div class="spinner"></div>`;
  const streams = await fetchStreams(type, id);
  state.currentStreams = streams;
  if (!streams.length) {
    view.innerHTML = `<div class="empty"><b>No streams found</b>
      No installed addon returned a source for this item. Add a stream addon in the Addons tab.</div>`;
    return;
  }
  // Playable sources first, then the rest. Torrentio can return 500 rows;
  // render a capped list and let the user expand it.
  const RANK = { direct: 0, maybe: 1, external: 2, server: 3 };
  const sorted = streams
    .map((s, i) => ({ s, i, c: classifyStream(s) }))
    .sort((a, b) => RANK[a.c.level] - RANK[b.c.level] || a.i - b.i);
  const CAP = 40;
  const shown = sorted.slice(0, CAP);
  const playable = sorted.filter(x => x.c.level === 'direct' || x.c.level === 'maybe').length;

  const renderOne = ({ s, i, c }) => {
    const title = s.title || s.name || s.description || 'Source';
    const desc = s.description || s.name || '';
    return `<button class="stream" data-stream="${i}">
      <b>${esc(title)}</b>
      <span class="stream-badge ${c.level}">${esc(c.label)}</span>
      <small>${esc(desc)}</small>
    </button>`;
  };

  view.innerHTML = `<div style="padding:0 14px">
    <div class="stream-summary">${streams.length} sources · ${playable} playable without a server</div>
    <div id="streamList">${shown.map(renderOne).join('')}</div>
    ${sorted.length > CAP ? `<button class="btn secondary" id="showAllStreams" style="margin:4px 0 14px">Show all ${sorted.length}</button>` : ''}
  </div>`;

  const wire = () => {
    view.querySelectorAll('[data-stream]').forEach(el => {
      el.onclick = () => playStream(streams[Number(el.dataset.stream)]);
    });
  };
  wire();

  const more = $('#showAllStreams');
  if (more) {
    more.onclick = () => {
      $('#streamList').innerHTML = sorted.map(renderOne).join('');
      more.remove();
      wire();
    };
  }
}

/* ---------- playback ---------- */

function openInOutplayer(url) {
  window.location.href = 'outplayer://' + url;
}

async function playStream(stream) {
  const c = classifyStream(stream);
  const url = stream.url || stream.externalUrl || '';

  // Torrent source: ask the PC server to turn the infoHash into a stream URL.
  if (c.level === 'server' && (stream.infoHash || stream.info_hash)) {
    if (!state.serverOnline) {
      toast('Needs the PC server — start it, then reload');
      return;
    }
    const ih = stream.infoHash || stream.info_hash;
    toast('Asking PC server for the torrent…');
    try {
      const r = await fetch(state.serverUrl + '/api/stream/' + encodeURIComponent(ih) +
        (stream.fileIdx !== undefined ? '/' + stream.fileIdx : ''));
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const streamUrl = state.serverUrl + j.url;
      startPlayback(streamUrl, (stream.title || stream.name || j.name || '') + ' · PC server');
    } catch (e) {
      toast('Server could not start that torrent: ' + e.message);
    }
    return;
  }

  if (c.level === 'server' || !url) {
    toast('Needs a server to resolve — cannot play directly on iOS');
    return;
  }
  startPlayback(url, (stream.title || stream.name || '') + ' — ' + (stream._addon || '') + ' · ' + c.label);
}

function startPlayback(url, label) {
  // Outplayer (and VLC) can take an http(s) URL by scheme. Hand off when the
  // user prefers it; otherwise play in the built-in <video>.
  if (state.openExternal === 'outplayer' && /^https?:\/\//i.test(url)) {
    openInOutplayer(url);
    return;
  }
  const video = $('#video');
  $('#playerInfo').textContent = label;
  $('#player').classList.remove('hidden');
  video.src = url;
  video.play().catch(() => {});
}

function closePlayer() {
  const video = $('#video');
  video.pause();
  video.removeAttribute('src');
  video.load();
  $('#player').classList.add('hidden');
}

/* ---------- search ---------- */

function renderSearch() {
  pageTitle.textContent = 'Search';
  backBtn.classList.add('hidden');
  view.innerHTML = `
    <div class="input-row">
      <input id="searchInput" type="search" placeholder="Search movies, shows…" autocomplete="off">
      <button id="searchGo">Go</button>
    </div>
    <div id="searchResults"></div>`;
  const input = $('#searchInput');
  const go = async () => {
    const q = input.value.trim();
    if (!q) return;
    const box = $('#searchResults');
    box.innerHTML = `<div class="spinner"></div>`;
    const cats = catalogs().filter(c => (c.extra || []).some(e => e.name === 'search'));
    if (!cats.length) {
      box.innerHTML = `<div class="empty"><b>No searchable catalogs</b>Your addons don't expose a search catalog.</div>`;
      return;
    }
    const seen = new Set();
    const all = [];
    await Promise.all(cats.map(async (c) => {
      try {
        const metas = await fetchCatalog(c, { search: q });
        for (const m of metas) {
          if (!seen.has(m.id)) { seen.add(m.id); all.push(m); }
        }
      } catch (e) {}
    }));
    if (!all.length) {
      box.innerHTML = `<div class="empty"><b>Nothing found</b>No results for "${esc(q)}".</div>`;
      return;
    }
    box.innerHTML = `<div class="grid">${all.map(posterCard).join('')}</div>`;
    box.querySelectorAll('[data-open]').forEach(el => {
      el.onclick = () => openDetail(el.dataset.open);
    });
  };
  $('#searchGo').onclick = go;
  input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  input.focus();
}

/* ---------- library ---------- */

function renderLibrary() {
  pageTitle.textContent = 'Library';
  backBtn.classList.add('hidden');
  if (!state.library.length) {
    view.innerHTML = `<div class="empty"><b>Library is empty</b>Add items from a detail page to keep them here.</div>`;
    return;
  }
  view.innerHTML = `<div class="grid">${state.library.map(m => posterCard(m)).join('')}</div>`;
  view.querySelectorAll('[data-open]').forEach(el => {
    el.onclick = () => openDetail(el.dataset.open);
  });
}

/* ---------- addons ---------- */

function renderAddons() {
  pageTitle.textContent = 'Addons';
  backBtn.classList.add('hidden');
  const list = state.addons.map(a => {
    const m = a.manifest;
    const types = [...new Set((m.catalogs || []).map(c => c.type))];
    return `<div class="addon">
      <b>${esc(m.name)}</b>
      <p>${esc(m.description || '')}</p>
      <div class="addon-tags">${types.map(t => `<span>${esc(t)}</span>`).join('')}
        ${(m.resources || []).map(r => `<span>${esc(typeof r === 'string' ? r : r.name)}</span>`).join('')}</div>
      <div class="addon-actions">
        <button data-rm="${esc(addonBase(a))}" class="danger">Remove</button>
      </div>
    </div>`;
  }).join('');

  view.innerHTML = `
    <div class="section-title">PC server</div>
    <div class="server-status ${state.serverOnline ? 'online' : 'offline'}">
      ${state.serverOnline
        ? `Connected${state.serverUrl ? ' · ' + esc(state.serverUrl) : ''}`
        : 'Not connected — torrent rows stay red until the server is running'}
    </div>
    <div class="section-title">Player</div>
    <div class="player-choice">
      <button class="player-opt ${state.openExternal === 'builtin' ? 'active' : ''}" data-player="builtin">Built-in player</button>
      <button class="player-opt ${state.openExternal === 'outplayer' ? 'active' : ''}" data-player="outplayer">Open in Outplayer</button>
    </div>
    <div class="section-title">Install an addon</div>
    <div class="input-row">
      <input id="addonUrl" type="url" placeholder="https://addon.example.com/manifest.json" autocomplete="off">
      <button id="addonAdd">Add</button>
    </div>
    <div class="section-title">Installed (${state.addons.length})</div>
    ${list || `<div class="empty">No addons installed yet.</div>`}`;

  view.querySelectorAll('[data-player]').forEach(b => {
    b.onclick = () => { saveOpenExternal(b.dataset.player); renderAddons(); toast('Player: ' + (b.dataset.player === 'outplayer' ? 'Outplayer' : 'Built-in')); };
  });

  $('#addonAdd').onclick = async () => {
    let url = $('#addonUrl').value.trim();
    if (!url) return;
    url = url.replace(/\/manifest\.json$/i, '').replace(/\/+$/, '');
    toast('Checking addon…');
    try {
      const manifest = await fetchManifest(url);
      addAddon(url, manifest);
      toast('Installed: ' + manifest.name);
      renderAddons();
    } catch (e) {
      toast('Failed: ' + e.message);
    }
  };
  view.querySelectorAll('[data-rm]').forEach(b => {
    b.onclick = () => { removeAddon(b.dataset.rm); renderAddons(); toast('Removed'); };
  });
}

/* ---------- navigation ---------- */

function pushHistory() {
  state.history.push({ view: state.view });
}

function goBack() {
  const prev = state.history.pop();
  if (!prev) { switchTab('home'); return; }
  switchTab(prev.view, true);
}

function switchTab(tab, skipHistory) {
  state.view = tab;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  if (!skipHistory) state.history = [];
  if (tab === 'home') renderHome();
  else if (tab === 'search') renderSearch();
  else if (tab === 'library') renderLibrary();
  else if (tab === 'addons') renderAddons();
}

/* ---------- boot ---------- */

function boot() {
  load();
  document.querySelectorAll('.tab').forEach(t => {
    t.onclick = () => switchTab(t.dataset.tab);
  });
  backBtn.onclick = goBack;
  $('#searchBtn').onclick = () => switchTab('search');
  $('#closePlayer').onclick = closePlayer;

  // seed a couple of well-known public addon endpoints if first run
  if (!state.addons.length) {
    // no auto-install: user adds their own addon URLs
  }
  switchTab('home');

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  detectServer().then(ok => {
    if (ok) toast('PC server connected');
    if (state.view === 'addons') renderAddons();
  });
}

boot();
