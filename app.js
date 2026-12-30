import { auditSkillMarkdown } from './lib/skillLinter.js';
import { renderShareCard } from './lib/shareCardCanvas.js';
import { evaluatePaidChannels, parseSpendCsv } from './lib/attributionMath.js';
import {
  CRITERIA,
  scorePartner,
  tierForScore,
  routeOwner,
  computeTimezoneGrid,
  buildPartnerBriefMarkdown,
} from './lib/partnerOverlap.js';

const state = {
  snapshot: null,
  presets: [],
  partners: [],
  selectedBucketId: 'desktop_os',
  selectedPresetId: 'paid-attribution-auditor',
  selectedPartnerId: 'ptr-002',
  teardownMode: 'after',
  paid: {
    targetCac: 180,
    maxPaybackMonths: 6,
    initialMrr: 49,
    monthlyRenewalRate: 0.72,
    upgradeAttachRate: 0.35,
    avgUpgradeCash: 89,
    unattributedPct: 13.2,
    channels: [
      { id: 'google_brand', label: 'Google Brand', spend: 1733, consoleConv: 54, overcount: 3.0, isOrganic: false },
      { id: 'google_nonbrand', label: 'Google Non-Brand', spend: 8156, consoleConv: 63, overcount: 5.25, isOrganic: false },
      { id: 'meta', label: 'Meta Ads', spend: 2865, consoleConv: 37, overcount: 2.64, isOrganic: false },
      { id: 'organic', label: 'Organic / GitHub', spend: 0, consoleConv: 0, overcount: 1, payingCustomers: 22, isOrganic: true },
    ],
  },
  weights: Object.fromEntries(CRITERIA.map((c) => [c.key, c.defaultWeight])),
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

let toastTimer = null;
function showToast(msg) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2100);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInlineCode(str) {
  return escapeHtml(str).replace(/`([^`]+)`/g, '<code class="mono" style="font-size:12px;background:var(--bg-surface-2);padding:1px 5px;border-radius:4px;">$1</code>');
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function fmtMoney(n) {
  return n === null || n === undefined ? 'N/A' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`Copied ${label}`);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(`Copied ${label}`);
  }
}

function shortDate(iso) {
  if (!iso) return 'N/A';
  return String(iso).slice(0, 10);
}

// ── Tab Navigation & Theme ──────────────────────────────────────────────────
function initChrome() {
  $$('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      $$('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${target}`));
      if (target === 'studio') updateStudio();
    });
  });

  const themeBtn = $('#theme-toggle-btn');
  themeBtn.addEventListener('click', () => {
    const root = document.documentElement;
    const next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    themeBtn.textContent = next === 'light' ? 'Dark Mode' : 'Light Mode';
    renderPaidCharts();
    renderOverlapSection();
  });

  $('#refresh-live-btn').addEventListener('click', refreshLiveFromGitHub);
}

