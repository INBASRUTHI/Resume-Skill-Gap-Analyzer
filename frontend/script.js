/* =========================================================
   SkillGap Analyzer — Interactive SaaS Application Logic
   Connects strictly to Flask API (/api/roles, /api/resume,
   /api/analyze, /api/history). Zero hardcoded dummy data.
   ========================================================= */

(() => {
  'use strict';

  const LEVEL_LABELS = ['None', 'Beginner', 'Basic', 'Intermediate', 'Advanced', 'Expert'];
  const ALLOWED_EXT = new Set(['.pdf', '.docx', '.txt']);
  const MAX_BYTES = 5 * 1024 * 1024;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const VIEW_META = {
    dashboard: { title: 'Dashboard', crumb: 'Workspace / Overview' },
    upload: { title: 'Upload Resume', crumb: 'Workspace / Resume Scanner' },
    assessment: { title: 'Skill Assessment', crumb: 'Workspace / Role Matrix' },
    report: { title: 'Analysis Report', crumb: 'Workspace / Insights' },
    history: { title: 'History', crumb: 'Workspace / Saved Reports' }
  };

  const state = {
    roles: [],
    history: [],
    selectedRoleId: null,
    levels: {},
    detected: new Set(),
    softSkills: [],
    resumeMeta: null, // { fileName, fileType, wordCount, size }
    selectedFile: null,
    currentReport: null,
    compFilter: 'all',
    activeView: 'dashboard',
    uploading: false
  };

  const $ = id => document.getElementById(id);

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === 'className') node.className = v;
      else if (k === 'textContent') node.textContent = v;
      else if (k === 'dataset') Object.entries(v).forEach(([dk, dv]) => { node.dataset[dk] = dv; });
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      else node.setAttribute(k, String(v));
    });
    children.flat().forEach(ch => {
      if (ch === null || ch === undefined || ch === false) return;
      node.append(typeof ch === 'string' || typeof ch === 'number' ? document.createTextNode(String(ch)) : ch);
    });
    return node;
  }

  function svgEl(tag, attrs = {}, ...children) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([k, v]) => {
      if (v !== undefined && v !== null) node.setAttribute(k, String(v));
    });
    children.flat().forEach(ch => { if (ch) node.append(ch); });
    return node;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function formatDate(iso) {
    try {
      return new Date(iso).toLocaleString(undefined, {
        month: 'short', day: 'numeric', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });
    } catch { return iso || ''; }
  }

  function getScoreTier(score) {
    if (score >= 80) return { label: 'Job Ready', cls: 'tier-ready', color: 'var(--success)' };
    if (score >= 60) return { label: 'Strong Match', cls: 'tier-strong', color: 'var(--primary)' };
    if (score >= 40) return { label: 'Developing', cls: 'tier-dev', color: 'var(--warning)' };
    return { label: 'Needs Focus', cls: 'tier-focus', color: 'var(--danger)' };
  }

  function getPriorityMeta(detail) {
    if (detail.gap <= 0) return { label: 'Matched', cls: 'prio-done' };
    if (detail.priority >= 65 || detail.current === 0) return { label: 'High', cls: 'prio-high' };
    if (detail.priority >= 35) return { label: 'Medium', cls: 'prio-med' };
    return { label: 'Low', cls: 'prio-low' };
  }

  async function api(url, options) {
    const res = await fetch(url, options);
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
    return data;
  }

  function showToast(message, type = 'info') {
    const container = $('toast-container');
    const closeBtn = el('button', { className: 'toast-close', type: 'button', 'aria-label': 'Dismiss', textContent: '×' });
    const toast = el('div', { className: 'toast ' + type },
      el('div', { className: 'toast-msg', textContent: message }),
      closeBtn
    );
    const remove = () => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(16px)';
      toast.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    };
    closeBtn.onclick = remove;
    container.append(toast);
    setTimeout(remove, type === 'error' ? 5200 : 3600);
  }

  function setLoading(active, title = 'Analyzing skill gap…', sub = 'Calculating role match and building your roadmap') {
    $('loading-title').textContent = title;
    $('loading-sub').textContent = sub;
    $('loading-overlay').hidden = !active;
  }

  function setBackendStatus(online, text) {
    const pill = $('backend-status');
    pill.className = 'status-pill ' + (online ? 'online' : 'offline');
    pill.lastElementChild.textContent = text;
  }

  /* ---------- Theme Toggle ---------- */
  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('sga-theme', next); } catch {}
  }

  /* ---------- Navigation & Mobile Drawer ---------- */
  function closeSidebar() {
    $('sidebar').classList.remove('open');
    $('sidebar-backdrop').hidden = true;
  }
  function openSidebar() {
    $('sidebar').classList.add('open');
    $('sidebar-backdrop').hidden = false;
  }

  function navigate(view, updateHash = true) {
    if (!VIEW_META[view]) view = 'dashboard';
    state.activeView = view;
    document.querySelectorAll('.view').forEach(sec => {
      sec.hidden = sec.id !== 'view-' + view;
    });
    document.querySelectorAll('.sidebar .nav-item').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.nav === view);
    });
    $('topbar-title').textContent = VIEW_META[view].title;
    $('topbar-crumb').textContent = VIEW_META[view].crumb;
    if (updateHash && location.hash !== '#' + view) {
      history.replaceState(null, '', '#' + view);
    }
    closeSidebar();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------- Badge & KPI Updates ---------- */
  function updateSidebarAndHeader() {
    const totalDetected = state.detected.size + state.softSkills.length;
    const detBadge = $('nav-badge-detected');
    detBadge.hidden = totalDetected === 0;
    detBadge.textContent = String(totalDetected);

    const histBadge = $('nav-badge-history');
    histBadge.hidden = state.history.length === 0;
    histBadge.textContent = String(state.history.length);

    const scoreBadge = $('nav-badge-score');
    const latest = state.currentReport || state.history[0];
    if (latest) {
      scoreBadge.hidden = false;
      scoreBadge.textContent = Math.round(latest.score) + '%';
    } else {
      scoreBadge.hidden = true;
    }

    const role = state.roles.find(r => r.id === state.selectedRoleId);
    const pill = $('topbar-role-pill');
    if (role) {
      pill.hidden = false;
      pill.textContent = role.name;
    } else {
      pill.hidden = true;
    }
  }

  function updateHeroAndKpis() {
    const uniqueSkills = new Set();
    state.roles.forEach(r => r.skills.forEach(s => uniqueSkills.add(s.name)));
    $('hero-roles-count').textContent = state.roles.length ? String(state.roles.length) : '—';
    $('hero-skills-count').textContent = uniqueSkills.size ? String(uniqueSkills.size) : '—';
    $('hero-analyses-count').textContent = String(state.history.length);

    const latest = state.currentReport || state.history[0] || null;

    // Total Skills Detected (current session resume scan, else latest report detected_count)
    const sessionTotal = state.detected.size + state.softSkills.length;
    if (state.resumeMeta) {
      $('kpi-detected').textContent = String(sessionTotal);
      $('kpi-detected-meta').textContent = state.detected.size + ' technical · ' + state.softSkills.length + ' soft';
    } else if (latest && Number.isFinite(latest.detected_count)) {
      $('kpi-detected').textContent = String(latest.detected_count);
      $('kpi-detected-meta').textContent = 'From ' + (latest.resume_name || 'last analyzed resume');
    } else {
      $('kpi-detected').textContent = '—';
      $('kpi-detected-meta').textContent = 'Upload a resume to scan skills';
    }

    if (latest) {
      const matched = latest.details.filter(d => d.gap <= 0).length;
      const missing = latest.details.filter(d => d.gap > 0).length;
      const total = latest.details.length;
      const gapPct = Math.max(0, Math.round((100 - latest.score) * 10) / 10);
      const totalHours = latest.details.reduce((acc, d) => acc + (d.gap > 0 ? d.estimated_hours : 0), 0);

      $('kpi-matching').textContent = matched + ' / ' + total;
      $('kpi-matching-meta').textContent = 'Target: ' + latest.role;

      $('kpi-missing').textContent = String(missing);
      $('kpi-missing-meta').textContent = missing === 0 ? 'All target levels achieved' : 'Need skill improvement';

      $('kpi-score').textContent = latest.score + '%';
      $('kpi-score-meta').textContent = getScoreTier(latest.score).label + ' · ' + latest.role;

      $('kpi-gap-pct').textContent = gapPct + '%';
      $('kpi-gap-meta').textContent = missing ? 'Remaining gap to 100% match' : 'No gap remaining';

      $('kpi-hours').textContent = totalHours + 'h';
      $('kpi-hours-meta').textContent = missing ? 'Across ' + missing + ' priority skill' + (missing === 1 ? '' : 's') : 'Ready for interview prep';

      $('hero-subtitle').textContent = 'Latest report for ' + latest.role + ': ' + latest.score + '% readiness match with ' + missing + ' skill gap' + (missing === 1 ? '' : 's') + ' remaining.';
    } else {
      $('kpi-matching').textContent = '—';
      $('kpi-matching-meta').textContent = 'Run an analysis to calculate';
      $('kpi-missing').textContent = '—';
      $('kpi-missing-meta').textContent = 'Skills below target proficiency';
      $('kpi-score').textContent = '—';
      $('kpi-score-meta').textContent = 'Role readiness match score';
      $('kpi-gap-pct').textContent = '—';
      $('kpi-gap-meta').textContent = 'Remaining proficiency gap';
      $('kpi-hours').textContent = '—';
      $('kpi-hours-meta').textContent = 'To reach target role levels';
    }

    renderDashboardSnapshot(latest);
    updateSidebarAndHeader();
  }

  /* ---------- SVG Visualizations ---------- */
  function buildGaugeSvg(score, size = 168) {
    const stroke = 13;
    const r = (size - stroke) / 2;
    const circ = 2 * Math.PI * r;
    const clamped = Math.max(0, Math.min(100, Number(score) || 0));
    const offset = circ * (1 - clamped / 100);
    const tier = getScoreTier(clamped);
    const gradId = 'gauge-grad-' + Math.random().toString(36).slice(2, 8);
    const gradColors = clamped >= 80 ? ['#059669', '#34d399']
      : clamped >= 60 ? ['#1d4ed8', '#38bdf8']
      : clamped >= 40 ? ['#d97706', '#fbbf24']
      : ['#dc2626', '#fb7185'];

    const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: 'img', 'aria-label': 'Match score ' + clamped + ' percent' },
      svgEl('defs', {},
        svgEl('linearGradient', { id: gradId, x1: '0%', y1: '0%', x2: '100%', y2: '100%' },
          svgEl('stop', { offset: '0%', 'stop-color': gradColors[0] }),
          svgEl('stop', { offset: '100%', 'stop-color': gradColors[1] })
        )
      ),
      svgEl('circle', {
        cx: size / 2, cy: size / 2, r,
        fill: 'none', stroke: 'var(--chart-track)', 'stroke-width': stroke
      }),
      svgEl('circle', {
        cx: size / 2, cy: size / 2, r,
        fill: 'none', stroke: `url(#${gradId})`, 'stroke-width': stroke,
        'stroke-linecap': 'round',
        'stroke-dasharray': circ.toFixed(2),
        'stroke-dashoffset': circ.toFixed(2),
        transform: `rotate(-90 ${size / 2} ${size / 2})`,
        style: 'transition: stroke-dashoffset 0.9s cubic-bezier(0.22, 1, 0.36, 1);'
      }),
      svgEl('text', {
        x: '50%', y: '48%', 'text-anchor': 'middle', 'dominant-baseline': 'central',
        fill: 'var(--text)', 'font-family': 'var(--font-display)',
        'font-size': size < 140 ? '24' : '32', 'font-weight': '800'
      }, document.createTextNode(clamped + '%')),
      svgEl('text', {
        x: '50%', y: '66%', 'text-anchor': 'middle', 'dominant-baseline': 'central',
        fill: 'var(--text-muted)', 'font-size': size < 140 ? '10' : '11.5', 'font-weight': '600'
      }, document.createTextNode(tier.label))
    );

    requestAnimationFrame(() => {
      const arc = svg.querySelectorAll('circle')[1];
      if (arc) arc.setAttribute('stroke-dashoffset', offset.toFixed(2));
    });
    return svg;
  }

  function renderProficiencyChart(container, details) {
    container.replaceChildren();
    const rowH = 42;
    const padLeft = 112;
    const padRight = 32;
    const padTop = 14;
    const padBot = 28;
    const width = 560;
    const plotW = width - padLeft - padRight;
    const height = padTop + details.length * rowH + padBot;

    const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Proficiency comparison bar chart' });

    // Grid lines 0..5
    for (let i = 0; i <= 5; i++) {
      const x = padLeft + (i / 5) * plotW;
      svg.append(
        svgEl('line', { x1: x, y1: padTop - 4, x2: x, y2: height - padBot, stroke: 'var(--chart-grid)', 'stroke-dasharray': i === 0 ? 'none' : '3 4' }),
        svgEl('text', { x, y: height - 9, 'text-anchor': 'middle', fill: 'var(--text-muted)', 'font-size': '11', 'font-weight': '600' }, document.createTextNode(String(i)))
      );
    }

    details.forEach((d, idx) => {
      const y = padTop + idx * rowH;
      const curW = Math.max(0, (d.current / 5) * plotW);
      const tgtW = Math.max(0, (d.level / 5) * plotW);
      const barColor = d.gap <= 0 ? 'var(--success)' : d.current === 0 ? 'var(--danger)' : 'var(--primary)';

      const g = svgEl('g', {},
        svgEl('title', {}, document.createTextNode(`${d.name}: Current ${d.current}/5, Target ${d.level}/5 (Gap: ${d.gap})`)),
        svgEl('text', { x: padLeft - 12, y: y + 19, 'text-anchor': 'end', fill: 'var(--text)', 'font-size': '12', 'font-weight': '600' }, document.createTextNode(d.name)),
        svgEl('rect', { x: padLeft, y: y + 5, width: plotW, height: 10, rx: 5, fill: 'var(--chart-track)', opacity: '0.6' }),
        svgEl('rect', { x: padLeft, y: y + 19, width: tgtW, height: 8, rx: 4, fill: 'var(--text-muted)', opacity: '0.45' }),
        svgEl('rect', { x: padLeft, y: y + 5, width: curW, height: 10, rx: 5, fill: barColor }),
        svgEl('text', { x: padLeft + Math.max(curW, tgtW) + 8, y: y + 16, fill: 'var(--text-secondary)', 'font-size': '10.5', 'font-weight': '700' }, document.createTextNode(d.current + '/' + d.level))
      );
      svg.append(g);
    });

    container.append(svg);
  }

  function renderDonutChart(container, details) {
    container.replaceChildren();
    const matched = details.filter(d => d.gap <= 0).length;
    const partial = details.filter(d => d.gap > 0 && d.current > 0).length;
    const notStarted = details.filter(d => d.current === 0 && d.gap > 0).length;
    const total = details.length || 1;

    const segments = [
      { label: 'Matched', count: matched, color: 'var(--success)' },
      { label: 'Needs Work', count: partial, color: 'var(--warning)' },
      { label: 'Not Started', count: notStarted, color: 'var(--danger)' }
    ];

    const size = 166;
    const stroke = 20;
    const r = (size - stroke) / 2;
    const circ = 2 * Math.PI * r;
    const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: 'img', 'aria-label': 'Skill coverage donut chart' });
    svg.append(svgEl('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: 'var(--chart-track)', 'stroke-width': stroke }));

    let offset = 0;
    segments.forEach(seg => {
      if (!seg.count) return;
      const frac = seg.count / total;
      const len = frac * circ;
      svg.append(svgEl('circle', {
        cx: size / 2, cy: size / 2, r,
        fill: 'none', stroke: seg.color, 'stroke-width': stroke,
        'stroke-dasharray': `${len.toFixed(2)} ${(circ - len).toFixed(2)}`,
        'stroke-dashoffset': (-offset).toFixed(2),
        transform: `rotate(-90 ${size / 2} ${size / 2})`
      }, svgEl('title', {}, document.createTextNode(`${seg.label}: ${seg.count} (${Math.round(frac * 100)}%)`))));
      offset += len;
    });

    svg.append(
      svgEl('text', { x: '50%', y: '46%', 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: 'var(--text)', 'font-family': 'var(--font-display)', 'font-size': '26', 'font-weight': '800' }, document.createTextNode(String(details.length))),
      svgEl('text', { x: '50%', y: '64%', 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: 'var(--text-muted)', 'font-size': '11', 'font-weight': '600' }, document.createTextNode('Skills'))
    );

    const legend = el('div', { className: 'donut-legend' });
    segments.forEach(seg => {
      const pct = Math.round((seg.count / total) * 100);
      legend.append(el('div', { className: 'donut-legend-item' },
        el('span', {},
          el('i', { className: 'legend-dot', style: `background:${seg.color};border-radius:50%;` }),
          seg.label
        ),
        el('strong', { textContent: seg.count + ' (' + pct + '%)' })
      ));
    });

    container.append(svg, legend);
  }

  function renderTrendChart(container, rows) {
    container.replaceChildren();
    const ordered = [...rows].reverse(); // chronological left -> right
    const width = 680, height = 210;
    const padL = 42, padR = 24, padT = 18, padB = 34;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const gradId = 'trend-fill-grad';

    const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Historical readiness score trend chart' },
      svgEl('defs', {},
        svgEl('linearGradient', { id: gradId, x1: '0%', y1: '0%', x2: '0%', y2: '100%' },
          svgEl('stop', { offset: '0%', 'stop-color': '#2563eb', 'stop-opacity': '0.28' }),
          svgEl('stop', { offset: '100%', 'stop-color': '#2563eb', 'stop-opacity': '0.01' })
        )
      )
    );

    [0, 25, 50, 75, 100].forEach(val => {
      const y = padT + (1 - val / 100) * plotH;
      svg.append(
        svgEl('line', { x1: padL, y1: y, x2: width - padR, y2: y, stroke: 'var(--chart-grid)', 'stroke-dasharray': val === 0 ? 'none' : '3 4' }),
        svgEl('text', { x: padL - 10, y: y + 4, 'text-anchor': 'end', fill: 'var(--text-muted)', 'font-size': '10.5', 'font-weight': '600' }, document.createTextNode(val + '%'))
      );
    });

    const pts = ordered.map((a, i) => {
      const x = ordered.length === 1 ? padL + plotW / 2 : padL + (i / (ordered.length - 1)) * plotW;
      const y = padT + (1 - Math.max(0, Math.min(100, a.score)) / 100) * plotH;
      return { x, y, a };
    });

    const lineD = pts.map((p, i) => (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' ');
    const areaD = lineD + ` L ${pts[pts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

    svg.append(
      svgEl('path', { d: areaD, fill: `url(#${gradId})` }),
      svgEl('path', { d: lineD, fill: 'none', stroke: 'var(--primary)', 'stroke-width': '2.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
    );

    pts.forEach((p, idx) => {
      const showLabel = ordered.length <= 8 || idx === 0 || idx === ordered.length - 1 || idx % Math.ceil(ordered.length / 6) === 0;
      const dot = svgEl('circle', {
        cx: p.x, cy: p.y, r: 5, fill: 'var(--bg-elevated)', stroke: 'var(--primary)', 'stroke-width': '2.5',
        style: 'cursor:pointer;'
      }, svgEl('title', {}, document.createTextNode(`${p.a.role}: ${p.a.score}% (${formatDate(p.a.created)})`)));
      dot.addEventListener('click', () => openReport(p.a));
      svg.append(dot);
      if (showLabel) {
        const dt = new Date(p.a.created);
        const lbl = isNaN(dt) ? '#' + (idx + 1) : dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        svg.append(svgEl('text', { x: p.x, y: height - 10, 'text-anchor': 'middle', fill: 'var(--text-muted)', 'font-size': '10' }, document.createTextNode(lbl)));
      }
    });

    container.append(svg);
  }

  /* ---------- Dashboard Snapshot ---------- */
  function renderDashboardSnapshot(latest) {
    const body = $('dash-snapshot-body');
    const openBtn = $('dash-open-report');
    body.replaceChildren();

    if (!latest) {
      openBtn.hidden = true;
      $('dash-snapshot-sub').textContent = 'Run your first analysis to unlock visual insights';
      body.append(el('div', { className: 'empty-state' },
        el('p', { textContent: 'No analysis saved yet. Select a target role and rate your skills to see your readiness gauge here.' }),
        el('button', { className: 'btn btn-primary btn-sm', type: 'button', textContent: 'Start Assessment', onClick: () => navigate('assessment') })
      ));
      return;
    }

    openBtn.hidden = false;
    $('dash-snapshot-sub').textContent = 'Updated ' + formatDate(latest.created);
    const matched = latest.details.filter(d => d.gap <= 0).length;
    const missing = latest.details.filter(d => d.gap > 0).length;
    const hours = latest.details.reduce((acc, d) => acc + (d.gap > 0 ? d.estimated_hours : 0), 0);
    const tier = getScoreTier(latest.score);

    const wrap = el('div', { className: 'snapshot-body' },
      el('div', {}, buildGaugeSvg(latest.score, 128)),
      el('div', { className: 'snapshot-stats' },
        el('div', {},
          el('span', { className: 'tier-badge ' + tier.cls, textContent: tier.label }),
        ),
        el('h4', { textContent: latest.role }),
        el('div', { className: 'snapshot-row' }, el('span', { textContent: 'Matched skills' }), el('strong', { textContent: matched + ' / ' + latest.details.length })),
        el('div', { className: 'snapshot-row' }, el('span', { textContent: 'Skill gap' }), el('strong', { textContent: Math.round((100 - latest.score) * 10) / 10 + '%' })),
        el('div', { className: 'snapshot-row' }, el('span', { textContent: 'Missing / below target' }), el('strong', { textContent: String(missing) })),
        el('div', { className: 'snapshot-row' }, el('span', { textContent: 'Estimated study' }), el('strong', { textContent: hours + ' hrs' }))
      )
    );
    body.append(wrap);
  }

  /* ---------- Upload & Drag-and-Drop ---------- */
  function validateFile(file) {
    if (!file) return 'Choose a resume file first.';
    const dot = file.name.lastIndexOf('.');
    const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
    if (!ALLOWED_EXT.has(ext)) return 'Unsupported file type. Please upload a PDF, DOCX, or TXT resume.';
    if (file.size === 0) return 'This file appears to be empty.';
    if (file.size > MAX_BYTES) return 'File exceeds the 5 MB limit (' + formatBytes(file.size) + ').';
    return null;
  }

  function showUploadStatus(message, type = 'info') {
    const banner = $('upload-status');
    banner.hidden = !message;
    banner.className = 'status-banner ' + type;
    banner.textContent = message || '';
  }

  function displaySelectedFile(file) {
    state.selectedFile = file;
    const ext = file.name.slice(file.name.lastIndexOf('.') + 1).toUpperCase() || 'FILE';
    $('file-ext-badge').textContent = ext.slice(0, 4);
    $('file-name').textContent = file.name;
    $('file-details').textContent = formatBytes(file.size) + ' · ' + ext + ' document';
    $('file-info-card').hidden = false;
    showUploadStatus('');
  }

  function clearSelectedFile() {
    state.selectedFile = null;
    $('resume').value = '';
    $('dash-resume-input').value = '';
    $('file-info-card').hidden = true;
    $('upload-progress-wrap').hidden = true;
    showUploadStatus('');
  }

  function renderExtractedSkills(data) {
    const techEl = $('detected');
    const softEl = $('detected-soft');
    techEl.replaceChildren();
    softEl.replaceChildren();

    const tech = data.detected || [];
    const soft = data.soft_skills || [];

    $('detected-tech-count').textContent = String(tech.length);
    $('detected-soft-count').textContent = String(soft.length);

    if (tech.length) {
      tech.forEach(s => techEl.append(el('span', { className: 'chip chip-tech', textContent: s })));
    } else {
      techEl.append(el('p', { className: 'muted', textContent: 'No catalog technical skills matched. You can still rate skills manually in Skill Assessment.' }));
    }

    if (soft.length) {
      soft.forEach(s => softEl.append(el('span', { className: 'chip chip-soft', textContent: s })));
    } else {
      softEl.append(el('p', { className: 'muted', textContent: 'No soft-skill keywords detected. Consider adding competencies like Communication, Teamwork, or Problem Solving to your resume.' }));
    }

    $('extracted-panel').hidden = false;
    $('upload-next-cta').hidden = false;
    $('upload-next-summary').textContent = 'Found ' + tech.length + ' technical & ' + soft.length + ' soft skill' + (soft.length === 1 ? '' : 's') + (data.word_count ? ' · ' + data.word_count + ' words' : '');
    $('upload-next-meta').textContent = data.message + ' Detected technical skills start at level 1 — review and refine them below.';

    // Also update compact preview on Dashboard
    const preview = $('dash-detected-preview');
    preview.replaceChildren();
    preview.hidden = false;
    preview.append(
      el('div', { className: 'progress-label-row' },
        el('span', { textContent: data.file_name || 'Resume scanned' }),
        el('strong', { textContent: (tech.length + soft.length) + ' detected' })
      )
    );
    const chips = el('div', { className: 'chip-cloud' });
    tech.slice(0, 8).forEach(s => chips.append(el('span', { className: 'chip chip-tech', textContent: s })));
    soft.slice(0, 4).forEach(s => chips.append(el('span', { className: 'chip chip-soft', textContent: s })));
    if (tech.length + soft.length === 0) chips.append(el('span', { className: 'muted', textContent: 'No matching keywords found.' }));
    preview.append(chips);
    preview.append(el('button', {
      className: 'btn btn-primary btn-sm', type: 'button', style: 'margin-top:6px;width:fit-content;',
      textContent: 'Continue to Assessment →',
      onClick: () => navigate('assessment')
    }));
  }

  function uploadResume(file, fromDashboard = false) {
    const err = validateFile(file);
    if (err) {
      if (fromDashboard) navigate('upload');
      showUploadStatus(err, 'error');
      showToast(err, 'error');
      return;
    }
    if (state.uploading) return;

    displaySelectedFile(file);
    state.uploading = true;
    $('upload-btn').disabled = true;

    const progWrap = $('upload-progress-wrap');
    const progBar = $('upload-progress-bar');
    const progLabel = $('upload-progress-label');
    const progPct = $('upload-progress-pct');
    progWrap.hidden = false;
    progBar.style.width = '5%';
    progLabel.textContent = 'Uploading ' + file.name + '…';
    progPct.textContent = '5%';

    const dashProg = $('dash-upload-progress');
    if (fromDashboard) {
      dashProg.hidden = false;
      dashProg.replaceChildren(
        el('div', { className: 'progress-label-row' }, el('span', { textContent: 'Scanning ' + file.name + '…' }), el('strong', { id: 'dash-prog-pct', textContent: '0%' })),
        el('div', { className: 'progress-track' }, el('div', { id: 'dash-prog-bar', className: 'progress-fill progress-fill-animated', style: 'width:5%' }))
      );
    }

    const form = new FormData();
    form.append('resume', file);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/resume');

    xhr.upload.onprogress = e => {
      if (!e.lengthComputable) return;
      const pct = Math.min(95, Math.max(5, Math.round((e.loaded / e.total) * 100)));
      progBar.style.width = pct + '%';
      progPct.textContent = pct + '%';
      if (pct >= 90) progLabel.textContent = 'Extracting skills in memory…';
      const dp = $('dash-prog-pct');
      const db = $('dash-prog-bar');
      if (dp && db) { dp.textContent = pct + '%'; db.style.width = pct + '%'; }
    };

    xhr.onload = () => {
      state.uploading = false;
      $('upload-btn').disabled = false;
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) {
        progBar.style.width = '100%';
        progPct.textContent = '100%';
        progLabel.textContent = 'Scan complete';
        setTimeout(() => { progWrap.hidden = true; dashProg.hidden = true; }, 650);

        state.detected = new Set(data.detected || []);
        state.softSkills = data.soft_skills || [];
        state.resumeMeta = {
          fileName: data.file_name || file.name,
          fileType: data.file_type || '',
          wordCount: data.word_count || 0,
          size: file.size
        };

        renderExtractedSkills(data);
        applyDetectedToLevels();
        renderRoleCards();
        renderSkillMatrix();
        updateHeroAndKpis();
        showUploadStatus('Resume parsed successfully: ' + state.detected.size + ' technical and ' + state.softSkills.length + ' soft skills detected.', 'success');
        showToast('Detected ' + state.detected.size + ' technical & ' + state.softSkills.length + ' soft skills!', 'success');
      } else {
        progWrap.hidden = true;
        dashProg.hidden = true;
        const msg = data.error || 'Could not parse resume.';
        showUploadStatus(msg, 'error');
        showToast(msg, 'error');
        if (fromDashboard) navigate('upload');
      }
    };

    xhr.onerror = () => {
      state.uploading = false;
      $('upload-btn').disabled = false;
      progWrap.hidden = true;
      dashProg.hidden = true;
      const msg = 'Network error while uploading resume. Check that the backend is running.';
      showUploadStatus(msg, 'error');
      showToast(msg, 'error');
    };

    xhr.send(form);
  }

  function wireDropzone(zoneEl, inputEl, fromDashboard) {
    zoneEl.addEventListener('click', () => inputEl.click());
    zoneEl.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputEl.click(); }
    });
    ['dragenter', 'dragover'].forEach(evt => {
      zoneEl.addEventListener(evt, e => {
        e.preventDefault();
        e.stopPropagation();
        zoneEl.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach(evt => {
      zoneEl.addEventListener(evt, e => {
        e.preventDefault();
        e.stopPropagation();
        zoneEl.classList.remove('dragover');
      });
    });
    zoneEl.addEventListener('drop', e => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) uploadResume(file, fromDashboard);
    });
    inputEl.addEventListener('change', () => {
      const file = inputEl.files && inputEl.files[0];
      if (!file) return;
      if (fromDashboard) uploadResume(file, true);
      else displaySelectedFile(file);
    });
  }

  /* ---------- Role Cards & Skill Matrix ---------- */
  function applyDetectedToLevels() {
    const role = state.roles.find(r => r.id === state.selectedRoleId);
    state.levels = {};
    if (!role) return;
    role.skills.forEach(s => {
      state.levels[String(s.id)] = state.detected.has(s.name) ? 1 : 0;
    });
  }

  function selectRole(roleId, resetToDetected = true) {
    state.selectedRoleId = Number(roleId);
    $('role').value = String(state.selectedRoleId);
    if (resetToDetected) applyDetectedToLevels();
    renderRoleCards();
    renderSkillMatrix();
    updateSidebarAndHeader();
  }

  function renderRoleCards() {
    const grid = $('role-cards');
    grid.replaceChildren();
    state.roles.forEach(role => {
      const detectedInRole = role.skills.filter(s => state.detected.has(s.name)).length;
      const card = el('button', {
        type: 'button',
        className: 'role-card' + (role.id === state.selectedRoleId ? ' selected' : ''),
        onClick: () => selectRole(role.id, true)
      },
        el('span', { className: 'role-card-title', textContent: role.name }),
        el('span', { className: 'role-card-meta' },
          el('span', { textContent: role.skills.length + ' required skills' }),
          state.detected.size > 0
            ? el('span', { className: 'role-match-tag', textContent: detectedInRole + '/' + role.skills.length + ' found' })
            : null
        )
      );
      grid.append(card);
    });
  }

  function computeLiveScore() {
    const role = state.roles.find(r => r.id === state.selectedRoleId);
    if (!role || !role.skills.length) return 0;
    const targetSum = role.skills.reduce((a, s) => a + s.level, 0);
    if (!targetSum) return 0;
    const got = role.skills.reduce((a, s) => a + Math.min(state.levels[String(s.id)] || 0, s.level), 0);
    return Math.round((1000 * got) / targetSum) / 10;
  }

  function updateLivePreview() {
    $('live-score-preview').textContent = computeLiveScore() + '%';
  }

  function renderSkillMatrix() {
    const container = $('skills');
    container.replaceChildren();
    $('status').textContent = '';
    const role = state.roles.find(r => r.id === state.selectedRoleId);
    if (!role) return;

    $('matrix-role-title').textContent = '2. Rate Your Current Proficiency — ' + role.name;

    role.skills.forEach(skill => {
      const current = state.levels[String(skill.id)] ?? (state.detected.has(skill.name) ? 1 : 0);
      state.levels[String(skill.id)] = current;
      const isDetected = state.detected.has(skill.name);
      const gap = Math.max(0, skill.level - current);

      const deltaPill = el('span', {
        className: 'skill-delta ' + (gap === 0 ? 'delta-ok' : current === 0 ? 'delta-miss' : 'delta-warn'),
        textContent: gap === 0 ? 'Matches target' : current === 0 ? 'Missing (' + skill.level + ' needed)' : '+' + gap + ' level' + (gap === 1 ? '' : 's') + ' needed'
      });

      const group = el('div', { className: 'level-group', role: 'radiogroup', 'aria-label': skill.name + ' proficiency level' });
      for (let i = 0; i <= 5; i++) {
        const btn = el('button', {
          type: 'button',
          role: 'radio',
          'aria-checked': String(i === current),
          title: i + ' — ' + LEVEL_LABELS[i],
          className: 'level-btn' + (i === current ? ' active' : '') + (i === skill.level ? ' is-target' : ''),
          textContent: String(i),
          onClick: () => {
            state.levels[String(skill.id)] = i;
            renderSkillMatrix();
          }
        });
        group.append(btn);
      }

      const row = el('div', { className: 'skill-row' },
        el('div', { className: 'skill-info' },
          el('div', { className: 'skill-name-line' },
            el('label', { textContent: skill.name }),
            isDetected ? el('span', { className: 'detected-badge', textContent: 'Detected' }) : null
          ),
          el('span', { className: 'skill-target-line', textContent: 'Target: ' + skill.level + '/5 (' + LEVEL_LABELS[skill.level] + ') · Your level: ' + LEVEL_LABELS[current] })
        ),
        group,
        deltaPill
      );
      container.append(row);
    });

    updateLivePreview();
  }

  /* ---------- Analyze Action ---------- */
  async function runAnalysis() {
    if (!state.selectedRoleId) return;
    $('analyze').disabled = true;
    $('status').textContent = '';
    setLoading(true);
    try {
      const payload = {
        role_id: state.selectedRoleId,
        levels: { ...state.levels },
        soft_skills: state.softSkills,
        resume_name: state.resumeMeta ? state.resumeMeta.fileName : '',
        detected_count: state.resumeMeta ? (state.detected.size + state.softSkills.length) : null
      };
      const result = await api('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      await fetchHistory();
      openReport(result);
      showToast('Analysis complete — ' + result.score + '% match for ' + result.role, 'success');
    } catch (e) {
      $('status').textContent = e.message;
      showToast(e.message, 'error');
    } finally {
      setLoading(false);
      $('analyze').disabled = false;
    }
  }

  /* ---------- Analysis Report ---------- */
  function buildRecommendations(report) {
    const recs = [];
    const gaps = report.details.filter(d => d.gap > 0);
    const missing = report.details.filter(d => d.current === 0 && d.gap > 0);
    const soft = Array.isArray(report.soft_skills) ? report.soft_skills : [];
    const totalHours = gaps.reduce((acc, d) => acc + d.estimated_hours, 0);

    if (gaps.length === 0) {
      recs.push({
        iconBg: 'kpi-emerald', title: 'Interview & Portfolio Readiness',
        text: 'You meet or exceed every target proficiency for ' + report.role + '. Quantify project outcomes on your resume and practice role-specific system design or case interviews.'
      });
    } else {
      const top = gaps[0];
      recs.push({
        iconBg: 'kpi-rose', title: 'Prioritize ' + top.name + ' First',
        text: top.name + ' carries the highest relative gap (' + top.priority + '%, target ' + top.level + '/5 vs current ' + top.current + '/5). Focusing ~' + top.estimated_hours + ' hours here delivers the fastest readiness lift.'
      });
    }

    if (missing.length > 0) {
      recs.push({
        iconBg: 'kpi-amber', title: 'Close ' + missing.length + ' Unstarted Skill' + (missing.length === 1 ? '' : 's'),
        text: 'Build one small hands-on project incorporating ' + missing.slice(0, 3).map(m => m.name).join(', ') + ' so these skills appear authentically with proof in your resume.'
      });
    }

    if (gaps.length > 0) {
      recs.push({
        iconBg: 'kpi-blue', title: 'Structure a Focused Study Plan',
        text: 'Reaching full target proficiency requires approximately ' + totalHours + ' estimated study hours. At 10 hours/week, that is roughly ' + Math.max(1, Math.ceil(totalHours / 10)) + ' week' + (Math.ceil(totalHours / 10) === 1 ? '' : 's') + ' of targeted preparation.'
      });
    }

    if (report.resume_name && soft.length < 3) {
      recs.push({
        iconBg: 'kpi-indigo', title: 'Strengthen Soft-Skill Signals',
        text: 'Only ' + soft.length + ' soft-skill keyword' + (soft.length === 1 ? '' : 's') + ' appeared in ' + report.resume_name + '. Highlight teamwork, communication, problem solving, or agile collaboration inside your experience bullet points.'
      });
    } else if (!report.resume_name) {
      recs.push({
        iconBg: 'kpi-indigo', title: 'Upload Your Resume for Deeper Audit',
        text: 'Attach a PDF, DOCX, or TXT resume next time to automatically cross-check both technical and soft-skill keywords alongside your manual ratings.'
      });
    }

    if (state.resumeMeta && state.resumeMeta.fileName === report.resume_name && state.resumeMeta.wordCount > 0) {
      if (state.resumeMeta.wordCount < 220) {
        recs.push({
          iconBg: 'kpi-cyan', title: 'Expand Resume Detail',
          text: 'Your uploaded resume has ' + state.resumeMeta.wordCount + ' words, which is quite brief. Add measurable impact bullets (metrics, tools used, and project scope) for each role or project.'
        });
      } else if (state.resumeMeta.wordCount > 900) {
        recs.push({
          iconBg: 'kpi-cyan', title: 'Tighten Resume Conciseness',
          text: 'Your resume contains ' + state.resumeMeta.wordCount + ' words. Consider trimming older or redundant points so recruiters can scan your strongest ' + report.role + ' skills quickly.'
        });
      }
    }

    return recs;
  }

  function renderComparisonCards(report) {
    const grid = $('report-skill-cards');
    grid.replaceChildren();
    const filtered = report.details.filter(d => {
      if (state.compFilter === 'gap') return d.gap > 0;
      if (state.compFilter === 'missing') return d.current === 0 && d.gap > 0;
      if (state.compFilter === 'matched') return d.gap <= 0;
      return true;
    });

    if (!filtered.length) {
      grid.append(el('p', { className: 'muted', textContent: 'No skills match this filter.' }));
      return;
    }

    filtered.forEach(d => {
      const prio = getPriorityMeta(d);
      const fillPct = Math.min(100, (d.current / 5) * 100);
      const markerPct = Math.min(100, (d.level / 5) * 100);
      const fillClass = d.gap <= 0 ? 'fill-emerald' : d.current === 0 ? 'fill-rose' : 'fill-blue';

      grid.append(el('article', { className: 'comp-card' },
        el('div', { className: 'comp-head' },
          el('div', {},
            el('strong', { textContent: d.name }),
            el('div', { className: 'comp-levels', textContent: 'Current ' + d.current + '/5 · Target ' + d.level + '/5' })
          ),
          el('span', { className: 'priority-badge ' + prio.cls, textContent: prio.label })
        ),
        el('div', { className: 'comp-track', title: 'Vertical marker shows target level' },
          el('div', { className: 'comp-fill ' + fillClass, style: 'width:' + fillPct + '%' }),
          el('div', { className: 'comp-target-marker', style: 'left:calc(' + markerPct + '% - 1px)' })
        ),
        el('div', { className: 'comp-foot' },
          el('span', { textContent: d.gap > 0 ? 'Gap: ' + d.gap + ' · ~' + d.estimated_hours + 'h' : 'Target achieved' }),
          el('a', { href: d.resource, target: '_blank', rel: 'noopener noreferrer', textContent: 'Resource ↗' })
        )
      ));
    });
  }

  function renderReport(report) {
    state.currentReport = report;
    $('report-empty').hidden = true;
    $('report-content').hidden = false;

    const tier = getScoreTier(report.score);
    const matchedList = report.details.filter(d => d.gap <= 0);
    const gapList = report.details.filter(d => d.gap > 0);
    const gapPct = Math.max(0, Math.round((100 - report.score) * 10) / 10);
    const totalHours = gapList.reduce((acc, d) => acc + d.estimated_hours, 0);

    // Banner
    const tierBadge = $('report-tier-badge');
    tierBadge.className = 'tier-badge ' + tier.cls;
    tierBadge.textContent = tier.label;
    $('report-date').textContent = formatDate(report.created);
    const srcPill = $('report-source');
    if (report.resume_name) {
      srcPill.hidden = false;
      srcPill.textContent = 'Resume: ' + report.resume_name;
    } else {
      srcPill.hidden = true;
    }
    $('report-view-title').textContent = report.role + ' — Analysis Report';
    $('report-summary-line').textContent = gapList.length === 0
      ? 'Congratulations! All required proficiency levels for this role are achieved.'
      : gapList.length + ' of ' + report.details.length + ' required skills are below target level, representing an estimated ' + totalHours + ' hours of study.';

    // Gauge & Mini stats
    $('report-gauge').replaceChildren(buildGaugeSvg(report.score, 170));
    $('rep-score').textContent = report.score + '%';
    $('rep-score-bar').style.width = report.score + '%';
    $('rep-gap-pct').textContent = gapPct + '%';
    $('rep-gap-bar').style.width = gapPct + '%';
    $('rep-matched').textContent = matchedList.length + ' / ' + report.details.length;
    $('rep-matched-sub').textContent = Math.round((matchedList.length / (report.details.length || 1)) * 100) + '% of required skills';
    $('rep-missing').textContent = String(gapList.length);
    $('rep-hours-sub').textContent = totalHours + ' est. study hours remaining';

    // Charts
    renderProficiencyChart($('chart-proficiency'), report.details);
    renderDonutChart($('chart-donut'), report.details);

    // Technical Skills panel
    $('rep-tech-pill').textContent = String(report.details.length);
    const techMatchWrap = $('rep-tech-matched');
    const techMissWrap = $('rep-tech-missing');
    techMatchWrap.replaceChildren();
    techMissWrap.replaceChildren();
    if (matchedList.length) {
      matchedList.forEach(d => techMatchWrap.append(el('span', { className: 'chip chip-matched', textContent: d.name + ' (' + d.current + '/' + d.level + ')' })));
    } else {
      techMatchWrap.append(el('p', { className: 'muted', textContent: 'None yet at target level.' }));
    }
    if (gapList.length) {
      gapList.forEach(d => techMissWrap.append(el('span', { className: 'chip ' + (d.current === 0 ? 'chip-missing' : 'chip-warning'), textContent: d.name + ' (' + d.current + '/' + d.level + ')' })));
    } else {
      techMissWrap.append(el('p', { className: 'muted', textContent: 'No missing technical skills!' }));
    }

    // Soft Skills panel
    const softList = Array.isArray(report.soft_skills) ? report.soft_skills : [];
    $('rep-soft-pill').textContent = String(softList.length);
    const softBody = $('rep-soft-body');
    softBody.replaceChildren();
    if (softList.length) {
      const cloud = el('div', { className: 'chip-cloud' });
      softList.forEach(s => cloud.append(el('span', { className: 'chip chip-soft', textContent: s })));
      softBody.append(cloud, el('p', { className: 'muted', style: 'margin-top:12px;', textContent: 'Detected via keyword matching from the analyzed resume. Pair these with concrete impact stories in interviews.' }));
    } else {
      softBody.append(el('div', { className: 'empty-state', style: 'padding:20px 10px;' },
        el('p', { textContent: report.resume_name ? 'No soft-skill keywords were detected in ' + report.resume_name + '.' : 'No soft skills recorded for this assessment. Upload a resume before analyzing to detect soft skills automatically.' }),
        !report.resume_name ? el('button', { className: 'btn btn-subtle btn-sm', type: 'button', textContent: 'Upload Resume', onClick: () => navigate('upload') }) : null
      ));
    }

    // Comparison Cards
    renderComparisonCards(report);

    // Roadmap
    $('roadmap-total-hours').textContent = totalHours + ' hrs';
    const roadmapEl = $('roadmap');
    roadmapEl.replaceChildren();
    if (!gapList.length) {
      roadmapEl.append(el('div', { className: 'empty-state', style: 'padding:24px 12px;' },
        el('h3', { textContent: 'All target levels achieved' }),
        el('p', { textContent: 'You are ready to focus on portfolio projects and mock interviews for ' + report.role + '.' })
      ));
    } else {
      gapList.forEach((d, idx) => {
        const prio = getPriorityMeta(d);
        roadmapEl.append(el('div', { className: 'roadmap-item' },
          el('div', { className: 'roadmap-rank', textContent: String(idx + 1) }),
          el('div', { className: 'roadmap-body' },
            el('div', { className: 'roadmap-top' },
              el('strong', { textContent: d.name }),
              el('span', { className: 'priority-badge ' + prio.cls, textContent: prio.label + ' priority' })
            ),
            el('span', { className: 'muted', textContent: 'Current ' + d.current + '/5 → Target ' + d.level + '/5 · Gap ' + d.gap + ' · Est. ' + d.estimated_hours + ' hrs' }),
            el('a', { className: 'roadmap-link', href: d.resource, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open learning resource ↗' })
          )
        ));
      });
    }

    // Recommendations
    const recEl = $('recommendations');
    recEl.replaceChildren();
    buildRecommendations(report).forEach(rec => {
      recEl.append(el('div', { className: 'rec-item' },
        el('span', { className: 'rec-icon ' + rec.iconBg, 'aria-hidden': 'true', textContent: '✦' }),
        el('div', {},
          el('strong', { textContent: rec.title }),
          el('p', { textContent: rec.text })
        )
      ));
    });

    updateHeroAndKpis();
  }

  function openReport(report) {
    renderReport(report);
    navigate('report');
  }

  /* ---------- History ---------- */
  function buildHistoryTable(rows) {
    const wrap = el('div', { className: 'table-wrap' });
    const table = el('table', { className: 'history-table' },
      el('thead', {},
        el('tr', {},
          el('th', { textContent: 'Target Role' }),
          el('th', { textContent: 'Readiness Score' }),
          el('th', { textContent: 'Skill Gap' }),
          el('th', { textContent: 'Source' }),
          el('th', { textContent: 'Date' }),
          el('th', { textContent: 'Action' })
        )
      )
    );
    const tbody = el('tbody');
    rows.forEach(a => {
      const tier = getScoreTier(a.score);
      const gaps = a.details.filter(d => d.gap > 0).length;
      const gapPct = Math.max(0, Math.round((100 - a.score) * 10) / 10);
      const barFill = a.score >= 80 ? 'fill-emerald' : a.score >= 60 ? 'fill-blue' : a.score >= 40 ? 'fill-amber' : 'fill-rose';

      tbody.append(el('tr', {},
        el('td', {}, el('strong', { textContent: a.role })),
        el('td', {},
          el('div', { className: 'score-cell' },
            el('strong', { textContent: a.score + '%' }),
            el('div', { className: 'score-mini-track' },
              el('div', { className: 'mini-bar-fill ' + barFill, style: 'width:' + a.score + '%' })
            )
          )
        ),
        el('td', {}, el('span', { className: 'tier-badge ' + tier.cls, textContent: gapPct + '% (' + gaps + ' gap' + (gaps === 1 ? '' : 's') + ')' })),
        el('td', { className: 'muted', textContent: a.resume_name || 'Manual check' }),
        el('td', { className: 'muted', textContent: formatDate(a.created) }),
        el('td', {}, el('button', { className: 'btn btn-subtle btn-sm', type: 'button', textContent: 'View report', onClick: () => openReport(a) }))
      ));
    });
    table.append(tbody);
    wrap.append(table);
    return wrap;
  }

  function renderHistoryViews() {
    // Dashboard recent (top 5)
    const dashHist = $('dash-history');
    dashHist.replaceChildren();
    if (!state.history.length) {
      dashHist.append(el('div', { className: 'empty-state' },
        el('p', { textContent: 'No analyses saved yet. Complete your first skill gap evaluation to start building your history.' }),
        el('button', { className: 'btn btn-primary btn-sm', type: 'button', textContent: 'Run First Analysis', onClick: () => navigate('assessment') })
      ));
    } else {
      dashHist.append(buildHistoryTable(state.history.slice(0, 5)));
    }

    // Trend chart
    const trendCard = $('trend-card');
    if (state.history.length >= 2) {
      trendCard.hidden = false;
      renderTrendChart($('chart-trend'), state.history);
    } else {
      trendCard.hidden = true;
    }

    // Filtered History view
    const q = ($('history-search').value || '').trim().toLowerCase();
    const roleFilter = $('history-role-filter').value;
    const filtered = state.history.filter(a => {
      if (roleFilter && a.role !== roleFilter) return false;
      if (q && !a.role.toLowerCase().includes(q) && !(a.resume_name || '').toLowerCase().includes(q)) return false;
      return true;
    });

    const histEl = $('history');
    histEl.replaceChildren();
    if (!state.history.length) {
      histEl.append(el('div', { className: 'empty-state' },
        el('h3', { textContent: 'Your analysis history is empty' }),
        el('p', { textContent: 'Saved skill gap reports will appear here with trends across your target roles.' }),
        el('button', { className: 'btn btn-primary btn-sm', type: 'button', textContent: 'Start Assessment', onClick: () => navigate('assessment') })
      ));
    } else if (!filtered.length) {
      histEl.append(el('div', { className: 'empty-state' },
        el('p', { textContent: 'No analyses match your current search or role filter.' })
      ));
    } else {
      histEl.append(buildHistoryTable(filtered));
    }
  }

  async function fetchHistory() {
    const data = await api('/api/history');
    state.history = Array.isArray(data) ? data : [];
    renderHistoryViews();
    updateHeroAndKpis();
  }

  /* ---------- Event Wiring ---------- */
  function bindEvents() {
    // Navigation triggers anywhere in DOM
    document.querySelectorAll('[data-nav]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.preventDefault();
        navigate(btn.dataset.nav);
      });
    });
    window.addEventListener('hashchange', () => {
      const h = location.hash.replace('#', '');
      if (VIEW_META[h]) navigate(h, false);
    });

    // Mobile sidebar
    $('menu-toggle').onclick = openSidebar;
    $('sidebar-close').onclick = closeSidebar;
    $('sidebar-backdrop').onclick = closeSidebar;
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSidebar(); });

    // Theme toggle
    $('theme-toggle').onclick = toggleTheme;

    // Uploaders
    wireDropzone($('dash-dropzone'), $('dash-resume-input'), true);
    wireDropzone($('upload-dropzone'), $('resume'), false);
    $('upload-btn').onclick = () => {
      if (state.selectedFile) uploadResume(state.selectedFile, false);
    };
    $('file-remove-btn').onclick = clearSelectedFile;

    // Role select dropdown
    $('role').onchange = e => selectRole(e.target.value, true);
    $('reset-levels-btn').onclick = () => {
      applyDetectedToLevels();
      renderSkillMatrix();
      showToast('Ratings reset to resume-detected defaults.', 'info');
    };
    $('analyze').onclick = runAnalysis;

    // Report actions
    $('report-print').onclick = () => window.print();
    $('report-reanalyze').onclick = () => {
      const rep = state.currentReport;
      if (rep) {
        const matchRole = state.roles.find(r => r.name === rep.role);
        if (matchRole) {
          state.selectedRoleId = matchRole.id;
          $('role').value = String(matchRole.id);
          state.levels = {};
          rep.details.forEach(d => { state.levels[String(d.id)] = d.current; });
          renderRoleCards();
          renderSkillMatrix();
        }
      }
      navigate('assessment');
    };

    // Comparison filter tabs
    document.querySelectorAll('.filter-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        state.compFilter = tab.dataset.filter;
        document.querySelectorAll('.filter-tab').forEach(t => t.classList.toggle('active', t === tab));
        if (state.currentReport) renderComparisonCards(state.currentReport);
      });
    });

    // History refresh & filters
    const handleRefresh = async () => {
      try {
        await fetchHistory();
        showToast('History refreshed.', 'info');
      } catch (e) { showToast(e.message, 'error'); }
    };
    $('refresh').onclick = handleRefresh;
    $('dash-refresh').onclick = handleRefresh;
    $('history-search').addEventListener('input', renderHistoryViews);
    $('history-role-filter').addEventListener('change', renderHistoryViews);
  }

  /* ---------- Bootstrap ---------- */
  async function init() {
    bindEvents();
    const initialHash = location.hash.replace('#', '');
    if (VIEW_META[initialHash]) navigate(initialHash, false);

    try {
      const [rolesData, historyData] = await Promise.all([api('/api/roles'), api('/api/history')]);
      state.roles = Array.isArray(rolesData) ? rolesData : [];
      state.history = Array.isArray(historyData) ? historyData : [];
      setBackendStatus(true, 'API connected');

      // Populate role select & history filter
      const roleSel = $('role');
      const histFilter = $('history-role-filter');
      roleSel.replaceChildren();
      state.roles.forEach(r => {
        roleSel.append(el('option', { value: r.id, textContent: r.name }));
        histFilter.append(el('option', { value: r.name, textContent: r.name }));
      });

      if (state.roles.length) {
        selectRole(state.roles[0].id, true);
      }
      renderHistoryViews();
      if (state.history.length) {
        renderReport(state.history[0]);
      } else {
        updateHeroAndKpis();
      }
    } catch (e) {
      setBackendStatus(false, 'API offline');
      const alert = $('global-alert');
      alert.hidden = false;
      alert.textContent = 'Unable to connect to the backend API: ' + e.message + '. Make sure the Flask server is running.';
      $('analyze').disabled = true;
    }
  }

  init();
})();
