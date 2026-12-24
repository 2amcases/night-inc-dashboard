/* Last edited: 2026-09-03 06:25 PM EDT (winner panel + history show top 5, not just #1) */
/* nighthq live dashboard — polls the unified backend and renders stat
   panels. No build step, no framework — matches the rest of the portfolio. */

const CONFIG = window.DASH_CONFIG || { BACKEND_URL: 'http://localhost:4200' };
const REFRESH_MS = 60000;
const TOKEN_KEY = 'nighthq_dash_token';

function $(sel) { return document.querySelector(sel); }

async function fetchJSON(path, opts = {}) {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const res = await fetch(`${CONFIG.BACKEND_URL}${path}`, {
    ...opts,
    headers: { ...(opts.headers || {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  if (res.status === 401) { sessionStorage.removeItem(TOKEN_KEY); showAuthGate(); throw new Error('Unauthorized'); }
  if (!res.ok) throw Object.assign(new Error(`${path} → ${res.status}`), { status: res.status });
  return res.json();
}

// ── password gate ────────────────────────────────────────────────────────
function showAuthGate() {
  const gate = document.getElementById('auth-gate');
  const content = document.getElementById('dashboard-content');
  if (gate) gate.style.display = 'flex';
  if (content) content.style.display = 'none';
  window.dispatchEvent(new Event('dashboard-auth-required'));
}

function hideAuthGate() {
  const gate = document.getElementById('auth-gate');
  const content = document.getElementById('dashboard-content');
  if (gate) gate.style.display = 'none';
  if (content) content.style.display = 'block';
}

// Logs in against the mega backend's shared JWT auth (routes/auth.js) —
// email is omitted so the server defaults to its own ADMIN_EMAIL, keeping
// this a single-password login like before, just token-based now instead of
// resending the raw password on every request.
async function login(password) {
  const res = await fetch(`${CONFIG.BACKEND_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data.success ? data.token : null;
}

async function verifyToken(token) {
  const res = await fetch(`${CONFIG.BACKEND_URL}/api/auth/verify`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  return !!data.valid;
}

async function initAuth() {
  // Always ready, not only when the page opens signed out: a login that expires brings the sign-in screen back.
  const submit = document.getElementById('auth-submit');
  const input  = document.getElementById('auth-input');
  const error  = document.getElementById('auth-error');
  const attempt = async () => {
    const token = await login(input.value);
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token);
      input.value = '';
      error.style.display = 'none';
      hideAuthGate();
      startDashboard();
    } else {
      error.style.display = 'block';
    }
  };
  if (submit && input) {
    submit.addEventListener('click', attempt);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') attempt(); });
  }

  const stored = sessionStorage.getItem(TOKEN_KEY);
  if (stored && await verifyToken(stored)) {
    hideAuthGate();
    startDashboard();
    return;
  }
  sessionStorage.removeItem(TOKEN_KEY);
  showAuthGate();
}

function fmtMoney(cents, currency = 'USD') {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format((cents || 0) / 100);
}

function fmtNum(n) {
  return new Intl.NumberFormat('en-US').format(n || 0);
}

function badge(source) {
  if (source === 'live') return `<span class="badge live">Live</span>`;
  if (source === 'unavailable') return `<span class="badge mock">Unavailable</span>`;
  return `<span class="badge mock">Mock</span>`;
}

function sparkline(points, valueKey) {
  const values = points.map(p => p[valueKey]);
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const range = max - min || 1;
  const w = 280, h = 40;
  const step = w / Math.max(points.length - 1, 1);
  const coords = values.map((v, i) => {
    const x = i * step;
    const y = h - ((v - min) / range) * h;
    return [x, y];
  });
  const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const fill = `${line} L${w},${h} L0,${h} Z`;
  return `<svg class="sparkline" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <path class="fill" d="${fill}"></path>
    <path d="${line}"></path>
  </svg>`;
}

// Everything the backend sends is text, never markup: player names, coupon notes and AI text can come from strangers, and this page
// holds the dashboard login. Every outside value in a template below goes through esc(). test/dashboard-escape.test.js checks it.
function esc(value) {
  return String(value ?? '').replace(/[&<>"'`]/g, c => `&#${c.charCodeAt(0)};`);
}

function setHTML(id, html) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = html;
}

async function loadConnections() {
  try {
    const d = await fetchJSON('/api/connections');
    const tiles = d.services.map(s => `
      <div class="conn-tile">
        <span class="conn-dot ${esc(s.status)}"></span>
        <div>
          <div class="conn-name">${esc(s.name)}</div>
          <div class="conn-detail">${esc(s.status)} · ${esc(s.detail)}</div>
        </div>
      </div>
    `).join('');
    setHTML('connections-panel', `
      <div class="panel-head"><div class="panel-title">Connected Properties</div></div>
      <div class="conn-grid">${tiles}</div>
    `);
  } catch (e) {
    setHTML('connections-panel', `<div class="err">Connection status unavailable.</div>`);
  }
}

async function loadInsight() {
  try {
    const data = await fetchJSON('/api/insights');
    setHTML('insight-panel', `
      <div class="insight-banner">
        <div class="glyph">AI</div>
        <div>
          <p>${esc(data.insight)}</p>
          <div class="meta">${data.generatedWith === 'claude' ? 'Generated by Claude' : 'Fallback summary'} · refreshes every 10 min</div>
        </div>
      </div>
    `);
  } catch (e) {
    setHTML('insight-panel', `<div class="err">Insight unavailable — backend unreachable.</div>`);
  }
}

async function loadPurchases() {
  try {
    const d = await fetchJSON('/api/stats/purchases');
    setHTML('purchases-panel', `
      <div class="panel-head">
        <div class="panel-title">Purchases — 2AM Store</div>
        ${badge(d.source)}
      </div>
      <div class="stat-grid">
        <div class="stat-tile">
          <div class="stat-label">Last 30 Days</div>
          <div class="stat-value">${fmtMoney(d.last30DaysRevenueCents, d.currency)}</div>
          <div class="stat-sub">${fmtNum(d.last30DaysOrderCount)} orders</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">Today</div>
          <div class="stat-value">${fmtMoney(d.todayRevenueCents, d.currency)}</div>
        </div>
        <div class="stat-tile" style="grid-column:span 2">
          <div class="stat-label">14-Day Trend</div>
          ${sparkline(d.dailyTrend, 'cents')}
        </div>
      </div>
      ${d.note ? `<div class="panel-note">${esc(d.note)}</div>` : ''}
    `);
  } catch (e) {
    setHTML('purchases-panel', `<div class="err">Purchase stats unavailable.</div>`);
  }
}

async function loadDownloads() {
  try {
    const d = await fetchJSON('/api/stats/downloads');
    // Real per-app numbers only. When the backend can't read Apple's reports it
    // sends no apps at all and a note, and this panel shows just that note.
    const cards = (d.apps || []).map(app => app.error
      ? `<div class="stat-tile"><div class="stat-label">${esc(app.app)}</div><div class="stat-sub">${esc(app.error)}</div></div>`
      : `
      <div class="stat-tile">
        <div class="stat-label">${esc(app.app)}</div>
        <div class="stat-value">${fmtNum(app.last30Days)}</div>
        <div class="stat-sub">first-time downloads, last 30 days</div>
        ${sparkline(app.dailyTrend, 'count')}
      </div>
    `).join('');
    setHTML('downloads-panel', `
      <div class="panel-head">
        <div class="panel-title">App Downloads</div>
        ${badge(d.source)}
      </div>
      ${cards ? `<div class="stat-grid">${cards}</div>` : ''}
      ${d.note ? `<div class="panel-note">${esc(d.note)}</div>` : ''}
    `);
  } catch (e) {
    setHTML('downloads-panel', `<div class="err">Download stats unavailable.</div>`);
  }
}

function buildStateColor(state) {
  if (state === 'VALID') return 'var(--green)';
  if (state === 'PROCESSING') return 'var(--amber)';
  if (state === 'FAILED' || state === 'INVALID') return 'var(--red)';
  return 'var(--muted-dim)';
}

async function loadTestFlight() {
  try {
    const d = await fetchJSON('/api/stats/testflight');
    const cards = d.apps.map(app => {
      if (app.error) return `<div class="stat-tile"><div class="stat-label">${esc(app.app)}</div><div class="panel-note" style="margin:8px 0 0;padding:0;border:none">${esc(app.error)}</div></div>`;
      const build = app.latestBuild;
      const buildLine = build && !build.error
        ? `Build ${esc(build.version)} · <span style="color:${buildStateColor(build.processingState)}">${esc(build.processingState)}</span>`
        : 'No builds yet';
      const uploaded = build?.uploadedDate ? new Date(build.uploadedDate).toLocaleDateString() : '—';
      return `
        <div class="stat-tile">
          <div class="stat-label">${esc(app.app)}</div>
          <div class="stat-value">${fmtNum(app.betaTesters)}</div>
          <div class="stat-sub">beta testers</div>
          <div class="stat-sub" style="margin-top:8px">${buildLine}</div>
          <div class="stat-sub">Uploaded ${esc(uploaded)}</div>
        </div>
      `;
    }).join('');
    setHTML('testflight-panel', `
      <div class="panel-head">
        <div class="panel-title">TestFlight</div>
        ${badge(d.source)}
      </div>
      <div class="stat-grid">${cards}</div>
      ${d.note ? `<div class="panel-note">${esc(d.note)}</div>` : ''}
    `);
  } catch (e) {
    setHTML('testflight-panel', `<div class="err">TestFlight status unavailable.</div>`);
  }
}

async function loadLoyalty() {
  try {
    const d = await fetchJSON('/api/stats/loyalty');
    const tierRows = d.by_tier.map(t => `
      <div class="mini-row"><span class="k">${esc(t.tier)}</span><span class="v">${fmtNum(t.accounts)}</span></div>
    `).join('') || `<div class="skel">No accounts yet.</div>`;
    setHTML('loyalty-panel', `
      <div class="panel-head">
        <div class="panel-title">Loyalty &amp; Rewards</div>
        ${badge('live')}
      </div>
      <div class="stat-grid">
        <div class="stat-tile">
          <div class="stat-label">Accounts</div>
          <div class="stat-value">${fmtNum(d.total_accounts)}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">Points Outstanding</div>
          <div class="stat-value">${fmtNum(d.points_outstanding)}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">Rewards Minted</div>
          <div class="stat-value">${fmtNum(d.rewards_minted)}</div>
          <div class="stat-sub">${fmtNum(d.rewards_redeemed)} redeemed · ${fmtMoney(d.reward_value_minted * 100)} value</div>
        </div>
      </div>
      <div style="margin-top:14px">${tierRows}</div>
    `);
  } catch (e) {
    setHTML('loyalty-panel', `<div class="err">Loyalty stats unavailable.</div>`);
  }
}

async function loadComms() {
  try {
    const d = await fetchJSON('/api/stats/comms');
    const sentByChannel = {};
    for (const row of d.by_channel) {
      if (row.status !== 'sent') continue;
      sentByChannel[row.channel] = (sentByChannel[row.channel] || 0) + row.count;
    }
    const channelRows = ['email', 'chat', 'sms'].map(ch => `
      <div class="mini-row"><span class="k">${esc(ch)}</span><span class="v">${fmtNum(sentByChannel[ch] || 0)}</span></div>
    `).join('');
    const templateRows = d.by_template.map(t => `
      <div class="mini-row"><span class="k">${esc(t.template)}</span><span class="v">${fmtNum(t.count)}</span></div>
    `).join('') || `<div class="skel">No sends yet.</div>`;
    const recentRows = d.recent.map(r => `
      <div class="mini-row"><span class="k">${esc(r.channel)} · ${esc(r.template)}${r.recipient ? ` → ${esc(r.recipient)}` : ''}</span><span class="v">${r.status === 'sent' ? '✓' : r.status === 'failed' ? '✕' : '—'} ${new Date(r.created_at).toLocaleString()}</span></div>
    `).join('') || `<div class="skel">Nothing logged yet.</div>`;
    const smsConfigured = sentByChannel.sms !== undefined || d.by_channel.some(r => r.channel === 'sms' && r.status === 'sent');
    setHTML('comms-panel', `
      <div class="panel-head">
        <div class="panel-title">Omnichannel Comms</div>
        ${badge('live')}
      </div>
      <div class="stat-grid">
        <div class="stat-tile">
          <div class="stat-label">Email Sent</div>
          <div class="stat-value">${fmtNum(sentByChannel.email || 0)}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">Chat Replies</div>
          <div class="stat-value">${fmtNum(sentByChannel.chat || 0)}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">SMS</div>
          <div class="stat-value">${fmtNum(sentByChannel.sms || 0)}</div>
          <div class="stat-sub">${smsConfigured ? 'sent' : 'no Twilio account yet'}</div>
        </div>
      </div>
      <div style="margin-top:14px">${templateRows}</div>
      <div style="margin-top:14px;opacity:.8;font-size:12px">${recentRows}</div>
    `);
  } catch (e) {
    setHTML('comms-panel', `<div class="err">Comms stats unavailable.</div>`);
  }
}

async function loadLeaderboard() {
  try {
    const d = await fetchJSON('/api/stats/leaderboard/carspootz');
    const rows = (d.entries || []).slice(0, 8).map((e, i) => `
      <tr class="${i === 0 ? 'rank-1' : ''}">
        <td><span class="rank-pip ${i === 0 ? 'gold' : ''}">${esc(e.rank ?? i + 1)}</span></td>
        <td>@${esc(e.handle)}</td>
        <td>${fmtNum(e.spots ?? 0)}</td>
        <td>${fmtNum(e.xp ?? 0)}</td>
      </tr>
    `).join('') || `<tr><td colspan="4" class="skel">No entries yet.</td></tr>`;
    setHTML('leaderboard-panel', `
      <div class="panel-head">
        <div class="panel-title">carspootz Leaderboard</div>
        ${badge(d.source)}
      </div>
      <table class="board">
        <thead><tr><th>#</th><th>Handle</th><th>Spots</th><th>XP</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${d.note ? `<div class="panel-note">${esc(d.note)}</div>` : ''}
    `);
  } catch (e) {
    setHTML('leaderboard-panel', `<div class="err">Leaderboard unavailable.</div>`);
  }
}

async function loadWinner() {
  try {
    const res = await fetch(`${CONFIG.BACKEND_URL}/api/coupon/monthly-winner/carspootz`, {
      headers: { authorization: `Bearer ${sessionStorage.getItem(TOKEN_KEY) || ''}` },
    });
    if (res.status === 404) {
      setHTML('winner-panel', `<div class="panel-head"><div class="panel-title">This Month's Winner</div></div><div class="skel">No winner yet — use "Close Last Month" below to mint the first one.</div>`);
      return;
    }
    if (res.status === 401) { showAuthGate(); return; }
    if (!res.ok) throw new Error(`winner → ${res.status}`);
    const d = await res.json();
    // 2026-09-03: top 5 now get a coupon, not just #1 (see
    // mambru-backend/lib/competitions.js) — render the whole list `winners`
    // carries, falling back to the old single-winner fields if an older
    // backend build is still deployed and `winners` isn't present yet.
    const winners = d.winners && d.winners.length ? d.winners : [
      { rank: 1, winnerHandle: d.winnerHandle, metricValue: d.metricValue, code: d.code, message: d.message },
    ];
    const rows = winners.map((w) => `
      <div class="coupon">
        <div class="panel-head">
          <span class="badge live">#${esc(w.rank)} · @${esc(w.winnerHandle)}</span>
          <span class="v">${fmtNum(w.metricValue)} ${esc(d.metricLabel)}</span>
        </div>
        <div class="coupon-code">${esc(w.code)}</div>
        <div class="coupon-msg">${esc(w.message)}</div>
      </div>
    `).join('');
    setHTML('winner-panel', `
      <div class="panel-head">
        <div class="panel-title">This Month's Top 5 — ${esc(d.month)}</div>
      </div>
      ${rows}
      <div class="panel-note">leaderboard source: ${esc(d.leaderboardSource)} (${esc(d.leaderboardPeriod)})</div>
    `);
  } catch (e) {
    setHTML('winner-panel', `<div class="err">Winner data unavailable.</div>`);
  }
}

// Manually triggered — mints a real, redeemable coupon for last month's
// carspootz leaderboard winner. Idempotent: closing an already-closed month
// just returns the existing coupon instead of minting a second one.
async function closeMonth() {
  const btn = document.getElementById('close-month-btn');
  const status = document.getElementById('close-month-status');
  if (!btn || !status) return;
  btn.disabled = true;
  status.textContent = 'Closing last month…';
  try {
    const d = await fetchJSON('/api/competitions/carspootz-monthly/close', { method: 'POST' });
    if (d.noWinner) {
      status.textContent = `No scans recorded for ${d.period} — nothing to close.`;
    } else if (d.alreadyRan) {
      status.textContent = `${d.period} was already closed — ${(d.winners || []).length || 1} winner(s) minted, top @${d.winner}.`;
    } else {
      status.textContent = `Closed ${d.period} — ${(d.winners || []).length || 1} coupons minted, top @${d.winner}.`;
    }
    await loadWinner();
    await loadWinnersHistory();
  } catch (e) {
    status.textContent = 'Could not close the month — check the console.';
  } finally {
    btn.disabled = false;
  }
}

async function loadWinnersHistory() {
  try {
    const d = await fetchJSON('/api/coupon/winners');
    const rows = (d.winners || []).slice().reverse().map(w => `
      <div class="mini-row">
        <span class="k">${esc(w.month)} · #${esc(w.rank || 1)} · @${esc(w.winnerHandle)}</span>
        <span class="v">${esc(w.code)}</span>
      </div>
    `).join('') || `<div class="skel">No winners recorded yet.</div>`;
    setHTML('history-panel', `
      <div class="panel-head"><div class="panel-title">Hall of Fame</div></div>
      ${rows}
    `);
  } catch (e) {
    setHTML('history-panel', `<div class="err">History unavailable.</div>`);
  }
}

async function loadEngagement() {
  try {
    const d = await fetchJSON('/api/stats/engagement/bettermade');
    const rows = d.modules.map(m => `
      <div class="mini-row">
        <span class="k">${esc(m.module)} — ${esc(m.metric)}</span>
        <span class="v">${fmtNum(m.last30Days)}</span>
      </div>
    `).join('');
    setHTML('engagement-panel', `
      <div class="panel-head">
        <div class="panel-title">Bettermade Engagement</div>
        ${badge(d.source)}
      </div>
      ${rows}
      ${d.note ? `<div class="panel-note">${esc(d.note)}</div>` : ''}
    `);
  } catch (e) {
    setHTML('engagement-panel', `<div class="err">Engagement stats unavailable.</div>`);
  }
}

async function loadCoupons() {
  try {
    const d = await fetchJSON('/api/coupons/active');
    const rows = (d.coupons || []).map(c => {
      const amount = c.discount_type === 'percent' ? `${c.discount_value}% off` : `$${Number(c.discount_value).toFixed(2)} off`;
      const bits = [amount];
      if (c.auto_generated) bits.push('auto-generated');
      if (c.expires_at) bits.push(`expires ${new Date(c.expires_at).toLocaleDateString()}`);
      if (c.description) bits.push(c.description);
      return `
        <div class="cpn-row">
          <span class="cpn-code">${esc(c.code)}</span>
          <span class="cpn-meta">${esc(bits.join(' · '))}</span>
        </div>
      `;
    }).join('') || `<div class="skel">No active coupons yet — create one above.</div>`;
    setHTML('cpn-list', rows);
  } catch (e) {
    setHTML('cpn-list', `<div class="err">Coupon list unavailable.</div>`);
  }
}

function randomCouponCode() {
  return 'PROMO-' + Math.random().toString(36).slice(2, 7).toUpperCase();
}

async function createCoupon() {
  const status = document.getElementById('cpn-status');
  const btn = document.getElementById('cpn-create-btn');
  const codeInput = document.getElementById('cpn-code');
  const type = document.getElementById('cpn-type').value;
  const value = document.getElementById('cpn-value').value;
  const maxUses = document.getElementById('cpn-max-uses').value;
  const expires = document.getElementById('cpn-expires').value;
  const desc = document.getElementById('cpn-desc').value;

  if (!value || Number(value) <= 0) {
    status.textContent = 'Enter an amount greater than 0.';
    status.className = 'err';
    return;
  }

  const code = (codeInput.value.trim() || randomCouponCode()).toUpperCase();
  btn.disabled = true;
  status.textContent = 'Creating…';
  status.className = '';

  try {
    await fetchJSON('/api/coupons/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code,
        discount_type: type,
        discount_value: Number(value),
        description: desc || undefined,
        max_uses: maxUses ? Number(maxUses) : undefined,
        // <input type=date> gives midnight local time; store as end-of-day UTC
        // so a coupon stays valid through the whole day the merchant picked.
        expires_at: expires ? new Date(expires + 'T23:59:59').toISOString() : undefined,
      }),
    });
    status.textContent = `Created ${code}.`;
    status.className = 'ok';
    codeInput.value = '';
    document.getElementById('cpn-value').value = '';
    document.getElementById('cpn-max-uses').value = '';
    document.getElementById('cpn-expires').value = '';
    document.getElementById('cpn-desc').value = '';
    await loadCoupons();
  } catch (e) {
    status.textContent = e.message.includes('409') ? `Code ${code} already exists — try another.` : 'Could not create coupon.';
    status.className = 'err';
  } finally {
    btn.disabled = false;
  }
}