async function refreshLiveFromGitHub() {
  const pill = $('#live-status');
  pill.textContent = 'Refreshing GitHub API…';
  try {
    const repoResp = await fetch('https://api.github.com/repos/NousResearch/hermes-agent', {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!repoResp.ok) throw new Error(`HTTP ${repoResp.status}`);
    const repoData = await repoResp.json();
    state.snapshot.repo.stargazers_count = repoData.stargazers_count;
    state.snapshot.repo.forks_count = repoData.forks_count;
    state.snapshot.repo.open_issues_count = repoData.open_issues_count;
    state.snapshot.repo.pushed_at = repoData.pushed_at;
    state.snapshot.fetched_at_utc = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    pill.textContent = `Live GitHub · ${shortDate(state.snapshot.fetched_at_utc)}`;
    pill.classList.remove('stale');
    renderRadar();
    showToast('Updated repo stats live from GitHub');
  } catch (err) {
    pill.textContent = `Snapshot · ${shortDate(state.snapshot?.fetched_at_utc)}`;
    pill.classList.add('stale');
    showToast(`Using verified snapshot (${err.message})`);
  }
}

// ── Tab 1: Live Friction Radar ──────────────────────────────────────────────
function renderRadar() {
  const snap = state.snapshot;
  if (!snap) return;
  const { repo, buckets, releases, fetched_at_utc } = snap;
  const pill = $('#live-status');
  pill.textContent = `Live Snapshot · ${shortDate(fetched_at_utc)}`;
  $('#radar-fetched-at').textContent = `UTC ${String(fetched_at_utc).replace('T', ' ').replace('Z', '')}`;

  const topBucket = [...buckets].sort((a, b) => b.open_count - a.open_count)[0];
  const stableRel = releases.find((r) => !String(r.tag_name || '').startsWith('canary')) || releases[0];
  const latestRel = releases[0];
  const kpis = [
    { label: 'GitHub Stars', value: fmtNum(repo.stargazers_count), note: `${fmtNum(repo.forks_count)} forks` },
    { label: 'Open Issues', value: fmtNum(repo.open_issues_count), note: `Pushed ${shortDate(repo.pushed_at)}` },
    { label: 'Top Friction Cluster', value: fmtNum(topBucket?.open_count || 0), note: topBucket?.short_label || 'N/A' },
    { label: 'Latest Stable', value: stableRel ? stableRel.tag_name : 'N/A', note: latestRel && latestRel !== stableRel ? `Canary ${shortDate(latestRel.published_at)}` : (stableRel ? shortDate(stableRel.published_at) : '') },
  ];

  $('#radar-kpis').innerHTML = kpis
    .map(
      (k) => `
      <div class="kpi-card">
        <div class="kpi-label">${escapeHtml(k.label)}</div>
        <div class="kpi-value">${escapeHtml(k.value)}</div>
        <div class="kpi-note">${escapeHtml(k.note)}</div>
      </div>`
    )
    .join('');

  const maxCount = Math.max(1, ...buckets.map((b) => b.open_count));
  const sorted = [...buckets].sort((a, b) => b.open_count - a.open_count);
  $('#radar-bar-chart').innerHTML = sorted
    .map((b) => {
      const pct = Math.max(2, (b.open_count / maxCount) * 100);
      const sel = b.id === state.selectedBucketId ? 'selected' : '';
      return `
        <div class="bar-row ${sel}" role="button" tabindex="0" data-bucket="${escapeHtml(b.id)}">
          <div class="bar-label">${escapeHtml(b.short_label)}</div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct.toFixed(1)}%;background:${escapeHtml(b.color)};"></div></div>
          <div class="bar-count">${fmtNum(b.open_count)}</div>
        </div>`;
    })
    .join('');

  $$('#radar-bar-chart .bar-row').forEach((row) => {
    const pick = () => {
      state.selectedBucketId = row.dataset.bucket;
      renderRadar();
    };
    row.addEventListener('click', pick);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pick();
      }
    });
  });

  $('#radar-releases').innerHTML =
    `<span class="field-inline">Recent Releases:</span>` +
    releases
      .slice(0, 4)
      .map(
        (r) =>
          `<a class="release-chip" href="${escapeHtml(r.html_url)}" target="_blank" rel="noopener">${escapeHtml(r.tag_name.length > 26 ? r.tag_name.slice(0, 26) + '…' : r.tag_name)} · ${shortDate(r.published_at)}</a>`
      )
      .join('');

  const activeBucket = buckets.find((b) => b.id === state.selectedBucketId) || sorted[0];
  if (!activeBucket) return;

  $('#spec-title').textContent = `PM / Growth Spec — ${activeBucket.short_label}`;
  $('#spec-owner').textContent = `Recommended Owner: ${activeBucket.pm_spec.owner} · ${fmtNum(activeBucket.open_count)} open issues`;
  $('#spec-body').innerHTML = [
    ['Problem', activeBucket.pm_spec.problem, ''],
    ['Hypothesis', activeBucket.pm_spec.hypothesis, 'emerald'],
    ['Primary Metric', activeBucket.pm_spec.metric, ''],
    ['Experiment', activeBucket.pm_spec.experiment, 'emerald'],
    ['Guardrail', activeBucket.pm_spec.guardrail, ''],
  ]
    .map(
      ([k, v, cls]) =>
        `<div class="spec-row ${cls}"><div class="spec-key">${escapeHtml(k)}</div><div class="spec-val">${formatInlineCode(v)}</div></div>`
    )
    .join('');

  $('#copy-spec-btn').onclick = () => {
    const md = [
      `# ${activeBucket.short_label} — PM & Growth Spec`,
      `Owner: ${activeBucket.pm_spec.owner}`,
      `Evidence: ${fmtNum(activeBucket.open_count)} open issues on NousResearch/hermes-agent (${shortDate(fetched_at_utc)})`,
      `- Problem: ${activeBucket.pm_spec.problem}`,
      `- Hypothesis: ${activeBucket.pm_spec.hypothesis}`,
      `- Primary Metric: ${activeBucket.pm_spec.metric}`,
      `- Experiment: ${activeBucket.pm_spec.experiment}`,
      `- Guardrail: ${activeBucket.pm_spec.guardrail}`,
    ].join('\n');
    copyText(md, 'PM spec');
  };

  $('#issues-table-title').textContent = `${activeBucket.label} (${fmtNum(activeBucket.open_count)} open)`;
  $('#issues-table-desc').textContent = activeBucket.description;
  $('#issues-github-link').href = activeBucket.issues[0]?.html_url
    ? 'https://github.com/NousResearch/hermes-agent/issues'
    : repo.html_url + '/issues';

  $('#radar-issues-tbody').innerHTML = activeBucket.issues
    .map(
      (iss) => `
      <tr>
        <td class="mono"><a href="${escapeHtml(iss.html_url)}" target="_blank" rel="noopener">#${iss.number}</a></td>
        <td><a href="${escapeHtml(iss.html_url)}" target="_blank" rel="noopener">${escapeHtml(iss.title)}</a></td>
        <td>${(iss.labels || []).map((lb) => `<span class="chip">${escapeHtml(lb)}</span>`).join('') || '<span class="muted">—</span>'}</td>
        <td class="num mono">${fmtNum(iss.comments)}</td>
        <td class="num mono" style="white-space:nowrap;">${shortDate(iss.created_at)}</td>
      </tr>`
    )
    .join('');
}

