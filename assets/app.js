(function () {
  'use strict';

  var DATA_URL = 'data/companies.json';
  var STORAGE_KEY = 'applybook.tracker.v1';
  var PAGE_SIZE = 30;

  var SEGMENTS = { gcc: 'GCC', mnc: 'MNC', startup: 'STARTUP', pbc: 'PBC' };
  var TECH_AREAS = {
    swe: 'SWE',
    ml: 'ML/AI',
    data: 'DATA',
    cloud: 'CLOUD/DEVOPS',
    sre: 'SRE/INFRA',
    security: 'SECURITY',
    mobile: 'MOBILE',
    embedded: 'EMBEDDED'
  };
  var TECH_ORDER = Object.keys(TECH_AREAS);
  var STATUSES = {
    saved: 'SAVED',
    applied: 'APPLIED',
    interview: 'INTERVIEW',
    offer: 'OFFER',
    rejected: 'REJECTED',
    withdrawn: 'WITHDRAWN'
  };
  var STATUS_ORDER = Object.keys(STATUSES);
  var DUE_STATUSES = { saved: true, applied: true, interview: true };
  var MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

  var ROUTES = {
    jobs: {
      eyebrow: '01 / JOBS',
      title: 'JOBS',
      documentTitle: 'Jobs — ApplyBook',
      desc: 'Regular, non-internship tech roles. Every link goes to the company’s official careers portal — use the location filter there for India roles where needed.'
    },
    internships: {
      eyebrow: '02 / INTERNSHIPS',
      title: 'INTERNSHIPS',
      documentTitle: 'Internships — ApplyBook',
      desc: 'Internship and early-career links, with dedicated pages first. Where no dedicated page exists, the row links to the careers portal and says so.'
    },
    tracker: {
      eyebrow: '03 / TRACKER',
      title: 'TRACKER',
      documentTitle: 'Tracker — ApplyBook'
    }
  };

  var state = {
    companies: [],
    byId: new Map(),
    meta: {},
    route: 'jobs',
    loadError: false,
    filters: {
      q: '',
      segment: 'all',
      tech: 'all',
      city: 'all',
      sector: 'all',
      dedicatedOnly: false,
      limit: PAGE_SIZE
    },
    tracker: {},
    trackerFilters: { q: '', status: 'all' },
    editingId: null,
    confirmAction: null,
    importEntries: null,
    toastTimer: 0,
    focusSelector: null
  };

  function $(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function normalize(value) {
    return String(value == null ? '' : value)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  function setText(id, text) {
    var el = $(id);
    if (el) el.textContent = text;
  }

  function pad3(n) {
    return String(n).padStart(3, '0');
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function isISODate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
    var d = new Date(value + 'T00:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }

  function isoDate(value) {
    var s = String(value == null ? '' : value).slice(0, 10);
    return isISODate(s) ? s : '';
  }

  function formatDot(value) {
    var iso = isoDate(value);
    if (!iso) return '—';
    var p = iso.split('-');
    return p[2] + '.' + p[1] + '.' + p[0];
  }

  function formatDotShort(value) {
    var iso = isoDate(value);
    if (!iso) return '—';
    var p = iso.split('-');
    return p[2] + '.' + p[1] + '.' + p[0].slice(2);
  }

  function formatShort(value) {
    var iso = isoDate(value);
    if (!iso) return '—';
    var p = iso.split('-');
    return p[2] + ' ' + MONTHS[Number(p[1]) - 1] + ' ' + p[0];
  }

  function safeTimestamp(value) {
    if (typeof value === 'string' && value) {
      var t = Date.parse(value);
      if (!Number.isNaN(t)) return new Date(t).toISOString();
    }
    return new Date().toISOString();
  }

  function monogram(name) {
    var cleaned = String(name || '')
      .replace(/R&D/gi, ' ')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/[.&'’]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    var generic = {
      india: true, global: true, tech: true, technologies: true, technology: true,
      labs: true, software: true, systems: true, solutions: true, services: true,
      'r&d': true, in: true, the: true, group: true, company: true, consumer: true,
      marketing: true, financial: true, sciences: true, analytics: true, enterprise: true
    };
    var words = cleaned.split(' ').filter(function (w) {
      return w && !generic[w.toLowerCase()];
    });
    if (!words.length) {
      words = cleaned.split(' ').filter(Boolean);
    }
    if (!words.length) return 'AB';
    if (words.length >= 2) {
      return (words[0].charAt(0) + words[1].charAt(0)).toUpperCase();
    }
    return words[0].slice(0, 2).toUpperCase();
  }

  function addOption(select, value, label) {
    var opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    select.appendChild(opt);
  }

  function resetSelect(select, allLabel) {
    select.innerHTML = '';
    addOption(select, 'all', allLabel);
  }

  function prepareCompany(raw) {
    var c = Object.assign({}, raw);
    var techLabels = (c.techAreas || []).map(function (a) { return TECH_AREAS[a] || a; });
    c._search = normalize([
      c.name,
      c.id,
      SEGMENTS[c.segment] || c.segment,
      (c.sectors || []).join(' '),
      techLabels.join(' '),
      (c.indiaLocations || []).join(' '),
      c.note || ''
    ].join(' '));
    return c;
  }

  /* ---------- Data loading ---------- */

  function init() {
    bindStaticEvents();
    populateStaticSelects();
    state.tracker = loadTracker();
    updateTrackerChrome();
    loadData();
  }

  function loadData() {
    fetch(DATA_URL, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (payload) {
        if (!payload || !Array.isArray(payload.companies)) {
          throw new Error('Invalid data file');
        }
        state.companies = payload.companies.map(prepareCompany);
        state.byId = new Map(state.companies.map(function (c) { return [c.id, c]; }));
        state.meta = payload.meta || {};
        hydrateMeta();
        populateFilterSelects();
        pruneTracker();
        updateTrackerChrome();
        handleRoute(true);
      })
      .catch(function (err) {
        console.error('ApplyBook: failed to load index', err);
        state.loadError = true;
        handleRoute(true);
      });
  }

  function hydrateMeta() {
    var total = state.companies.length;
    var counts = { all: total, gcc: 0, mnc: 0, startup: 0, pbc: 0 };
    var latest = '';
    state.companies.forEach(function (c) {
      if (Object.prototype.hasOwnProperty.call(counts, c.segment)) counts[c.segment] += 1;
      var v = isoDate(c.lastVerified);
      if (v && v > latest) latest = v;
    });
    var updated = isoDate(state.meta.updatedAt) || latest;

    setText('topline-scope', 'INDIA · ' + total + ' COMPANIES · 4 SEGMENTS');
    setText('topline-date', formatDot(updated));
    setText('stat-total', String(total));
    setText('stat-checked', formatDotShort(updated));
    setText('footer-date', 'DATA CHECKED ' + formatDot(updated));
    setText('tab-jobs-count', String(total));
    setText('tab-internships-count', String(total));

    document.querySelectorAll('#segment-row [data-count]').forEach(function (el) {
      var key = el.getAttribute('data-count');
      el.textContent = String(counts[key] || 0);
    });
  }

  function populateStaticSelects() {
    var entryStatus = $('entry-status');
    entryStatus.innerHTML = '';
    STATUS_ORDER.forEach(function (s) {
      addOption(entryStatus, s, STATUSES[s]);
    });

    var trackerStatus = $('tracker-status-filter');
    resetSelect(trackerStatus, 'ALL');
    STATUS_ORDER.forEach(function (s) {
      addOption(trackerStatus, s, STATUSES[s]);
    });
  }

  function populateFilterSelects() {
    var techSelect = $('filter-tech');
    resetSelect(techSelect, 'ALL');
    TECH_ORDER.forEach(function (a) {
      var present = state.companies.some(function (c) {
        return Array.isArray(c.techAreas) && c.techAreas.indexOf(a) !== -1;
      });
      if (present) addOption(techSelect, a, TECH_AREAS[a]);
    });

    var citySet = new Set();
    var sectorSet = new Set();
    state.companies.forEach(function (c) {
      (c.indiaLocations || []).forEach(function (city) { citySet.add(city); });
      (c.sectors || []).forEach(function (sector) { sectorSet.add(sector); });
    });

    var cities = Array.from(citySet).sort(function (a, b) { return a.localeCompare(b); });
    var sectors = Array.from(sectorSet).sort(function (a, b) { return a.localeCompare(b); });

    var citySelect = $('filter-city');
    resetSelect(citySelect, 'ALL');
    cities.forEach(function (city) { addOption(citySelect, city, city); });

    var sectorSelect = $('filter-sector');
    resetSelect(sectorSelect, 'ALL');
    sectors.forEach(function (sector) { addOption(sectorSelect, sector, sector); });
  }

  /* ---------- Routing ---------- */

  function routeFromHash() {
    var raw = location.hash.replace(/^#\/?/, '').split(/[?/]/)[0];
    return Object.prototype.hasOwnProperty.call(ROUTES, raw) ? raw : 'jobs';
  }

  function showOnly(viewId) {
    ['view-loading', 'view-directory', 'view-tracker', 'view-error'].forEach(function (id) {
      var el = $(id);
      if (el) el.hidden = id !== viewId;
    });
  }

  function handleRoute(initial) {
    var route = routeFromHash();
    state.route = route;
    if (location.hash !== '#/' + route) {
      history.replaceState(null, '', '#/' + route);
    }

    document.querySelectorAll('.tab').forEach(function (tab) {
      if (tab.getAttribute('data-route') === route) {
        tab.setAttribute('aria-current', 'page');
      } else {
        tab.removeAttribute('aria-current');
      }
    });

    if (state.loadError) {
      showOnly('view-error');
      document.title = 'Load error — ApplyBook';
      return;
    }

    if (route === 'tracker') {
      showOnly('view-tracker');
      document.title = ROUTES.tracker.documentTitle;
      renderTracker();
    } else {
      showOnly('view-directory');
      document.title = ROUTES[route].documentTitle;
      renderDirectoryHeader();
      renderDirectory();
    }

    if (!initial) window.scrollTo(0, 0);
  }

  function renderCurrentView() {
    if (state.route === 'tracker') renderTracker();
    else renderDirectory();
  }

  function closeAllDialogs() {
    ['track-dialog', 'confirm-dialog', 'import-dialog'].forEach(function (id) {
      var dlg = $(id);
      if (dlg && dlg.open) dlg.close();
    });
  }

  function focusAfterRender() {
    var selector = state.focusSelector;
    if (!selector) return;
    state.focusSelector = null;
    var target = document.querySelector(selector);
    if (target && typeof target.focus === 'function') target.focus();
  }

  /* ---------- Directory view ---------- */

  function renderDirectoryHeader() {
    var r = ROUTES[state.route];
    setText('dir-eyebrow', r.eyebrow);
    setText('dir-title', r.title);
    setText('dir-desc', r.desc);
    setText('dir-total', state.companies.length + ' COMPANIES');
    $('dedicated-field').hidden = state.route !== 'internships';
    $('filters').classList.toggle('is-jobs', state.route !== 'internships');
    syncControls();
  }

  function hasActiveFilters() {
    var f = state.filters;
    return Boolean(f.q.trim()) ||
      f.segment !== 'all' ||
      f.tech !== 'all' ||
      f.city !== 'all' ||
      f.sector !== 'all' ||
      (state.route === 'internships' && f.dedicatedOnly);
  }

  function syncControls() {
    var f = state.filters;
    var search = $('search');
    if (search.value !== f.q) search.value = f.q;

    document.querySelectorAll('#segment-row .seg-btn').forEach(function (btn) {
      btn.setAttribute('aria-pressed', String(btn.getAttribute('data-segment') === f.segment));
    });

    $('filter-tech').value = f.tech;
    $('filter-city').value = f.city;
    $('filter-sector').value = f.sector;
    $('filter-dedicated').checked = f.dedicatedOnly;
    $('clear-filters').disabled = !hasActiveFilters();
  }

  function clearDirectoryFilters() {
    state.filters.q = '';
    state.filters.segment = 'all';
    state.filters.tech = 'all';
    state.filters.city = 'all';
    state.filters.sector = 'all';
    state.filters.dedicatedOnly = false;
    state.filters.limit = PAGE_SIZE;
    syncControls();
    renderDirectory();
  }

  function directoryRow(c, number, route) {
    var entry = state.tracker[c.id];
    var techHtml = (c.techAreas || []).map(function (a) {
      return '<span class="tag">' + esc(TECH_AREAS[a] || a) + '</span>';
    }).join('');
    var offices = (c.indiaLocations || []).map(esc).join(' / ');
    var meta = '<span class="seg-stamp">' + esc(SEGMENTS[c.segment] || c.segment) + '</span>' +
      '<span>' + esc((c.sectors || []).join(' / ')) + '</span>';
    var noteHtml = c.note ? '<p class="link-note">' + esc(c.note) + '</p>' : '';
    var linkHtml;

    if (route === 'internships') {
      if (c.internshipLinkType === 'fallback') {
        linkHtml = '<a class="link-btn link-btn-outline" href="' + esc(c.internshipsUrl) + '" target="_blank" rel="noopener noreferrer" aria-label="Open careers portal for ' + esc(c.name) + ' — no dedicated internship page found (opens in new tab)">CHECK CAREERS <span aria-hidden="true">↗</span></a>' +
          '<p class="link-note link-note-fallback">NO DEDICATED INTERNSHIP PAGE — CHECK CAREERS PORTAL</p>' + noteHtml;
      } else if (c.internshipLinkType === 'early-careers') {
        linkHtml = '<a class="link-btn link-btn-primary" href="' + esc(c.internshipsUrl) + '" target="_blank" rel="noopener noreferrer" aria-label="Open early careers page for ' + esc(c.name) + ' (opens in new tab)">EARLY CAREERS <span aria-hidden="true">↗</span></a>' + noteHtml;
      } else {
        linkHtml = '<a class="link-btn link-btn-primary" href="' + esc(c.internshipsUrl) + '" target="_blank" rel="noopener noreferrer" aria-label="Open internships page for ' + esc(c.name) + ' (opens in new tab)">INTERNSHIPS <span aria-hidden="true">↗</span></a>' + noteHtml;
      }
    } else {
      linkHtml = '<a class="link-btn link-btn-primary" href="' + esc(c.careersUrl) + '" target="_blank" rel="noopener noreferrer" aria-label="Open careers portal for ' + esc(c.name) + ' (opens in new tab)">CAREERS <span aria-hidden="true">↗</span></a>' + noteHtml;
    }

    var trackLabel = entry ? STATUSES[entry.status] : '+ TRACK';
    var trackAria = entry
      ? 'Edit tracker entry for ' + esc(c.name) + ' — current status ' + STATUSES[entry.status]
      : 'Track ' + esc(c.name);

    return '<tr data-company-id="' + esc(c.id) + '">' +
      '<td class="cell-index" data-label="#">' + pad3(number) + '</td>' +
      '<td class="cell-company" data-label="Company">' +
        '<div class="co">' +
          '<span class="mono-badge" aria-hidden="true">' + esc(monogram(c.name)) + '</span>' +
          '<div class="co-body">' +
            '<span class="co-name">' + esc(c.name) + '</span>' +
            '<span class="co-meta">' + meta + '</span>' +
          '</div>' +
        '</div>' +
      '</td>' +
      '<td class="cell-tech" data-label="Tech areas"><div class="tags">' + techHtml + '</div></td>' +
      '<td class="cell-offices" data-label="Offices"><p class="offices">' + offices + '</p></td>' +
      '<td class="cell-links" data-label="Link"><div class="link-cell">' + linkHtml + '</div></td>' +
      '<td class="cell-track" data-label="Track"><button type="button" class="track-btn' + (entry ? ' is-tracked' : '') + '" data-track-id="' + esc(c.id) + '" aria-label="' + trackAria + '">' + esc(trackLabel) + '</button></td>' +
    '</tr>';
  }

  function renderDirectory() {
    var route = state.route;
    var f = state.filters;
    var q = normalize(f.q.trim());

    var list = state.companies.filter(function (c) {
      if (f.segment !== 'all' && c.segment !== f.segment) return false;
      if (f.tech !== 'all' && (c.techAreas || []).indexOf(f.tech) === -1) return false;
      if (f.city !== 'all' && (c.indiaLocations || []).indexOf(f.city) === -1) return false;
      if (f.sector !== 'all' && (c.sectors || []).indexOf(f.sector) === -1) return false;
      if (route === 'internships' && f.dedicatedOnly && c.internshipLinkType === 'fallback') return false;
      if (q && c._search.indexOf(q) === -1) return false;
      return true;
    });

    var rank = { dedicated: 0, 'early-careers': 1, fallback: 2 };
    if (route === 'internships') {
      list.sort(function (a, b) {
        var ra = Object.prototype.hasOwnProperty.call(rank, a.internshipLinkType) ? rank[a.internshipLinkType] : 9;
        var rb = Object.prototype.hasOwnProperty.call(rank, b.internshipLinkType) ? rank[b.internshipLinkType] : 9;
        if (ra !== rb) return ra - rb;
        return a.name.localeCompare(b.name);
      });
    } else {
      list.sort(function (a, b) { return a.name.localeCompare(b.name); });
    }

    var total = list.length;
    var shown = Math.min(f.limit, total);
    var visible = list.slice(0, shown);

    $('directory-body').innerHTML = visible.map(function (c, i) {
      return directoryRow(c, i + 1, route);
    }).join('');

    $('directory-wrap').hidden = total === 0;
    $('directory-empty').hidden = total !== 0;
    $('result-summary').textContent = total === 0
      ? '0 MATCHING'
      : 'SHOWING 001–' + pad3(shown) + ' OF ' + pad3(total);
    $('list-sort').textContent = route === 'internships'
      ? 'DEDICATED PAGES FIRST / THEN A–Z'
      : 'SORTED A–Z';

    var more = total - shown;
    $('load-wrap').hidden = more <= 0;
    if (more > 0) {
      $('load-more').textContent = 'LOAD ' + Math.min(PAGE_SIZE, more) + ' MORE — ' + shown + ' OF ' + total + ' SHOWN';
    }
    $('list-end').hidden = !(total > 0 && more <= 0);
    $('list-end').textContent = total > 0 ? 'END OF INDEX — ' + total + (total === 1 ? ' ENTRY' : ' ENTRIES') + ' SHOWN' : '';

    syncControls();
    focusAfterRender();
  }

  /* ---------- Tracker storage ---------- */

  function sanitizeEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var companyId = typeof raw.companyId === 'string' ? raw.companyId.trim() : '';
    if (!companyId) return null;
    var status = typeof raw.status === 'string' && Object.prototype.hasOwnProperty.call(STATUSES, raw.status) ? raw.status : null;
    if (!status) return null;
    var createdAt = safeTimestamp(raw.createdAt);
    var updatedAt = raw.updatedAt ? safeTimestamp(raw.updatedAt) : createdAt;
    return {
      companyId: companyId,
      status: status,
      role: typeof raw.role === 'string' ? raw.role.trim().slice(0, 120) : '',
      nextStep: typeof raw.nextStep === 'string' ? raw.nextStep.trim().slice(0, 160) : '',
      followUp: typeof raw.followUp === 'string' && isISODate(raw.followUp) ? raw.followUp : '',
      notes: typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 2000) : '',
      createdAt: createdAt,
      updatedAt: updatedAt
    };
  }

  function loadTracker() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      var entries = parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object' && !Array.isArray(parsed.entries)
        ? parsed.entries
        : {};
      var out = {};
      Object.keys(entries).forEach(function (key) {
        var item = entries[key];
        if (!item || typeof item !== 'object') return;
        var candidate = Object.assign({}, item);
        if (!candidate.companyId) candidate.companyId = key;
        var clean = sanitizeEntry(candidate);
        if (clean) out[clean.companyId] = clean;
      });
      return out;
    } catch (err) {
      return {};
    }
  }

  function persistTracker() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, entries: state.tracker }));
      return true;
    } catch (err) {
      showToast('COULD NOT SAVE — BROWSER STORAGE UNAVAILABLE');
      return false;
    }
  }

  function pruneTracker() {
    var changed = false;
    Object.keys(state.tracker).forEach(function (id) {
      if (!state.byId.has(id)) {
        delete state.tracker[id];
        changed = true;
      }
    });
    if (changed) persistTracker();
  }

  function updateTrackerChrome() {
    var count = Object.keys(state.tracker).length;
    setText('tab-tracker-count', String(count));
    setText('stat-tracked', String(count));
  }

  /* ---------- Tracker view ---------- */

  function trackerRow(entry) {
    var c = state.byId.get(entry.companyId);
    var today = todayISO();
    var followHtml = '—';

    if (entry.followUp) {
      followHtml = '<time class="follow-date" datetime="' + esc(entry.followUp) + '">' + esc(formatShort(entry.followUp)) + '</time>';
      if (DUE_STATUSES[entry.status] && entry.followUp <= today) {
        var isToday = entry.followUp === today;
        followHtml += '<br><span class="due-stamp' + (isToday ? ' is-today' : '') + '">' + (isToday ? 'TODAY' : 'OVERDUE') + '</span>';
      }
    }

    var statusOptions = STATUS_ORDER.map(function (s) {
      return '<option value="' + s + '"' + (entry.status === s ? ' selected' : '') + '>' + STATUSES[s] + '</option>';
    }).join('');

    return '<tr data-entry-id="' + esc(c.id) + '">' +
      '<td class="cell-company" data-label="Company">' +
        '<div class="co">' +
          '<span class="mono-badge" aria-hidden="true">' + esc(monogram(c.name)) + '</span>' +
          '<div class="co-body">' +
            '<span class="co-name">' + esc(c.name) + '</span>' +
            '<span class="co-meta"><span class="seg-stamp">' + esc(SEGMENTS[c.segment] || c.segment) + '</span><span>' + esc((c.sectors || []).join(' / ')) + '</span></span>' +
          '</div>' +
        '</div>' +
      '</td>' +
      '<td data-label="Role"><p class="cell-text' + (entry.role ? '' : ' is-empty') + '">' + esc(entry.role || '—') + '</p></td>' +
      '<td class="cell-status" data-label="Status"><select class="status-select" data-status-id="' + esc(c.id) + '" aria-label="Status for ' + esc(c.name) + '">' + statusOptions + '</select></td>' +
      '<td data-label="Next step"><p class="cell-text' + (entry.nextStep ? '' : ' is-empty') + '">' + esc(entry.nextStep || '—') + '</p></td>' +
      '<td data-label="Follow-up">' + followHtml + '</td>' +
      '<td data-label="Notes">' + (entry.notes ? '<span class="notes-text" title="' + esc(entry.notes) + '">' + esc(entry.notes) + '</span>' : '<span class="cell-text is-empty">—</span>') + '</td>' +
      '<td class="cell-actions" data-label="Actions"><div class="row-actions">' +
        '<button type="button" class="mini-btn" data-edit-id="' + esc(c.id) + '" aria-label="Edit tracker entry for ' + esc(c.name) + '">EDIT</button>' +
        '<a class="mini-btn" href="' + esc(c.careersUrl) + '" target="_blank" rel="noopener noreferrer" aria-label="Open careers portal for ' + esc(c.name) + ' (opens in new tab)">OPEN ↗</a>' +
      '</div></td>' +
    '</tr>';
  }

  function renderTracker() {
    var all = Object.keys(state.tracker).map(function (id) { return state.tracker[id]; }).filter(function (e) {
      return state.byId.has(e.companyId);
    });

    var stats = { tracked: all.length, saved: 0, applied: 0, interview: 0, offer: 0, closed: 0 };
    all.forEach(function (e) {
      if (e.status === 'rejected' || e.status === 'withdrawn') stats.closed += 1;
      else stats[e.status] += 1;
    });
    document.querySelectorAll('#tracker-stats [data-stat]').forEach(function (el) {
      el.textContent = String(stats[el.getAttribute('data-stat')] || 0);
    });
    setText('tracker-total', all.length + ' TRACKED');
    $('export-tracker').disabled = all.length === 0;
    $('clear-tracker').disabled = all.length === 0;

    var q = normalize(state.trackerFilters.q.trim());
    var sf = state.trackerFilters.status;
    var list = all.filter(function (e) {
      if (sf !== 'all' && e.status !== sf) return false;
      if (!q) return true;
      var c = state.byId.get(e.companyId);
      var hay = normalize([
        c.name,
        (c.sectors || []).join(' '),
        e.role,
        e.nextStep,
        e.notes,
        STATUSES[e.status]
      ].join(' '));
      return hay.indexOf(q) !== -1;
    });

    list.sort(function (a, b) {
      var af = a.followUp || '9999-99-99';
      var bf = b.followUp || '9999-99-99';
      if (af !== bf) return af < bf ? -1 : 1;
      return state.byId.get(a.companyId).name.localeCompare(state.byId.get(b.companyId).name);
    });

    var today = todayISO();
    var dueCount = all.filter(function (e) {
      return DUE_STATUSES[e.status] && e.followUp && e.followUp <= today;
    }).length;

    setText('tracker-due', all.length
      ? (dueCount ? dueCount + ' FOLLOW-UP' + (dueCount === 1 ? '' : 'S') + ' DUE / OVERDUE' : 'NO FOLLOW-UPS DUE')
      : '');

    var noMatch = all.length > 0 && list.length === 0;
    $('tracker-empty').hidden = all.length !== 0;
    $('tracker-no-match').hidden = !noMatch;
    $('tracker-wrap').hidden = list.length === 0;
    $('tracker-summary').textContent = all.length === 0
      ? 'NOTHING TRACKED YET'
      : noMatch
        ? 'NO MATCHING ENTRIES'
        : 'SHOWING ' + pad2(list.length) + ' OF ' + pad2(all.length) + ' TRACKED';

    $('tracker-body').innerHTML = list.map(trackerRow).join('');
    focusAfterRender();
  }

  /* ---------- Track dialog ---------- */

  function openTrackDialog(companyId) {
    var c = state.byId.get(companyId);
    if (!c) return;
    var entry = state.tracker[companyId];
    state.editingId = companyId;

    setText('track-dialog-kicker', entry ? 'EDIT TRACKER ENTRY' : 'ADD TO TRACKER');
    setText('track-dialog-title', c.name);
    setText('track-dialog-meta', '[' + (SEGMENTS[c.segment] || c.segment) + '] ' +
      (c.sectors || []).join(' / ') + ' · ' + (c.indiaLocations || []).join(' / '));

    $('entry-status').value = entry ? entry.status : 'saved';
    $('entry-role').value = entry ? entry.role : '';
    $('entry-next').value = entry ? entry.nextStep : '';
    $('entry-followup').value = entry ? entry.followUp : '';
    $('entry-notes').value = entry ? entry.notes : '';
    $('entry-save').textContent = entry ? 'SAVE ENTRY' : 'ADD TO TRACKER';
    $('entry-remove').hidden = !entry;

    $('track-careers-link').href = c.careersUrl;
    var internshipsLink = $('track-internships-link');
    if (c.internshipsUrl && c.internshipsUrl !== c.careersUrl) {
      internshipsLink.hidden = false;
      internshipsLink.href = c.internshipsUrl;
      internshipsLink.textContent = c.internshipLinkType === 'early-careers' ? 'EARLY CAREERS PAGE ↗' : 'INTERNSHIPS PAGE ↗';
    } else {
      internshipsLink.hidden = true;
      internshipsLink.removeAttribute('href');
    }

    var dlg = $('track-dialog');
    if (!dlg.open) dlg.showModal();
    $('entry-status').focus();
  }

  function saveTrackForm(event) {
    event.preventDefault();
    var id = state.editingId;
    var c = state.byId.get(id);
    if (!c) {
      $('track-dialog').close();
      return;
    }

    var existing = state.tracker[id];
    var now = new Date().toISOString();
    var statusValue = $('entry-status').value;
    var followUp = $('entry-followup').value;

    var entry = {
      companyId: id,
      status: Object.prototype.hasOwnProperty.call(STATUSES, statusValue) ? statusValue : 'saved',
      role: $('entry-role').value.trim().slice(0, 120),
      nextStep: $('entry-next').value.trim().slice(0, 160),
      followUp: isISODate(followUp) ? followUp : '',
      notes: $('entry-notes').value.trim().slice(0, 2000),
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now
    };

    state.tracker[id] = entry;
    var saved = persistTracker();
    updateTrackerChrome();
    $('track-dialog').close();

    state.focusSelector = state.route === 'tracker'
      ? '[data-edit-id="' + id + '"]'
      : '[data-track-id="' + id + '"]';
    renderCurrentView();

    if (saved) {
      showToast((existing ? 'ENTRY SAVED — ' : 'ADDED TO TRACKER — ') + c.name.toUpperCase());
    }
  }

  function confirmRemoveEntry() {
    var id = state.editingId;
    var c = state.byId.get(id);
    if (!c) return;
    openConfirm({
      title: 'REMOVE ENTRY',
      copy: 'Remove the tracker entry for ' + c.name + '? This cannot be undone.',
      okLabel: 'REMOVE ENTRY',
      onConfirm: function () {
        delete state.tracker[id];
        var saved = persistTracker();
        updateTrackerChrome();
        if ($('track-dialog').open) $('track-dialog').close();
        state.focusSelector = state.route === 'tracker' ? '#tracker-search' : '[data-track-id="' + id + '"]';
        renderCurrentView();
        if (saved) showToast('REMOVED — ' + c.name.toUpperCase());
      }
    });
  }

  function updateStatusFromSelect(id, value) {
    var entry = state.tracker[id];
    var c = state.byId.get(id);
    if (!entry || !c || !Object.prototype.hasOwnProperty.call(STATUSES, value)) return;
    entry.status = value;
    entry.updatedAt = new Date().toISOString();
    var saved = persistTracker();
    updateTrackerChrome();
    state.focusSelector = '[data-status-id="' + id + '"]';
    renderTracker();
    if (saved) showToast(c.name.toUpperCase() + ' — ' + STATUSES[value]);
  }

  /* ---------- Confirm dialog ---------- */

  function openConfirm(options) {
    setText('confirm-title', options.title || 'CONFIRM');
    setText('confirm-copy', options.copy || '');
    setText('confirm-ok', options.okLabel || 'CONFIRM');
    state.confirmAction = options.onConfirm || null;
    var dlg = $('confirm-dialog');
    if (!dlg.open) dlg.showModal();
    $('confirm-cancel').focus();
  }

  function confirmClearTracker() {
    var count = Object.keys(state.tracker).length;
    if (!count) return;
    openConfirm({
      title: 'CLEAR TRACKER',
      copy: 'Remove all ' + count + ' tracked ' + (count === 1 ? 'entry' : 'entries') + ' from this browser? This cannot be undone. Export a backup first if you need one.',
      okLabel: 'CLEAR ALL',
      onConfirm: function () {
        state.tracker = {};
        var saved = persistTracker();
        updateTrackerChrome();
        renderTracker();
        if (saved) showToast('TRACKER CLEARED');
      }
    });
  }

  /* ---------- Export / import ---------- */

  function exportTracker() {
    var entries = Object.keys(state.tracker).map(function (id) { return state.tracker[id]; });
    if (!entries.length) return;
    var payload = {
      app: 'ApplyBook',
      version: 1,
      exportedAt: new Date().toISOString(),
      entries: entries
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'applybook-tracker-' + todayISO() + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast('EXPORTED ' + entries.length + ' ' + (entries.length === 1 ? 'ENTRY' : 'ENTRIES'));
  }

  function parseImport(text) {
    var raw;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      return null;
    }
    var arr = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.entries) ? raw.entries : null);
    if (!arr) return null;
    var out = {};
    arr.forEach(function (item) {
      var entry = sanitizeEntry(item);
      if (!entry || !state.byId.has(entry.companyId)) return;
      var prev = out[entry.companyId];
      if (!prev || entry.updatedAt >= prev.updatedAt) out[entry.companyId] = entry;
    });
    return Object.keys(out).length ? out : null;
  }

  function handleImportFile(event) {
    var input = event.target;
    var file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      showToast('IMPORT FAILED — FILE TOO LARGE');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var entries = parseImport(String(reader.result || ''));
      if (!entries) {
        showToast('IMPORT FAILED — NO VALID ENTRIES FOUND');
        return;
      }
      var count = Object.keys(entries).length;
      state.importEntries = entries;
      setText('import-copy', count + ' valid ' + (count === 1 ? 'entry' : 'entries') +
        ' found. MERGE keeps the newer version of each entry and adds new ones. REPLACE discards your current tracker and uses the imported file.');
      var dlg = $('import-dialog');
      if (!dlg.open) dlg.showModal();
    };
    reader.onerror = function () {
      showToast('IMPORT FAILED — COULD NOT READ FILE');
    };
    reader.readAsText(file);
  }

  function applyImport(mode) {
    var imported = state.importEntries;
    if (!imported) return;
    var added = 0;
    var updated = 0;

    if (mode === 'replace') {
      state.tracker = Object.assign({}, imported);
      added = Object.keys(imported).length;
    } else {
      Object.keys(imported).forEach(function (id) {
        var entry = imported[id];
        var existing = state.tracker[id];
        if (!existing) {
          state.tracker[id] = entry;
          added += 1;
        } else if (entry.updatedAt >= existing.updatedAt) {
          state.tracker[id] = entry;
          updated += 1;
        }
      });
    }

    state.importEntries = null;
    $('import-dialog').close();
    var saved = persistTracker();
    updateTrackerChrome();
    renderTracker();
    if (saved) {
      showToast(mode === 'replace'
        ? 'TRACKER REPLACED — ' + added + ' ' + (added === 1 ? 'ENTRY' : 'ENTRIES')
        : 'IMPORTED — ' + added + ' ADDED, ' + updated + ' UPDATED');
    }
  }

  function onStorage(event) {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    state.tracker = loadTracker();
    if (state.byId.size) pruneTracker();
    updateTrackerChrome();
    if (state.loadError) return;
    if (state.route === 'tracker') renderTracker();
    else renderDirectory();
    showToast('TRACKER UPDATED IN ANOTHER TAB');
  }

  /* ---------- Toast ---------- */

  function showToast(message) {
    var toast = $('toast');
    toast.textContent = message;
    toast.hidden = false;
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () {
      toast.hidden = true;
    }, 3400);
  }

  /* ---------- Events ---------- */

  function bindStaticEvents() {
    window.addEventListener('hashchange', function () {
      closeAllDialogs();
      handleRoute(false);
    });

    window.addEventListener('storage', onStorage);

    $('filters').addEventListener('submit', function (event) {
      event.preventDefault();
    });

    $('search').addEventListener('input', function (event) {
      state.filters.q = event.target.value;
      state.filters.limit = PAGE_SIZE;
      renderDirectory();
    });

    $('segment-row').addEventListener('click', function (event) {
      var btn = event.target.closest('.seg-btn');
      if (!btn) return;
      state.filters.segment = btn.getAttribute('data-segment');
      state.filters.limit = PAGE_SIZE;
      renderDirectory();
    });

    ['filter-tech', 'filter-city', 'filter-sector'].forEach(function (id) {
      $(id).addEventListener('change', function (event) {
        var key = id.replace('filter-', '');
        state.filters[key] = event.target.value;
        state.filters.limit = PAGE_SIZE;
        renderDirectory();
      });
    });

    $('filter-dedicated').addEventListener('change', function (event) {
      state.filters.dedicatedOnly = event.target.checked;
      state.filters.limit = PAGE_SIZE;
      renderDirectory();
    });

    $('clear-filters').addEventListener('click', function () {
      clearDirectoryFilters();
      $('search').focus();
    });

    $('empty-reset').addEventListener('click', function () {
      clearDirectoryFilters();
      $('search').focus();
    });

    $('load-more').addEventListener('click', function () {
      state.filters.limit += PAGE_SIZE;
      renderDirectory();
    });

    $('directory-body').addEventListener('click', function (event) {
      var btn = event.target.closest('[data-track-id]');
      if (btn) openTrackDialog(btn.getAttribute('data-track-id'));
    });

    $('tracker-search').addEventListener('input', function (event) {
      state.trackerFilters.q = event.target.value;
      renderTracker();
    });

    $('tracker-status-filter').addEventListener('change', function (event) {
      state.trackerFilters.status = event.target.value;
      renderTracker();
    });

    $('tracker-filter-reset').addEventListener('click', function () {
      state.trackerFilters = { q: '', status: 'all' };
      $('tracker-search').value = '';
      $('tracker-status-filter').value = 'all';
      renderTracker();
      $('tracker-search').focus();
    });

    $('tracker-body').addEventListener('change', function (event) {
      var sel = event.target.closest('.status-select');
      if (sel) updateStatusFromSelect(sel.getAttribute('data-status-id'), sel.value);
    });

    $('tracker-body').addEventListener('click', function (event) {
      var btn = event.target.closest('[data-edit-id]');
      if (btn) openTrackDialog(btn.getAttribute('data-edit-id'));
    });

    $('export-tracker').addEventListener('click', exportTracker);

    $('import-tracker').addEventListener('click', function () {
      $('import-file').value = '';
      $('import-file').click();
    });

    $('import-file').addEventListener('change', handleImportFile);
    $('clear-tracker').addEventListener('click', confirmClearTracker);

    $('track-form').addEventListener('submit', saveTrackForm);
    $('track-close').addEventListener('click', function () { $('track-dialog').close(); });
    $('entry-cancel').addEventListener('click', function () { $('track-dialog').close(); });
    $('entry-remove').addEventListener('click', confirmRemoveEntry);

    $('confirm-ok').addEventListener('click', function () {
      var fn = state.confirmAction;
      state.confirmAction = null;
      $('confirm-dialog').close();
      if (fn) fn();
    });
    $('confirm-cancel').addEventListener('click', function () { $('confirm-dialog').close(); });
    $('confirm-dialog').addEventListener('close', function () {
      state.confirmAction = null;
    });

    $('import-merge').addEventListener('click', function () { applyImport('merge'); });
    $('import-replace').addEventListener('click', function () { applyImport('replace'); });
    $('import-cancel').addEventListener('click', function () {
      state.importEntries = null;
      $('import-dialog').close();
    });
    $('import-dialog').addEventListener('close', function () {
      state.importEntries = null;
    });

    document.querySelectorAll('[data-close-dialog]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var dlg = $(btn.getAttribute('data-close-dialog'));
        if (dlg) dlg.close();
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