function refreshAll() {
  loadConnections();
  loadInsight();
  loadPurchases();
  loadDownloads();
  loadTestFlight();
  loadLoyalty();
  loadComms();
  loadLeaderboard();
  loadWinner();
  loadWinnersHistory();
  loadEngagement();
  loadCoupons();
  if (window.loadShopFunnel) window.loadShopFunnel();
  if (window.loadShopReviews) window.loadShopReviews();
  if (window.loadVeynorDownloads) window.loadVeynorDownloads();
  const stamp = document.getElementById('last-updated');
  if (stamp) stamp.textContent = `Last updated ${new Date().toLocaleTimeString()}`;
}

let dashboardStarted = false;
function startDashboard() {
  refreshAll();
  // Signing in again must not add the buttons' actions a second time: one click could then create two coupons.
  if (dashboardStarted) return;
  dashboardStarted = true;
  setInterval(() => { if (sessionStorage.getItem(TOKEN_KEY)) refreshAll(); }, REFRESH_MS);
  const closeBtn = document.getElementById('close-month-btn');
  if (closeBtn) closeBtn.addEventListener('click', closeMonth);
  const cpnBtn = document.getElementById('cpn-create-btn');
  if (cpnBtn) cpnBtn.addEventListener('click', createCoupon);
}

document.addEventListener('DOMContentLoaded', initAuth);