// ── Tab 2: Skill Share-Card Studio ──────────────────────────────────────────
function initStudio() {
  const presetsEl = $('#studio-presets');
  presetsEl.innerHTML = state.presets
    .map(
      (p) =>
        `<button type="button" class="preset-btn ${p.id === state.selectedPresetId ? 'active' : ''}" data-preset="${escapeHtml(p.id)}">${escapeHtml(p.id)} <span class="muted">(${escapeHtml(p.badge)})</span></button>`
    )
    .join('');

  $$('#studio-presets .preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedPresetId = btn.dataset.preset;
      $$('#studio-presets .preset-btn').forEach((b) => b.classList.toggle('active', b === btn));
      const p = state.presets.find((x) => x.id === state.selectedPresetId);
      if (p) {
        $('#studio-install-slug').value = p.slug;
        $('#studio-md-input').value = p.markdown;
        updateStudio();
      }
    });
  });

  const initial = state.presets.find((x) => x.id === state.selectedPresetId) || state.presets[0];
  if (initial) {
    $('#studio-install-slug').value = initial.slug;
    $('#studio-md-input').value = initial.markdown;
  }

  $('#studio-md-input').addEventListener('input', updateStudio);
  $('#studio-install-slug').addEventListener('input', updateStudio);

  $('#studio-fetch-btn').addEventListener('click', async () => {
    const raw = $('#studio-github-input').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/^\/+|\/+$/g, '');
    const parts = raw.split('/');
    if (parts.length < 3) {
      showToast('Enter owner/repo/path/to/skill');
      return;
    }
    const repo = `${parts[0]}/${parts[1]}`;
    const skillPath = parts.slice(2).join('/');
    showToast('Fetching SKILL.md from GitHub…');
    try {
      const resp = await fetch(`https://raw.githubusercontent.com/${repo}/main/${skillPath}/SKILL.md`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const md = await resp.text();
      $('#studio-install-slug').value = `${repo}/${skillPath}`;
      $('#studio-md-input').value = md;
      updateStudio();
      showToast(`Loaded ${skillPath}/SKILL.md`);
    } catch (err) {
      showToast(`Fetch failed (${err.message}); try pasting raw SKILL.md`);
    }
  });

  $('#download-png-btn').addEventListener('click', () => {
    const canvas = $('#share-card-canvas');
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    const audit = auditSkillMarkdown($('#studio-md-input').value);
    a.download = `hermes-skill-${audit.meta.name}.png`;
    a.href = url;
    a.click();
    showToast('Downloaded 1200×630 PNG card');
  });

  $('#copy-install-btn').addEventListener('click', () => {
    const slug = $('#studio-install-slug').value.trim();
    copyText(`hermes skills install ${slug}`, 'install command');
  });

  $('#copy-badge-btn').addEventListener('click', () => {
    const audit = auditSkillMarkdown($('#studio-md-input').value);
    const label = audit.verdict === 'SAFE' ? 'verified_safe' : audit.verdict.toLowerCase();
    const color = audit.verdict === 'SAFE' ? '10B981' : audit.verdict === 'CAUTION' ? '2563EB' : 'E11D48';
    const md = `![Hermes Skill ${audit.verdict}](https://img.shields.io/badge/hermes--skill-${label}-${color})`;
    copyText(md, 'Markdown badge');
  });

  updateStudio();
}

function updateStudio() {
  const md = $('#studio-md-input').value;
  const slug = $('#studio-install-slug').value.trim();
  const audit = auditSkillMarkdown(md);
  renderShareCard($('#share-card-canvas'), audit, slug);

  const pill = $('#studio-verdict-pill');
  pill.textContent = `${audit.verdict} · ${audit.lintFindings.length} lint`;
  pill.className = `verdict-pill ${audit.verdict.toLowerCase()}`;

  $('#studio-audit-summary').innerHTML = [
    `Desc: ${audit.meta.descLength}/60 chars`,
    `Body: ~${fmtNum(audit.meta.estTokens)} tokens`,
    `Security Findings: ${audit.securityFindings.length}`,
    `Lint Findings: ${audit.lintFindings.length}`,
  ]
    .map((txt) => `<span class="mono-tag">${escapeHtml(txt)}</span>`)
    .join('');

  const items = [
    ...audit.securityFindings.map(
      (f) => `<div class="finding-item sec"><strong>[${escapeHtml(f.severity.toUpperCase())}] ${escapeHtml(f.rule)}</strong> — ${escapeHtml(f.message)}</div>`
    ),
    ...audit.lintFindings.map(
      (f) => `<div class="finding-item lint"><strong>[${escapeHtml(f.severity.toUpperCase())}] ${escapeHtml(f.rule)}</strong> — ${escapeHtml(f.message)}</div>`
    ),
  ];

  $('#studio-findings-box').innerHTML = items.length
    ? `<h3>Audit Findings (${items.length})</h3>${items.join('')}`
    : `<h3>Audit Passed</h3><p class="muted" style="margin-top:4px;">0 security findings and 0 lint warnings under Hermes authoring standards.</p>`;
}

// ── Tab 3: Paid Media & Comparison Lab ──────────────────────────────────────
function initPaidLab() {
  const controls = [
    { key: 'brandSpend', label: 'Google Brand Spend', min: 500, max: 10000, step: 100, get: () => state.paid.channels[0].spend, set: (v) => (state.paid.channels[0].spend = v), fmt: (v) => `$${fmtNum(v)}` },
    { key: 'nbSpend', label: 'Google Non-Brand Spend', min: 500, max: 15000, step: 100, get: () => state.paid.channels[1].spend, set: (v) => (state.paid.channels[1].spend = v), fmt: (v) => `$${fmtNum(v)}` },
    { key: 'metaSpend', label: 'Meta Ads Spend', min: 500, max: 15000, step: 100, get: () => state.paid.channels[2].spend, set: (v) => (state.paid.channels[2].spend = v), fmt: (v) => `$${fmtNum(v)}` },
    { key: 'targetCac', label: 'Target CAC Ceiling', min: 80, max: 400, step: 10, get: () => state.paid.targetCac, set: (v) => (state.paid.targetCac = v), fmt: (v) => `$${v}` },
    { key: 'nbOvercount', label: 'Non-Brand Overcount', min: 1.0, max: 6.5, step: 0.1, get: () => state.paid.channels[1].overcount, set: (v) => (state.paid.channels[1].overcount = v), fmt: (v) => `${v.toFixed(1)}x` },
    { key: 'initialMrr', label: 'Initial Monthly Price', min: 19, max: 149, step: 5, get: () => state.paid.initialMrr, set: (v) => (state.paid.initialMrr = v), fmt: (v) => `$${v}/mo` },
    { key: 'renewalRate', label: 'Monthly Renewal Rate', min: 0.4, max: 0.96, step: 0.02, get: () => state.paid.monthlyRenewalRate, set: (v) => (state.paid.monthlyRenewalRate = v), fmt: (v) => `${Math.round(v * 100)}%` },
    { key: 'upgradeAttach', label: 'Upgrade Attach Rate', min: 0, max: 0.8, step: 0.05, get: () => state.paid.upgradeAttachRate, set: (v) => (state.paid.upgradeAttachRate = v), fmt: (v) => `${Math.round(v * 100)}%` },
  ];

  $('#paid-controls').innerHTML = controls
    .map(
      (c) => `
      <div class="slider-box">
        <div class="slider-head">
          <span>${escapeHtml(c.label)}</span>
          <span class="slider-val" id="val-${c.key}">${escapeHtml(c.fmt(c.get()))}</span>
        </div>
        <input type="range" id="ctrl-${c.key}" min="${c.min}" max="${c.max}" step="${c.step}" value="${c.get()}" />
      </div>`
    )
    .join('');

  controls.forEach((c) => {
    const el = $(`#ctrl-${c.key}`);
    el.addEventListener('input', () => {
      const val = Number(el.value);
      c.set(val);
      $(`#val-${c.key}`).textContent = c.fmt(val);
      renderPaidCharts();
    });
  });

  $('#paid-csv-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const grouped = parseSpendCsv(text);
    if (!grouped) {
      showToast('CSV needs channel, spend_usd, ad_console_conversions');
      return;
    }
    state.paid.channels.forEach((ch) => {
      if (!ch.isOrganic && grouped[ch.id]) {
        ch.spend = Math.round(grouped[ch.id].spend);
        ch.consoleConv = Math.round(grouped[ch.id].consoleConv);
      }
    });
    $('#ctrl-brandSpend').value = state.paid.channels[0].spend;
    $('#val-brandSpend').textContent = `$${fmtNum(state.paid.channels[0].spend)}`;
    $('#ctrl-nbSpend').value = state.paid.channels[1].spend;
    $('#val-nbSpend').textContent = `$${fmtNum(state.paid.channels[1].spend)}`;
    $('#ctrl-metaSpend').value = state.paid.channels[2].spend;
    $('#val-metaSpend').textContent = `$${fmtNum(state.paid.channels[2].spend)}`;
    renderPaidCharts();
    showToast(`Imported ${file.name} locally`);
  });

  $$('[data-teardown]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.teardownMode = btn.dataset.teardown;
      $$('[data-teardown]').forEach((b) => b.classList.toggle('active', b === btn));
      renderTeardown();
    });
  });

  renderPaidCharts();
  renderTeardown();
}

function renderPaidCharts() {
  const res = evaluatePaidChannels(state.paid);
  const { channels, totals } = res;
  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  const ink = isLight ? '#09090B' : '#F3F4F6';
  const sub = isLight ? '#52525B' : '#9CA3AF';
  const grid = isLight ? 'rgba(9,9,11,0.10)' : 'rgba(255,255,255,0.08)';

  const kpis = [
    { label: 'Total Paid Spend', value: fmtMoney(totals.totalSpend), note: `${totals.totalPaidCustomers} verified paying` },
    { label: 'Blended True CAC', value: fmtMoney(totals.blendedPaidCac), note: `Target <= $${state.paid.targetCac}` },
    { label: '6-Mo Net Cash', value: fmtMoney(totals.totalNetCash6Mo), note: `LTV:CAC ${totals.blendedLtvToCac ? totals.blendedLtvToCac.toFixed(2) + 'x' : 'N/A'}` },
    { label: 'Unattributed Share', value: `${totals.unattributedPct.toFixed(1)}%`, note: 'Stated plainly — never hidden' },
  ];

  $('#paid-kpis').innerHTML = kpis
    .map(
      (k) => `<div class="kpi-card"><div class="kpi-label">${escapeHtml(k.label)}</div><div class="kpi-value">${escapeHtml(k.value)}</div><div class="kpi-note">${escapeHtml(k.note)}</div></div>`
    )
    .join('');

  // SVG: Console CPA vs True CAC
  const paidOnly = channels.filter((c) => !c.isOrganic);
  const maxVal = Math.max(state.paid.targetCac * 1.4, ...paidOnly.map((c) => Math.max(c.consoleCpa || 0, c.trueCac || 0)));
  const svgW = 580;
  const svgH = 210;
  const padL = 56;
  const padR = 24;
  const padB = 42;
  const padT = 24;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const yScale = (v) => padT + plotH - (v / maxVal) * plotH;
  const targetY = yScale(state.paid.targetCac);

  const bars = paidOnly
    .map((c, idx) => {
      const grpW = plotW / paidOnly.length;
      const cx = padL + idx * grpW + grpW / 2;
      const bw = 32;
      const h1 = ((c.consoleCpa || 0) / maxVal) * plotH;
      const h2 = ((c.trueCac || 0) / maxVal) * plotH;
      const trueColor = c.action === 'SCALE' ? '#10B981' : c.action === 'CUT' ? '#E11D48' : '#2563EB';
      return `
        <rect x="${cx - bw - 4}" y="${padT + plotH - h1}" width="${bw}" height="${h1}" rx="4" fill="#3B82F6" opacity="0.48" />
        <text x="${cx - bw / 2 - 4}" y="${padT + plotH - h1 - 6}" text-anchor="middle" fill="${sub}" font-size="10" font-family="JetBrains Mono, monospace">$${Math.round(c.consoleCpa || 0)}</text>
        <rect x="${cx + 4}" y="${padT + plotH - h2}" width="${bw}" height="${h2}" rx="4" fill="${trueColor}" />
        <text x="${cx + bw / 2 + 4}" y="${padT + plotH - h2 - 6}" text-anchor="middle" fill="${ink}" font-size="10" font-weight="600" font-family="JetBrains Mono, monospace">$${Math.round(c.trueCac || 0)}</text>
        <text x="${cx}" y="${svgH - 18}" text-anchor="middle" fill="${ink}" font-size="11" font-weight="600">${escapeHtml(c.label)}</text>`;
    })
    .join('');

  $('#paid-cac-chart').innerHTML = `
    <svg viewBox="0 0 ${svgW} ${svgH}" width="100%" style="max-height:220px;" role="img" aria-label="Console CPA versus True Paying CAC">
      <line x1="${padL}" y1="${targetY}" x2="${svgW - padR}" y2="${targetY}" stroke="#10B981" stroke-dasharray="4 4" stroke-width="1.5" />
      <rect x="${padL}" y="${Math.max(2, targetY - 19)}" width="86" height="16" rx="4" fill="${isLight ? '#FFFFFF' : '#111318'}" opacity="0.92" />
      <text x="${padL + 4}" y="${Math.max(13, targetY - 7)}" text-anchor="start" fill="#10B981" font-size="10" font-weight="600" font-family="JetBrains Mono, monospace">Target $${state.paid.targetCac}</text>
      <line x1="${padL}" y1="${padT + plotH}" x2="${svgW - padR}" y2="${padT + plotH}" stroke="${grid}" />
      ${bars}
    </svg>
    <div class="legend-row">
      <span><i class="dot" style="background:#3B82F6;opacity:0.55;"></i>Ad-Console CPA</span>
      <span><i class="dot" style="background:#10B981;"></i>True CAC (SCALE)</span>
      <span><i class="dot" style="background:#2563EB;"></i>True CAC (HOLD)</span>
      <span><i class="dot" style="background:#E11D48;"></i>True CAC (CUT)</span>
    </div>`;

  // SVG: 6-Month Cumulative Cash per Customer vs Brand & Non-Brand CAC lines
  const curve = paidOnly[0]?.curve || [];
  const pMax = Math.max(state.paid.targetCac * 1.4, curve[curve.length - 1]?.cashPerCustomer || 200);
  const pH = 165;
  const pPlotH = pH - 42;
  const px = (i) => 56 + (i / 5) * (svgW - 88);
  const py = (v) => 16 + pPlotH - (v / pMax) * pPlotH;
  const pts = curve.map((d, i) => `${px(i).toFixed(1)},${py(d.cashPerCustomer).toFixed(1)}`).join(' ');
  const dots = curve
    .map(
      (d, i) => `
      <circle cx="${px(i)}" cy="${py(d.cashPerCustomer)}" r="4" fill="#10B981" />
      <text x="${px(i)}" y="${py(d.cashPerCustomer) - 8}" text-anchor="middle" fill="${ink}" font-size="10" font-family="JetBrains Mono, monospace">$${Math.round(d.cashPerCustomer)}</text>
      <text x="${px(i)}" y="${pH - 8}" text-anchor="middle" fill="${sub}" font-size="10">M${d.month}</text>`
    )
    .join('');

  $('#paid-payback-chart').innerHTML = `
    <svg viewBox="0 0 ${svgW} ${pH}" width="100%" style="max-height:175px;" role="img" aria-label="6-month cumulative collected cash per customer">
      <line x1="56" y1="${py(state.paid.targetCac)}" x2="${svgW - 32}" y2="${py(state.paid.targetCac)}" stroke="#3B82F6" stroke-dasharray="4 4" stroke-width="1.3" />
      <rect x="58" y="${Math.max(2, py(state.paid.targetCac) - 18)}" width="110" height="16" rx="4" fill="${isLight ? '#FFFFFF' : '#111318'}" opacity="0.92" />
      <text x="62" y="${Math.max(13, py(state.paid.targetCac) - 6)}" text-anchor="start" fill="#3B82F6" font-size="10" font-weight="600" font-family="JetBrains Mono, monospace">Target CAC $${state.paid.targetCac}</text>
      <polyline points="${pts}" fill="none" stroke="#10B981" stroke-width="2.5" stroke-linejoin="round" />
      ${dots}
    </svg>`;

  $('#paid-decision-cards').innerHTML = channels
    .map(
      (c) => `
      <div class="decision-card">
        <div class="decision-card-head">
          <strong>${escapeHtml(c.label)}</strong>
          <span class="verdict-pill ${c.action.toLowerCase()}">${escapeHtml(c.action)}</span>
        </div>
        <div class="mono" style="font-size:12px;color:var(--text-secondary);">
          ${c.isOrganic ? `Paying: ${c.payingCustomers} · 6-Mo Cash: ${fmtMoney(c.netCash6Mo)}` : `CAC: ${fmtMoney(c.trueCac)} · LTV:CAC: ${c.ltvToCac ? c.ltvToCac.toFixed(2) + 'x' : 'N/A'} · Payback: ${c.paybackMonths ?? 'N/A'} mo`}
        </div>
        <p class="muted" style="margin-top:6px;">${escapeHtml(c.rationale)}</p>
      </div>`
    )
    .join('');

  $('#paid-gaps').innerHTML = `
    <div class="gap-panel">
      <h3>Measurable Now</h3>
      <ul>
        <li>Paid search split cleanly into <code>google_brand</code> vs <code>google_nonbrand</code> beside <code>organic</code>.</li>
        <li>Month 1–6 upgrades and renewals included in 6-month collected cash (invisible inside ad consoles).</li>
        <li>Explicit unattributed bucket (${totals.unattributedPct.toFixed(1)}%) rather than forced last-click guesswork.</li>
      </ul>
    </div>
    <div class="gap-panel">
      <h3>Cannot Measure Yet (Blind Spots)</h3>
      <ul>
        <li>Dark-social sharing via Discord, Telegram, Slack, and private DMs.</li>
        <li>View-through lift without click IDs and cross-device mobile-to-CLI installs.</li>
        <li>Post-Month-6 renewal cash beyond the current export window.</li>
      </ul>
    </div>`;
}

function renderTeardown() {
  const isAfter = state.teardownMode === 'after';
  $('#paid-teardown-body').innerHTML = isAfter
    ? `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <div><strong>Headline:</strong> "Run an open-source AI agent on your own machine, your own models, and your own skills."</div>
        <span class="verdict-pill safe">RECOMMENDED</span>
      </div>
      <div class="teardown-grid">
        <div class="teardown-card"><div class="spec-key">Proof Above Fold</div><div class="spec-val">Side-by-side matrix: Open weights, local storage, zero lock-in vs. closed SaaS wrappers.</div></div>
        <div class="teardown-card"><div class="spec-key">First Action</div><div class="spec-val">1-line copyable install command + live demo preview (no forced credit card gate).</div></div>
        <div class="teardown-card"><div class="spec-key">Conversion Hook</div><div class="spec-val">Track <code>copy_install</code> -> <code>first_tool_success</code> -> <code>paid_upgrade</code> back to search keyword.</div></div>
      </div>`
    : `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <div><strong>Headline:</strong> "The Ultimate Next-Gen AI Agent Platform for Everyone"</div>
        <span class="verdict-pill cut">LEAKS SPEND</span>
      </div>
      <div class="teardown-grid">
        <div class="teardown-card"><div class="spec-key">Why It Leaks</div><div class="spec-val">Vague buzzwords fail cold non-brand searchers comparing specific alternatives.</div></div>
        <div class="teardown-card"><div class="spec-key">Friction</div><div class="spec-val">Blocks exploration behind account creation before proving a single workflow works.</div></div>
        <div class="teardown-card"><div class="spec-key">Blind Spot</div><div class="spec-val">Reports raw signups to Google Ads while ignoring upgrade/renewal payback.</div></div>
      </div>`;
}

// ── Tab 4: Partner Triage & Overlap ─────────────────────────────────────────
function initPartners() {
  const sliders = CRITERIA.map(
    (c) => `
      <div class="slider-box">
        <div class="slider-head">
          <span>${escapeHtml(c.label)}</span>
          <span class="slider-val" id="wval-${c.key}">${Math.round(state.weights[c.key] * 100)}%</span>
        </div>
        <input type="range" id="wctrl-${c.key}" min="0" max="0.50" step="0.05" value="${state.weights[c.key]}" />
      </div>`
  ).join('');
  $('#partner-weight-sliders').innerHTML = sliders;

  CRITERIA.forEach((c) => {
    const el = $(`#wctrl-${c.key}`);
    el.addEventListener('input', () => {
      state.weights[c.key] = Number(el.value);
      $(`#wval-${c.key}`).textContent = `${Math.round(state.weights[c.key] * 100)}%`;
      renderPartnerQueue();
      renderOverlapSection();
    });
  });

  $('#us-tz-select').addEventListener('change', renderOverlapSection);
  $('#partner-tz-select').addEventListener('change', renderOverlapSection);

  renderPartnerQueue();
  renderOverlapSection();
}

function getScoredPartners() {
  return state.partners
    .map((p) => {
      const score = scorePartner(p.scores, state.weights);
      const tier = tierForScore(score);
      const owner = routeOwner(p.partner_type, tier);
      return { ...p, _score: score, _tier: tier, _owner: owner };
    })
    .sort((a, b) => b._score - a._score);
}

function renderPartnerQueue() {
  const list = getScoredPartners();
  $('#partner-queue-tbody').innerHTML = list
    .map(
      (p) => `
      <tr class="clickable ${p.id === state.selectedPartnerId ? 'selected-row' : ''}" data-pid="${escapeHtml(p.id)}">
        <td><span class="verdict-pill ${p._tier.toLowerCase()}">${p._tier}</span></td>
        <td class="num mono">${p._score.toFixed(1)}</td>
        <td><strong>${escapeHtml(p.organization)}</strong><div class="muted">${escapeHtml(p.partner_type)}</div></td>
        <td>${escapeHtml(p._owner)}</td>
        <td class="mono">UTC${p.tz_offset_hours >= 0 ? '+' : ''}${p.tz_offset_hours}</td>
      </tr>`
    )
    .join('');

  $$('#partner-queue-tbody tr').forEach((tr) => {
    tr.addEventListener('click', () => {
      state.selectedPartnerId = tr.dataset.pid;
      const found = list.find((x) => x.id === state.selectedPartnerId);
      if (found) {
        const tzSelect = $('#partner-tz-select');
        const matchingOpt = Array.from(tzSelect.options).find((o) => Number(o.value) === Number(found.tz_offset_hours));
        if (matchingOpt) tzSelect.value = matchingOpt.value;
      }
      renderPartnerQueue();
      renderOverlapSection();
    });
  });
}

function renderOverlapSection() {
  const usOff = Number($('#us-tz-select').value);
  const pOff = Number($('#partner-tz-select').value);
  const grid = computeTimezoneGrid(usOff, pOff);
  const list = getScoredPartners();
  const active = list.find((x) => x.id === state.selectedPartnerId) || list[0];

  $('#overlap-summary').textContent = grid.bestSummary;

  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  const offFill = isLight ? '#E4E4E7' : '#1F2530';
  const labelInk = isLight ? '#52525B' : '#9CA3AF';
  const svgW = 620;
  const svgH = 98;
  const cellW = (svgW - 12) / 24;

  const cells = grid.hours
    .map((h, i) => {
      const x = 6 + i * cellW;
      const fill = h.state === 'preferred' ? '#10B981' : h.state === 'flexible' ? '#2563EB' : offFill;
      const showLbl = i % 3 === 0;
      return `
        <rect x="${x.toFixed(1)}" y="24" width="${(cellW - 2).toFixed(1)}" height="38" rx="4" fill="${fill}" />
        ${showLbl ? `<text x="${(x + cellW / 2 - 1).toFixed(1)}" y="15" text-anchor="middle" fill="${labelInk}" font-size="9" font-family="JetBrains Mono, monospace">${String(h.usHour).padStart(2, '0')}</text>` : ''}
        ${showLbl ? `<text x="${(x + cellW / 2 - 1).toFixed(1)}" y="78" text-anchor="middle" fill="${labelInk}" font-size="9" font-family="JetBrains Mono, monospace">${String(h.partnerHour).padStart(2, '0')}</text>` : ''}`;
    })
    .join('');

  $('#overlap-grid-svg').innerHTML = `
    <svg viewBox="0 0 ${svgW} ${svgH}" width="100%" role="img" aria-label="24-hour US to global meeting overlap bar">
      ${cells}
      <text x="6" y="94" fill="${labelInk}" font-size="9">Top: Operator local hour · Bottom: Partner local hour</text>
    </svg>`;

  if (active) {
    $('#partner-detail-title').textContent = `${active.organization} (${active._tier} · ${active._score.toFixed(1)})`;
    $('#partner-detail-sub').textContent = `Owner: ${active._owner} · ${active.region}`;
    const brief = buildPartnerBriefMarkdown(active, active._score, active._tier, active._owner, grid.bestSummary, '2026-12-29');
    $('#partner-brief-preview').innerHTML = `<h3>1-Page Handoff Brief</h3><pre class="mono" style="white-space:pre-wrap;font-size:11.5px;margin:8px 0 0;color:var(--text-secondary);">${escapeHtml(brief)}</pre>`;
    $('#copy-brief-btn').onclick = () => copyText(brief, 'partner brief');
  }
}

// ── Boot ────────────────────────────────────────────────────────────────────
async function boot() {
  initChrome();
  const [snapResp, presetResp, partnerResp] = await Promise.all([
    fetch('./data/hermes_live_snapshot.json'),
    fetch('./data/preset_skills.json'),
    fetch('./data/sample_partners.json'),
  ]);
  state.snapshot = await snapResp.json();
  state.presets = await presetResp.json();
  state.partners = await partnerResp.json();

  renderRadar();
  initStudio();
  initPaidLab();
  initPartners();
}

boot().catch((err) => {
  console.error('Hermes Pulse boot error:', err);
  $('#live-status').textContent = 'Load error';
});
