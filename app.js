/* ============================================================
   Evenuefy — Co-Exhibitor Module (functional prototype)
   State persists in localStorage. Reset via footer link.
   ============================================================ */

'use strict';

/* ---------------- Seed data (mirrors dev.evenuefy.com) ---------------- */
/* the company logged into this portal — domestic (INR) or international (USD), see exhibitors.js */
const EXH = sbCurrentExhibitor();
const EVENT = {
  name: 'Aero India 2027',
  dates: '8th to 12th Feb 2027',
  exhibitor: EXH.company,
  exhibitorCountry: EXH.country, // from the company's registration — drives INR vs USD pricing
  exhibitorEmail: EXH.email,
  exhibitorRegNo: EXH.regNo,
  eventDays: ['08 Feb 2027', '09 Feb 2027', '10 Feb 2027', '11 Feb 2027', '12 Feb 2027'],
  coexRegFee: 40000, // Rs. incl. GST — Separate co-exhibitor registration
};

const SEED = {
  seq: { coex: 0, agg: 0, pass: 0, alloc: 0, quota: 0, cart: 0, invite: 0, sreq: 0, order: 0 },
  orders: [], // payment ledger — one record per paid cart item
  /* Space requirements. The exhibitor already filled these during
     REGISTRATION (source: 'registration') — this page lets them modify
     those and add more (source: 'exhibitor-portal'). */
  spaceRequirements: [
    { id: 'sreq_reg1', setupType: 'Raw',           sqm: 100, floors: null, openSides: 'One Side', source: 'registration', submittedAt: '20 Aug 2026' },
    { id: 'sreq_reg2', setupType: 'Outdoor Space', sqm: 200, floors: null, openSides: null,       source: 'registration', submittedAt: '20 Aug 2026' },
  ],
  srRegSeeded: true,
  // Confirmed (booked) spaces of the main exhibitor
  stalls: [
    { id: 'st1', hall: 'Hall A', stall: 'A8.5', area: 110 },
    { id: 'st2', hall: 'Hall 2', stall: 'C-25', area: 36 },
  ],
  // Pass categories. kind: badge | invitee | vehicle | ceremony (inaugural / dinner invites)
  categories: [
    { id: 'cat_exh',      kind: 'badge',   name: 'Exhibitor',                     free: 6,   paid: 0 },
    { id: 'cat_addl',     kind: 'badge',   name: 'Additional Exhibitor Badges',   free: 0,   paid: 5 },
    { id: 'cat_invitee',  kind: 'invitee', name: 'Exhibitor Invitee',             free: 30,  paid: 0 },
    // paid single-day guest passes bought per person (T&C 9(t) business pass rate)
    { id: 'cat_invitee_paid', kind: 'invitee', name: 'Paid Invitee Pass',         free: 0,   paid: 0 },
    // T&C 9(r): complimentary P-6 car pass per 50 sq.m; VIP car & bus passes are paid per vehicle, per day
    { id: 'cat_veh',      kind: 'vehicle', name: 'Car Pass · P-6 Parking',        free: 2,   paid: 0 },
    { id: 'cat_vip',      kind: 'vehicle', name: 'VIP Car Pass · Exhibition Area',free: 0,   paid: 0 },
    { id: 'cat_veh12',    kind: 'vehicle', name: 'Bus Pass · 9–18 Seater',        free: 0,   paid: 0 },
    // T&C 9(y) — counts come from sbCeremonySync (space booked + co-exhibitors + sponsorship)
    { id: 'cat_inaug',    kind: 'ceremony', name: 'Inaugural Function Invite',   free: 0,   paid: 0 },
    { id: 'cat_dinner',   kind: 'ceremony', name: 'Dinner Invite',               free: 0,   paid: 0 },
  ],
  /* Companies added by the exhibitor. `type` decides the flow:
       subsidiary | separate  → Co-Exhibitor (status: active | payment_pending)
       aggregator             → Aggregator company (status: pending_approval | active | rejected)
     Aggregators need ORGANISER (admin) approval; on approval the company
     receives its login credentials by email. Stall allotment, pass quotas,
     badges & vehicle passes then work exactly like a Separate co-exhibitor. */
  coexhibitors: [],   // {id,type,company,email,nodalFirst,nodalLast,nodalMobile,regNo,status,createdAt,approvedAt,remark}
  allocations: [],    // {id,coexId,stallId,sqm}  (coexId may point to an aggregator)
  quotas: [],         // {id,coexId,catId,quota}
  passes: [],         // {id,catId,coexId|null,data:{...},status,createdAt,amount}
  invites: [],        // {id,catId,coexId|null,firstName,lastName,email,sentAt}
  cart: [],           // {id,type:'coex_reg'|'vehicle',refId,label,sub,amount}
};

const LS_KEY = EXH.lsKey; // one portal state per exhibitor login
let S = load();

function load() {
  if (!LS_KEY) return freshSeed(); // co-exhibitor portal before login: in-memory only
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      // Migration: older saved state predates the Space Requirement page
      if (!parsed.spaceRequirements) parsed.spaceRequirements = [];
      if (!parsed.seq.sreq) parsed.seq.sreq = 0;
      if (!parsed.orders) parsed.orders = [];
      if (!parsed.seq.order) parsed.seq.order = 0;
      // Migration: Aggregator companies (own reg-no sequence)
      if (!parsed.seq.agg) parsed.seq.agg = 0;
      // Migration: inject the registration-time requirements once
      if (!parsed.srRegSeeded) {
        SEED.spaceRequirements.forEach((seedReq) => {
          if (!parsed.spaceRequirements.some((r) => r.id === seedReq.id)) {
            parsed.spaceRequirements.unshift(JSON.parse(JSON.stringify(seedReq)));
          }
        });
        parsed.srRegSeeded = true;
      }
      // Older entries without a source were added from this portal
      parsed.spaceRequirements.forEach((r) => { if (!r.source) r.source = 'exhibitor-portal'; });
      // Chalet requirements carry no sqm — only floor selection
      parsed.spaceRequirements.forEach((r) => { if (r.setupType === 'Chalet') r.sqm = null; });
      // Migration: inaugural & dinner invite categories (T&C 9(y))
      sbCeremonySync(parsed);
      // Migration: vehicle passes per T&C 9(r)
      vehMigrate(parsed);
      return exhRenameMigrate(parsed);
    }
  } catch (e) { /* storage unavailable — run in-memory */ }
  return freshSeed();
}
/* Migration: the demo exhibitor was renamed (HAL → ABC Company) and the event moved to
   8th–12th Feb 2027 — rewrite the seeded names and dates held in saved state, once */
function exhRenameMigrate(state) {
  if (state.exhRenamedAbc) return state;
  const DAY = { '11': '09', '12': '10', '13': '11' };
  const raw = JSON.stringify(state)
    .replace(/Hindustan Aeronautics Limited \(HAL\)/g, 'ABC Company')
    .replace(/ABC Company is an Indian public-sector aerospace/g, 'ABC Company is an Indian aerospace')
    .replace(/\bHAL designs,/g, 'ABC Company designs,')
    .replace(/HAL-(PAN|GST-Certificate|Brochure-2027)\.pdf/g, 'ABC-Company-$1.pdf')
    .replace(/HAL (Corporate Film 2027|Product Brochure)/g, 'ABC Company $1')
    .replace(/watch\?v=hal2027/g, 'watch?v=abc2027')
    .replace(/(www.|@)hal-india.co.in/g, '$1abc-company.in')
    .replace(/10th to 15th Feb 2027/g, '8th to 12th Feb 2027')
    .replace(/\b(1[1-3]) Feb 2027\b/g, (m, d) => DAY[d] + ' Feb 2027');
  const out = JSON.parse(raw);
  out.exhRenamedAbc = true;
  return out;
}
/* ABC Company carries its pre-allotted stalls; any other login starts without stalls */
function freshSeed() {
  const seed = JSON.parse(JSON.stringify(SEED));
  if (!EXH.seedStalls) { seed.stalls = []; sbZeroQuota(seed); }
  sbCeremonySync(seed);
  return seed;
}
/* logins without pre-allotted stalls start with no space-linked quota — it is released on allotment */
function sbZeroQuota(state) {
  (state.categories || []).forEach((c) => { if (['cat_exh', 'cat_invitee', 'cat_veh'].includes(c.id)) c.free = 0; });
}
function save() {
  if (!LS_KEY) return;
  try { localStorage.setItem(LS_KEY, JSON.stringify(S)); } catch (e) { /* in-memory only */ }
}
function resetDemo() {
  if (!confirm('Reset all demo data?')) return;
  S = freshSeed();
  save();
  location.hash = '#/co-exhibitors';
  render();
  toast('Demo data reset', 'success');
}

/* ---------------- Helpers ---------------- */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '₹' + Number(n).toLocaleString('en-IN');
const nowStr = () => new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const pad = (n, w) => String(n).padStart(w, '0');
const uid = (k) => { S.seq[k] += 1; return k + '_' + S.seq[k]; };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_RE = /^[6-9]\d{9}$/;
const VEHNO_RE = /^[A-Z]{2}[ -]?\d{1,2}[ -]?[A-Z]{1,3}[ -]?\d{3,4}$/i;

function coexById(id) { return S.coexhibitors.find((c) => c.id === id); }
function catById(id) { return S.categories.find((c) => c.id === id); }
function stallById(id) { return S.stalls.find((s) => s.id === id); }

/* ----- Quota math (single source of truth) ----- */
function catTotal(cat) { return cat.free + cat.paid; }
/* a rejected invitee no longer consumes quota (pending ones hold it until the nodal officer decides) */
const passLive = (p) => p.status !== 'rejected';
/* Quota units one pass consumes. An invitee pass is a SINGLE-DAY pass, so an
   invitee registered for 2 event dates consumes 2 units of quota; every other
   pass type consumes 1. */
function passUnits(p) {
  const c = catById(p.catId);
  return c && c.kind === 'invitee' && p.data && Array.isArray(p.data.dates) && p.data.dates.length ? p.data.dates.length : 1;
}
const sumUnits = (list) => list.reduce((a, p) => a + passUnits(p), 0);
function usedByExhibitor(catId) { return sumUnits(S.passes.filter((p) => p.catId === catId && !p.coexId && passLive(p))); }
function allocatedToCoex(catId) { return S.quotas.filter((q) => q.catId === catId).reduce((a, q) => a + q.quota, 0); }
function exhibitorBalance(catId) { const c = catById(catId); return catTotal(c) - usedByExhibitor(catId) - allocatedToCoex(catId); }
function quotaUsed(coexId, catId) { return sumUnits(S.passes.filter((p) => p.catId === catId && p.coexId === coexId && passLive(p))); }
function quotaFor(coexId, catId) { const q = S.quotas.find((x) => x.coexId === coexId && x.catId === catId); return q ? q.quota : 0; }
function stallAllocated(stallId) { return S.allocations.filter((a) => a.stallId === stallId).reduce((s, a) => s + a.sqm, 0); }
function stallAvailable(stallId, excludeAllocId) {
  const used = S.allocations
    .filter((a) => a.stallId === stallId && a.id !== excludeAllocId)
    .reduce((s, a) => s + a.sqm, 0);
  return stallById(stallId).area - used;
}
function coexSqm(coexId) { return S.allocations.filter((a) => a.coexId === coexId).reduce((s, a) => s + a.sqm, 0); }

/* ----- Company groups: Co-Exhibitor vs Aggregator ----- */
const COMPANY_TYPE_LABEL = { subsidiary: 'Subsidiary', separate: 'Separate', aggregator: 'Aggregator' };
const GROUP_LABEL = { coex: 'Co-Exhibitor', aggregator: 'Aggregator Company' };
function isAggregator(c) { return !!c && c.type === 'aggregator'; }
function groupOf(c) { return isAggregator(c) ? 'aggregator' : 'coex'; }
function coexOnly() { return S.coexhibitors.filter((c) => !isAggregator(c)); }
function aggregators() { return S.coexhibitors.filter(isAggregator); }

/* Companies that may receive stall space & pass quotas, per group:
     coex       → Separate co-exhibitors whose registration payment is complete
     aggregator → Aggregator companies approved by the organiser
   Subsidiaries are NOT entitled to passes/services (business rule). */
function activeOfGroup(group) {
  return S.coexhibitors.filter((c) => c.status === 'active' &&
    (group === 'aggregator' ? c.type === 'aggregator' : c.type === 'separate'));
}
function quotaEligibleCoex() {
  return S.coexhibitors.filter((c) => c.status === 'active' && (c.type === 'separate' || c.type === 'aggregator'));
}
function isEntitled(c) { return !!c && c.status === 'active' && (c.type === 'separate' || c.type === 'aggregator'); }

/* ---------------- Toast ---------------- */
function toast(msg, type) {
  const t = document.createElement('div');
  t.className = 'toast' + (type ? ' ' + type : '');
  t.textContent = msg;
  $('toasts').appendChild(t);
  setTimeout(() => t.remove(), 4200);
}

/* ---------------- Modal ---------------- */
function openModal(title, bodyHtml, footHtml, wide) {
  closeModal();
  const ov = document.createElement('div');
  ov.className = 'modal-overlay';
  ov.id = 'modalOverlay';
  ov.innerHTML =
    '<div class="modal' + (wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' +
    '<div class="modal-head"><h3>' + title + '</h3>' +
    '<button class="modal-close" onclick="closeModal()" aria-label="Close"><span class="material-symbols-outlined">close</span></button></div>' +
    '<div class="modal-body">' + bodyHtml + '</div>' +
    (footHtml ? '<div class="modal-foot">' + footHtml + '</div>' : '') +
    '</div>';
  ov.addEventListener('click', (e) => { if (e.target === ov) closeModal(); });
  document.body.appendChild(ov);
}
function closeModal() { const m = $('modalOverlay'); if (m) m.remove(); }

/* Field error helpers */
function setErr(id, msg) {
  const f = $(id); if (!f) return;
  const field = f.closest('.field');
  if (field) { field.classList.add('invalid'); const e = field.querySelector('.error'); if (e) e.textContent = msg; }
}
function clearErrs(scope) {
  (scope || document).querySelectorAll('.field.invalid').forEach((f) => f.classList.remove('invalid'));
}

/* ============================================================
   ROUTER
   ============================================================ */
const ROUTES = {
  'dashboard': viewExhibitorDashboard,
  'orders': viewMyOrders,
  'co-exhibitors': viewCoexList,
  'co-exhibitors/add': viewCoexAdd,
  'aggregators': viewAggList,
  'aggregators/add': viewAggAdd,
  'allocate-stall': viewAllocateStall,
  'space-requirement': viewSpaceRequirement,
  'passes/badges': viewBadges,
  // Exhibitor Invitee and Inaugural & Dinner Invites live in Badge Details (one Badges menu)
  'passes/invitee': () => badgesTabRedirect('cat_invitee'),
  'passes/vehicle': viewVehicle,
  'passes/ceremony': () => badgesTabRedirect('cat_inaug'),
};
function badgesTabRedirect(catId) {
  window.__bqCat = catId;
  const kind = (catById(catId) || {}).kind;
  window.__bqSt = S.passes.some((p) => (catById(p.catId) || {}).kind === kind && p.status === 'pending_approval') ? 'pending_approval' : '';
  location.replace('#/passes/badges'); return '';
}
/* route of the pass page for a category kind */
const passRouteOf = (kind) => (kind === 'invitee' ? 'passes/invitee' : kind === 'vehicle' ? 'passes/vehicle' : kind === 'ceremony' ? 'passes/ceremony' : 'passes/badges');

function currentRoute() {
  const h = location.hash.replace(/^#\//, '') || 'dashboard';
  return h;
}

function render() {
  const route = currentRoute();
  // keep the 9(y) invite entitlement in step with stalls, co-exhibitors and sponsorship (main exhibitor portal)
  if (window.EVENUEFY_PORTAL !== 'coex') sbCeremonySync(S);
  // a portal hosting a subset of the app (co-exhibitor portal) whitelists its routes
  if (typeof portalRouteAllowed === 'function' && !portalRouteAllowed(route)) { location.hash = '#/dashboard'; return; }
  // dynamic routes: passes/badges/coex/<catId>  ·  passes/vehicle/coex/<catId>
  let view = null, arg = null;
  const mCoex = route.match(/^passes\/(badges|invitee|vehicle|ceremony)\/coex\/(.+)$/);
  const mProf = route.match(/^profile(?:\/(.+))?$/);
  const mHall = route.match(/^space-booking\/hall\/(.+)$/);
  const mSbApp = route.match(/^space-booking\/application\/(.+)$/);
  const mB2b = route.match(/^b2b-matchmaking\/profile\/(.+)$/);
  const mAlloc = route.match(/^allocate-stall\/(coex|aggregator)$/);
  if (mCoex) { view = viewCatCoexPage; arg = mCoex[2]; }
  else if (mAlloc) { view = viewAllocateStall; arg = mAlloc[1]; }
  else if (route === 'aggregators/resubmit') {
    // Resubmit a rejected aggregator company (edit id kept in page state)
    if (window.__aggEditId && coexById(window.__aggEditId)) { view = () => viewAggAdd(false, window.__aggEditId); }
    else { location.hash = '#/aggregators'; return; }
  }
  else if (mProf) { view = viewProfile; arg = mProf[1] || 'company'; }
  else if (mHall) { view = viewHallStalls; arg = mHall[1]; }
  else if (mSbApp) { view = viewApplication; arg = mSbApp[1]; }
  else if (mB2b) { view = viewB2BProfile; arg = mB2b[1]; }
  else view = ROUTES[route] || ROUTES.dashboard || viewExhibitorDashboard;

  // sidebar active state
  document.querySelectorAll('.nav-item[data-route]').forEach((el) => {
    const r = el.getAttribute('data-route');
    el.classList.toggle('active', route === r || (mCoex && r === 'passes/' + (window.EVENUEFY_PORTAL !== 'coex' && (mCoex[1] === 'invitee' || mCoex[1] === 'ceremony') ? 'badges' : mCoex[1])) ||
      (r === 'aggregators' && route.indexOf('aggregators') === 0) ||
      (r === 'co-exhibitors' && route.indexOf('co-exhibitors') === 0) ||
      (r === 'aircraft' && route.indexOf('aircraft') === 0) ||
      (r === 'profile' && route.indexOf('profile') === 0) ||
      (r === 'exhibition-forms' && route.indexOf('exhibition-forms') === 0) ||
      (r === 'digital-showcase' && (route === 'products' || route.indexOf('booth/') === 0)) ||
      (r === 'space-booking/book' && route.indexOf('space-booking/hall') === 0) ||
      (r === 'space-booking/my' && (route === 'space-booking/success' || route.indexOf('space-booking/application') === 0)) ||
      (r === 'b2b-matchmaking' && route.indexOf('b2b-matchmaking') === 0));
  });

  if (typeof sbTick === 'function') sbTick(); // space-booking validity clock (expiry + reminders)
  try { $('view').innerHTML = view(arg); }
  catch (err) {
    // a view that throws (usually saved demo data from an older build) must not leave the previous page on screen
    console.error('Page #/' + route + ' failed to render', err);
    $('view').innerHTML = '<div class="card" style="max-width:640px;margin:40px auto;padding:30px;text-align:center">' +
      '<span class="material-symbols-outlined" style="font-size:56px;color:var(--red)">error</span>' +
      '<h1 class="page-title" style="margin-top:8px">This page could not be opened</h1>' +
      '<p class="page-sub">The demo data saved in this browser does not match the current build (' + esc(err && err.message ? err.message : String(err)) + '). Reset the demo data to continue.</p>' +
      '<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:14px"><a class="btn btn-outline" href="#/dashboard">Go to Dashboard</a>' +
      (typeof resetDemo === 'function' ? '<button class="btn btn-primary" onclick="resetDemo()">Reset demo data</button>' : '') + '</div></div>';
  }
  updateCartBadge();
  if (typeof updateNotifBadge === 'function') updateNotifBadge();
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', render);

/* ============================================================
   VIEW · Co-Exhibitors list
   ============================================================ */
function coexStatusPill(c) {
  if (isAggregator(c)) {
    if (c.status === 'active') return '<span class="pill green">Approved</span>';
    if (c.status === 'rejected') return '<span class="pill red">Rejected</span>';
    return '<span class="pill amber">Pending Approval</span>';
  }
  if (c.type === 'subsidiary') return '<span class="pill green">Active</span>';
  if (c.status === 'active') return '<span class="pill green">Active</span>';
  return '<span class="pill amber">Payment Pending</span>';
}
function coexTypePill(c) {
  if (isAggregator(c)) return '<span class="pill purple">Aggregator</span>';
  return c.type === 'subsidiary'
    ? '<span class="pill gray">Subsidiary</span>'
    : '<span class="pill blue">Separate</span>';
}
/* Short label used in tables that mix both groups (allotment, quotas) */
function companyGroupPill(c) {
  return isAggregator(c) ? '<span class="pill purple">Aggregator</span>' : '<span class="pill blue">Co-Exhibitor</span>';
}

function viewCoexList() {
  const list = coexOnly();
  // Rule: no co-exhibitors yet -> open the Add form directly
  if (list.length === 0) return viewCoexAdd(true);

  const rows = list.map((c, i) => {
    const officer = c.type === 'separate' ? esc(c.nodalFirst + ' ' + c.nodalLast) : '—';
    const payBtn = (c.type === 'separate' && c.status === 'payment_pending')
      ? '<button class="btn-link" style="color:var(--amber)" onclick="openCart()">Complete Payment</button>'
      : '';
    return '<tr>' +
      '<td class="num">' + (i + 1) + '</td>' +
      '<td><span class="td-strong">' + esc(c.company) + '</span><span class="td-sub">' + esc(c.email) + '</span></td>' +
      '<td>' + coexTypePill(c) + '</td>' +
      '<td>' + officer + '</td>' +
      '<td class="num">' + (c.regNo ? '<code>' + esc(c.regNo) + '</code>' : '—') + '</td>' +
      '<td>' + coexStatusPill(c) + '</td>' +
      '<td class="num">' + (coexSqm(c.id) ? coexSqm(c.id) + ' sqm' : '—') + '</td>' +
      '<td class="td-actions">' +
        payBtn +
        '<button class="btn-link" onclick="openCoexView(\'' + c.id + '\')">View</button>' +
        '<button class="btn-link danger" onclick="deleteCoex(\'' + c.id + '\')">Delete</button>' +
      '</td></tr>';
  }).join('');

  const pendingCount = list.filter((c) => c.status === 'payment_pending').length;
  const pendingBanner = pendingCount
    ? '<div class="note amber"><b class="title">' + pendingCount + ' registration payment pending</b>' +
      'The Separate co-exhibitor cannot receive pass quotas until the ' + money(EVENT.coexRegFee) + ' registration fee is paid. ' +
      '<button class="btn btn-primary btn-sm" style="margin-top:8px" onclick="openCart()"><span class="material-symbols-outlined" style="font-size:16px">shopping_cart</span>Complete Payment</button></div>'
    : '';

  return '' +
    '<h1 class="page-title">Co-Exhibitors</h1>' +
    '<p class="page-sub">Add co-exhibitor companies and distribute your booked space and pass quotas to them.</p>' +
    pendingBanner +
    '<div class="card">' +
      '<div class="card-head-row">' +
        '<h2 class="card-title">Co-Exhibitor List</h2>' +
        '<a class="btn btn-primary" href="#/co-exhibitors/add"><span class="material-symbols-outlined">add</span>Add New Co-Exhibitor</a>' +
      '</div>' +
      '<div class="tablewrap"><table class="grid">' +
        '<tr><th>Sr.</th><th>Company</th><th>Type</th><th>Nodal Officer</th><th>Reg. No.</th><th>Status</th><th>Space</th><th>Action</th></tr>' +
        rows +
      '</table></div>' +
    '</div>' +
    footerTools();
}

function openCoexView(id) {
  const c = coexById(id);
  const qRows = S.quotas.filter((q) => q.coexId === id).map((q) => {
    const cat = catById(q.catId);
    return '<tr><td>' + esc(cat.name) + '</td><td class="num">' + q.quota + '</td><td class="num">' + quotaUsed(id, q.catId) + '</td><td class="num">' + (q.quota - quotaUsed(id, q.catId)) + '</td></tr>';
  }).join('') || '<tr><td colspan="4" style="color:var(--muted)">No pass quota assigned yet</td></tr>';
  const aRows = S.allocations.filter((a) => a.coexId === id).map((a) => {
    const st = stallById(a.stallId);
    return '<tr><td>' + esc(st.hall) + '</td><td>' + esc(st.stall) + '</td><td class="num">' + a.sqm + ' sqm</td></tr>';
  }).join('') || '<tr><td colspan="3" style="color:var(--muted)">No space allocated yet</td></tr>';

  const agg = isAggregator(c);
  const approvalRow = agg
    ? (c.status === 'active'
        ? '<div class="full"><b>Approved by organiser:</b> ' + esc(c.approvedAt || '') + ' · login credentials emailed to ' + esc(c.email) + '</div>'
        : c.status === 'rejected'
          ? '<div class="full" style="color:var(--red)"><b>Rejected by organiser:</b> ' + esc(c.remark || '—') + '</div>'
          : '<div class="full" style="color:var(--amber)"><b>Awaiting organiser approval</b> — login credentials will be emailed once approved.</div>')
    : '';
  openModal((agg ? 'Aggregator Company · ' : 'Co-Exhibitor · ') + esc(c.company),
    '<div class="form-grid">' +
      '<div><b>Type:</b> ' + coexTypePill(c) + '</div>' +
      '<div><b>Status:</b> ' + coexStatusPill(c) + '</div>' +
      '<div><b>Email:</b> ' + esc(c.email) + '</div>' +
      '<div><b>Reg. No.:</b> ' + (c.regNo ? '<code>' + esc(c.regNo) + '</code>' : '— (subsidiary)') + '</div>' +
      (c.type === 'separate' || agg ? '<div class="full"><b>Nodal Officer:</b> ' + esc(c.nodalFirst + ' ' + c.nodalLast) + (c.nodalMobile ? ' · ' + esc(fmtMobile(c)) : '') + '</div>' : '') +
      '<div class="full"><b>Added:</b> ' + esc(c.createdAt) + '</div>' +
      approvalRow +
    '</div>' +
    '<h3 style="margin:18px 0 6px;font-size:0.9rem">Space Allocations</h3>' +
    '<div class="tablewrap"><table class="grid"><tr><th>Hall</th><th>Stall</th><th>Area</th></tr>' + aRows + '</table></div>' +
    '<h3 style="margin:18px 0 6px;font-size:0.9rem">Pass Quotas</h3>' +
    '<div class="tablewrap"><table class="grid"><tr><th>Category</th><th>Quota</th><th>Used</th><th>Balance</th></tr>' + qRows + '</table></div>',
    '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
}

function deleteCoex(id) {
  const c = coexById(id);
  const label = isAggregator(c) ? 'aggregator company' : 'co-exhibitor';
  const hasAlloc = S.allocations.some((a) => a.coexId === id);
  const hasQuota = S.quotas.some((q) => q.coexId === id);
  const hasPasses = S.passes.some((p) => p.coexId === id);
  if (hasAlloc || hasQuota || hasPasses) {
    toast('Cannot delete: remove this ' + label + '’s space allocations and pass quotas first.', 'error');
    return;
  }
  if (!confirm('Delete this ' + label + '?')) return;
  S.coexhibitors = S.coexhibitors.filter((x) => x.id !== id);
  S.cart = S.cart.filter((i) => !(i.type === 'coex_reg' && i.refId === id));
  save(); render();
  toast(label.charAt(0).toUpperCase() + label.slice(1) + ' deleted', 'success');
}

/* ============================================================
   VIEW · Add Co-Exhibitor
   ============================================================ */
function viewCoexAdd(isFirst) {
  const back = isFirst ? '' : '<a class="back-link" href="#/co-exhibitors"><span class="material-symbols-outlined" style="font-size:16px">arrow_back</span>Back to list</a>';
  const firstNote = isFirst
    ? '<div class="note"><b class="title">No co-exhibitors added yet.</b>Add your first co-exhibitor below. Once added, the listing view will appear here.</div>'
    : '';

  return '' +
    back +
    '<h1 class="page-title">Add New Co-Exhibitor</h1>' +
    '<p class="page-sub">Choose the exhibitor type. Fields and rules change based on the type.</p>' +
    firstNote +
    '<div class="card">' +
    '<form id="coexForm" onsubmit="return submitCoex(event)" novalidate>' +

      '<div class="field full" style="margin-bottom:18px">' +
        '<label>Exhibitor Type <span class="req">*</span></label>' +
        '<div class="radio-cards">' +
          '<label class="radio-card selected" id="rc_subsidiary" onclick="setCoexType(\'subsidiary\')">' +
            '<input type="radio" name="coexType" value="subsidiary" checked>' +
            '<b>Subsidiary</b><small>Division of your company. Login created, no charges.</small>' +
          '</label>' +
          '<label class="radio-card" id="rc_separate" onclick="setCoexType(\'separate\')">' +
            '<input type="radio" name="coexType" value="separate">' +
            '<b>Separate</b><small>Independent company. Login created, ' + money(EVENT.coexRegFee) + ' registration. Gets stall space &amp; pass quotas after payment.</small>' +
          '</label>' +
        '</div>' +
      '</div>' +

      /* --- Subsidiary fields --- */
      '<div id="subsidiaryFields">' +
        '<div class="form-grid">' +
          '<div class="field"><label>Subsidiary Company Name <span class="req">*</span></label>' +
            '<input type="text" id="subCompany" placeholder="e.g. ABC Company Rotary Division"><div class="error"></div></div>' +
          '<div class="field"><label>Subsidiary Company Email <span class="req">*</span></label>' +
            '<input type="email" id="subEmail" placeholder="name@company.com"><div class="error"></div></div>' +
        '</div>' +
        '<div class="note amber"><b class="title">Note — Subsidiary Co-Exhibitor</b><ul>' +
          '<li>Login is created for the subsidiary company (credentials sent by email on submission).</li>' +
          '<li>No registration charges.</li>' +
          '<li>This type is not allotted stall space.</li>' +
          '<li>Any subsidiary / division of the company will be considered part of the principal exhibitor.</li>' +
          '<li>This type is not entitled to any complimentary passes &amp; services.</li>' +
        '</ul></div>' +
      '</div>' +

      /* --- Separate fields --- */
      '<div id="separateFields" style="display:none">' +
        '<div class="form-grid">' +
          '<div class="field"><label>Nodal Officer First Name <span class="req">*</span></label>' +
            '<input type="text" id="sepFirst"><div class="error"></div></div>' +
          '<div class="field"><label>Nodal Officer Last Name <span class="req">*</span></label>' +
            '<input type="text" id="sepLast"><div class="error"></div></div>' +
          '<div class="field"><label>Nodal Officer Company Name <span class="req">*</span></label>' +
            '<input type="text" id="sepCompany"><div class="error"></div></div>' +
          '<div class="field"><label>Nodal Officer Email <span class="req">*</span></label>' +
            '<input type="email" id="sepEmail" placeholder="name@company.com">' +
            '<div class="hint">Login credentials &amp; welcome email will be sent here after payment.</div><div class="error"></div></div>' +
          mobileFieldHtml('sep', 'Nodal Officer Mobile', { required: true }) +
        '</div>' +
        '<div class="note"><b class="title">Note — Separate Co-Exhibitor</b><ul>' +
          '<li>Registration charges: <b>' + money(EVENT.coexRegFee) + ' (including GST)</b>.</li>' +
          '<li>Payment will be added to the <b>Main Exhibitor’s cart</b>.</li>' +
          '<li>A unique reference / registration number is generated on submission.</li>' +
          '<li>A separate login is created for the co-exhibitor; credentials and a welcome email are sent after payment.</li>' +
          '<li>Stall space can be allocated only after the registration payment is complete.</li>' +
        '</ul></div>' +
      '</div>' +

      '<div style="display:flex;gap:10px;justify-content:flex-end;margin-top:8px">' +
        (isFirst ? '' : '<a class="btn btn-outline" href="#/co-exhibitors">Cancel</a>') +
        '<button class="btn btn-primary" type="submit"><span class="material-symbols-outlined">check</span>Submit</button>' +
      '</div>' +
    '</form>' +
    '</div>' +
    footerTools();
}

function setCoexType(t) {
  $('rc_subsidiary').classList.toggle('selected', t === 'subsidiary');
  $('rc_separate').classList.toggle('selected', t === 'separate');
  $('subsidiaryFields').style.display = t === 'subsidiary' ? '' : 'none';
  $('separateFields').style.display = t === 'separate' ? '' : 'none';
  document.querySelector('input[name="coexType"][value="' + t + '"]').checked = true;
}

function submitCoex(e) {
  e.preventDefault();
  clearErrs();
  const type = document.querySelector('input[name="coexType"]:checked').value;
  let ok = true;

  const emailInUse = (em) =>
    S.coexhibitors.some((c) => c.email.toLowerCase() === em.toLowerCase());

  if (type === 'subsidiary') {
    const company = $('subCompany').value.trim();
    const email = $('subEmail').value.trim();
    if (!company) { setErr('subCompany', 'Company name is required'); ok = false; }
    if (!email) { setErr('subEmail', 'Email is required'); ok = false; }
    else if (!EMAIL_RE.test(email)) { setErr('subEmail', 'Enter a valid email address'); ok = false; }
    else if (emailInUse(email)) { setErr('subEmail', 'This email is already used by another co-exhibitor'); ok = false; }
    if (!ok) return false;

    S.coexhibitors.push({
      id: uid('coex'), type: 'subsidiary', company: company, email: email,
      nodalFirst: '', nodalLast: '', regNo: '', status: 'active', createdAt: nowStr(),
    });
    save();
    toast('Subsidiary "' + company + '" added. Login credentials & welcome email sent to ' + email, 'success');
    location.hash = '#/co-exhibitors'; render();
  } else {
    const first = $('sepFirst').value.trim();
    const last = $('sepLast').value.trim();
    const company = $('sepCompany').value.trim();
    const email = $('sepEmail').value.trim();
    if (!first) { setErr('sepFirst', 'First name is required'); ok = false; }
    if (!last) { setErr('sepLast', 'Last name is required'); ok = false; }
    if (!company) { setErr('sepCompany', 'Company name is required'); ok = false; }
    if (!email) { setErr('sepEmail', 'Email is required'); ok = false; }
    else if (!EMAIL_RE.test(email)) { setErr('sepEmail', 'Enter a valid email address'); ok = false; }
    else if (emailInUse(email)) { setErr('sepEmail', 'This email is already used by another co-exhibitor'); ok = false; }
    const ph = readMobile('sep', true);
    if (!ph) ok = false;
    if (!ok) return false;

    const id = uid('coex');
    const regNo = 'COEX-2027-' + pad(S.seq.coex, 4);
    S.coexhibitors.push({
      id: id, type: 'separate', company: company, email: email,
      nodalFirst: first, nodalLast: last, nodalCc: ph.cc, nodalMobile: ph.mobile, regNo: regNo,
      status: 'payment_pending', createdAt: nowStr(),
    });
    S.cart.push({
      id: uid('cart'), type: 'coex_reg', refId: id,
      label: 'Co-Exhibitor Registration — ' + company,
      sub: 'Reg. No. ' + regNo + ' · incl. GST',
      amount: EVENT.coexRegFee,
    });
    save();
    toast('Registration number ' + regNo + ' generated. ' + money(EVENT.coexRegFee) + ' added to your cart.', 'success');
    location.hash = '#/co-exhibitors'; render();
  }
  return false;
}

/* ============================================================
   VIEW · Aggregator Companies (list)
   Same module shape as Co-Exhibitors, with these differences:
     · no Subsidiary/Separate choice — the company is added directly
     · no registration fee / cart item
     · ORGANISER APPROVAL is required (admin portal › Aggregator Approvals)
     · on approval the company receives login credentials by email and
       becomes eligible for stall allotment & pass quotas
   ============================================================ */
function viewAggList() {
  const list = aggregators();
  // Rule (same as co-exhibitors): nothing added yet -> open the Add form directly
  if (list.length === 0) return viewAggAdd(true);
  aggResetStart();

  const rows = list.map((c, i) => {
    const remark = c.status === 'rejected' && c.remark
      ? '<span class="td-sub" style="color:var(--red)">' + esc(c.remark) + '</span>' : '';
    return '<tr>' +
      '<td class="num">' + (i + 1) + '</td>' +
      '<td><span class="td-strong">' + esc(c.company) + '</span><span class="td-sub">' + esc(c.email) + '</span>' +
        (c.linkedRegNo ? '<span class="td-sub">Registered company · ' + esc(c.linkedRegNo) + '</span>' : '') + '</td>' +
      '<td>' + esc(c.nodalFirst + ' ' + c.nodalLast) + (c.nodalMobile ? '<span class="td-sub">' + esc(fmtMobile(c)) + '</span>' : '') + '</td>' +
      '<td class="num"><code>' + esc(c.regNo) + '</code></td>' +
      '<td>' + coexStatusPill(c) + remark + '</td>' +
      '<td class="num">' + (coexSqm(c.id) ? coexSqm(c.id) + ' sqm' : '—') + '</td>' +
      '<td class="td-actions">' +
        '<button class="btn-link" onclick="openCoexView(\'' + c.id + '\')">View</button>' +
        (c.status === 'rejected' ? '<button class="btn-link" onclick="resubmitAgg(\'' + c.id + '\')">Resubmit</button>' : '') +
        '<button class="btn-link danger" onclick="deleteCoex(\'' + c.id + '\')">Delete</button>' +
      '</td></tr>';
  }).join('');

  const pendingCount = list.filter((c) => c.status === 'pending_approval').length;
  const rejectedCount = list.filter((c) => c.status === 'rejected').length;
  const pendingBanner = pendingCount
    ? '<div class="note amber"><b class="title">' + pendingCount + ' aggregator compan' + (pendingCount === 1 ? 'y' : 'ies') + ' awaiting organiser approval</b>' +
      'Stall space and pass quotas can be allotted only after the organiser approves the company. ' +
      'On approval, the company receives its login credentials by email.</div>'
    : '';
  const rejectedBanner = rejectedCount
    ? '<div class="note" style="border-color:var(--red-soft)"><b class="title" style="color:var(--red)">' + rejectedCount + ' compan' + (rejectedCount === 1 ? 'y' : 'ies') + ' rejected by the organiser</b>' +
      'See the remark in the list. You can correct the details and <b>Resubmit</b>, or delete the entry.</div>'
    : '';

  return '' +
    '<h1 class="page-title">Aggregator Companies</h1>' +
    '<p class="page-sub">Add aggregator companies participating under your space. After organiser approval you can allot stall space and pass quotas to them, exactly like a co-exhibitor.</p>' +
    pendingBanner + rejectedBanner +
    '<div class="card">' +
      '<div class="card-head-row">' +
        '<h2 class="card-title">Aggregator Company List</h2>' +
        '<a class="btn btn-primary" href="#/aggregators/add" onclick="aggResetStart()"><span class="material-symbols-outlined">add</span>Add Aggregator Company</a>' +
      '</div>' +
      '<div class="tablewrap"><table class="grid">' +
        '<tr><th>Sr.</th><th>Company</th><th>Nodal Officer</th><th>Reg. No.</th><th>Approval Status</th><th>Space</th><th>Action</th></tr>' +
        rows +
      '</table></div>' +
    '</div>' +
    footerTools();
}

/* ============================================================
   VIEW · Add Aggregator Company
   ============================================================ */
function viewAggAdd(isFirst, editId) {
  const editing = editId ? coexById(editId) : null;
  const back = isFirst ? '' : '<a class="back-link" href="#/aggregators"><span class="material-symbols-outlined" style="font-size:16px">arrow_back</span>Back to list</a>';
  const firstNote = isFirst
    ? '<div class="note"><b class="title">No aggregator companies added yet.</b>Add your first aggregator company below. Once added, the listing view will appear here.</div>'
    : '';
  // new entry: ask "Do you have a registration number?" once, then prefill from the registered company
  if (!editing && !window.__aggAsk) setTimeout(openAggStart, 0);
  const pre = !editing ? window.__aggPrefill : null;
  const src = editing || (pre ? { company: pre.company, email: pre.email, nodalFirst: pre.first, nodalLast: pre.last, nodalDesig: pre.desig, nodalCc: pre.cc, nodalMobile: pre.mobile } : null);
  const v = (k) => esc(src ? src[k] || '' : '');
  const lock = pre ? ' readonly style="background:#F4F6FA"' : '';
  const preNote = pre
    ? '<div class="note green"><b class="title">Details fetched from registration ' + esc(pre.regNo) + '</b>' +
      'Company name and email come from the company’s Aero India 2027 registration. ' + (pre.first ? 'Check the nodal officer details and submit.' : 'Add the nodal officer details and submit.') +
      ' <button type="button" class="btn-link" onclick="openAggStart()">Use a different registration number</button></div>'
    : '';

  return '' +
    back +
    '<h1 class="page-title">' + (editing ? 'Resubmit Aggregator Company' : 'Add Aggregator Company') + '</h1>' +
    '<p class="page-sub">Enter the aggregator company and its nodal officer details. The request goes to the organiser for approval.</p>' +
    firstNote + preNote +
    (editing ? '<div class="note" style="border-color:var(--red-soft)"><b class="title" style="color:var(--red)">Organiser remark</b>' + esc(editing.remark || '—') + '</div>' : '') +
    '<div class="card">' +
    '<form id="aggForm" onsubmit="return submitAgg(event, \'' + (editId || '') + '\')" novalidate>' +
      '<div class="form-grid">' +
        '<div class="field"><label>Aggregator Company Name <span class="req">*</span></label>' +
          '<input type="text" id="aggCompany" value="' + v('company') + '"' + lock + ' placeholder="e.g. SkyBridge Aerospace Consortium"><div class="error"></div></div>' +
        '<div class="field"><label>Company Email <span class="req">*</span></label>' +
          '<input type="email" id="aggEmail" value="' + v('email') + '"' + lock + ' placeholder="name@company.com">' +
          '<div class="hint">Login credentials will be emailed here after organiser approval.</div><div class="error"></div></div>' +
        '<div class="field"><label>Nodal Officer First Name <span class="req">*</span></label>' +
          '<input type="text" id="aggFirst" value="' + v('nodalFirst') + '"><div class="error"></div></div>' +
        '<div class="field"><label>Nodal Officer Last Name <span class="req">*</span></label>' +
          '<input type="text" id="aggLast" value="' + v('nodalLast') + '"><div class="error"></div></div>' +
        mobileFieldHtml('agg', 'Nodal Officer Mobile', { required: true, cc: src && src.nodalCc, value: src ? src.nodalMobile : '' }) +
        '<div class="field"><label>Nodal Officer Designation</label>' +
          '<input type="text" id="aggDesig" value="' + v('nodalDesig') + '" placeholder="e.g. Business Head"></div>' +
      '</div>' +
      '<div class="note"><b class="title">Note — Aggregator Company</b><ul>' +
        '<li>No registration charges — nothing is added to your cart.</li>' +
        '<li>A unique reference / registration number is generated on submission.</li>' +
        '<li>The request is sent to the <b>organiser for approval</b>. Status shows as <i>Pending Approval</i> until then.</li>' +
        '<li>On approval, a separate login is created and the <b>login credentials are emailed</b> to the company email above.</li>' +
        '<li>Stall space &amp; pass quotas (badges, invitee, vehicle) can be allotted only after approval — same flow as a Separate co-exhibitor.</li>' +
      '</ul></div>' +
      '<div style="display:flex;gap:10px;justify-content:flex-end;margin-top:8px">' +
        (isFirst ? '' : '<a class="btn btn-outline" href="#/aggregators" onclick="aggResetStart()">Cancel</a>') +
        '<button class="btn btn-primary" type="submit"><span class="material-symbols-outlined">' + (editing ? 'replay' : 'check') + '</span>' + (editing ? 'Resubmit for Approval' : 'Submit for Approval') + '</button>' +
      '</div>' +
    '</form>' +
    '</div>' +
    footerTools();
}

/* ---------------- Add aggregator: "Do you have a registration number?" ----------------
   Yes → enter the company's Aero India registration number, details are fetched and prefilled.
   No  → the regular blank form. */
function aggResetStart() { window.__aggAsk = null; window.__aggPrefill = null; }
/* '+91 98450 11223' → { cc: '91', mobile: '9845011223' } using the known country codes */
function aggSplitPhone(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  if (!d) return { cc: DEFAULT_CC, mobile: '' };
  const codes = COUNTRY_CODES.map((c) => String(c[0])).sort((a, b) => b.length - a.length);
  const cc = String(phone).trim().charAt(0) === '+' ? codes.find((c) => d.indexOf(c) === 0 && d.length - c.length >= 6) : null;
  return cc ? { cc: cc, mobile: d.slice(cc.length) } : { cc: DEFAULT_CC, mobile: d.slice(-10) };
}
/* registered companies: the exhibitor logins (with their profile's primary contact) and the registration report */
function aggRegistryLookup(regNo) {
  const key = String(regNo || '').trim().toUpperCase();
  if (!key) return null;
  const login = SB_EXHIBITORS.find((p) => String(p.regNo || '').toUpperCase() === key);
  if (login) {
    const st = sbReadState(login.lsKey);
    const pc = (st && st.profile && st.profile.contacts && st.profile.contacts.primary) || {};
    const ph = aggSplitPhone(pc.phone);
    return { regNo: login.regNo, company: login.company, email: login.email || pc.email || '', first: pc.first || '', last: pc.last || '', desig: pc.designation || '', cc: ph.cc, mobile: ph.mobile };
  }
  const r = ((window.ADMIN_DATA && window.ADMIN_DATA.exhibitors) || []).find((x) => x.regNo && x.regNo.toUpperCase() === key);
  if (r) { const ph = aggSplitPhone(r.phone); return { regNo: r.regNo, company: r.company, email: r.email || '', first: '', last: '', desig: '', cc: ph.cc, mobile: ph.mobile }; }
  return null;
}
function openAggStart() {
  window.__aggAsk = 'asking';
  openModal('Add Aggregator Company',
    '<p style="margin-top:0;font-size:0.95rem;font-weight:700">Do you have a registration number?</p>' +
    '<p style="margin-top:-4px;color:var(--muted);font-size:0.84rem">If the aggregator company is already registered for Aero India 2027, enter its registration number and its details are filled in automatically.</p>' +
    '<div class="radio-cards" style="margin-bottom:12px">' +
      '<label class="radio-card" id="aggHasYes" onclick="aggStartPick(true)"><input type="radio" name="aggHas" value="yes"><b>Yes</b><small>I have the registration number</small></label>' +
      '<label class="radio-card" id="aggHasNo" onclick="aggStartPick(false)"><input type="radio" name="aggHas" value="no"><b>No</b><small>Enter the details manually</small></label>' +
    '</div>' +
    '<form id="aggRegForm" onsubmit="return aggStartSubmit(event)" novalidate style="display:none">' +
      '<div class="field"><label>Registration Number <span class="req">*</span></label>' +
        '<input type="text" id="aggRegNo" placeholder="e.g. ERD00203" autocomplete="off" style="text-transform:uppercase"><div class="error"></div></div>' +
    '</form>',
    '<button class="btn btn-outline" onclick="aggStartCancel()">Cancel</button>' +
    '<button class="btn btn-primary" id="aggStartBtn" onclick="aggStartSubmit()" disabled><span class="material-symbols-outlined">arrow_forward</span>Continue</button>');
}
function aggStartPick(yes) {
  setTimeout(() => {
    $('aggHasYes').classList.toggle('selected', yes);
    $('aggHasNo').classList.toggle('selected', !yes);
    $('aggRegForm').style.display = yes ? '' : 'none';
    $('aggStartBtn').disabled = false;
    $('aggStartBtn').innerHTML = '<span class="material-symbols-outlined">' + (yes ? 'search' : 'arrow_forward') + '</span>' + (yes ? 'Submit' : 'Continue');
    if (yes) $('aggRegNo').focus();
  }, 0);
}
function aggStartCancel() {
  closeModal();
  // nothing chosen: a list with entries goes back to it, the first-time form stays as a blank form
  if (S.coexhibitors.some((c) => c.type === 'aggregator')) { aggResetStart(); location.hash = '#/aggregators'; }
  else { window.__aggAsk = 'done'; window.__aggPrefill = null; }
}
function aggStartSubmit(e) {
  if (e) e.preventDefault();
  const yes = $('aggHasYes').classList.contains('selected');
  if (!yes) { window.__aggAsk = 'done'; window.__aggPrefill = null; closeModal(); aggOpenForm(); return false; }
  clearErrs($('aggRegForm'));
  const regNo = $('aggRegNo').value.trim().toUpperCase();
  if (!regNo) { setErr('aggRegNo', 'Enter the registration number'); return false; }
  if (regNo === String(EVENT.exhibitorRegNo || '').toUpperCase()) { setErr('aggRegNo', 'This is your own registration number'); return false; }
  const found = aggRegistryLookup(regNo);
  if (!found) { setErr('aggRegNo', 'No registered company found with this registration number. Check it, or choose No to enter the details manually.'); return false; }
  const dup = S.coexhibitors.find((c) => (c.linkedRegNo && c.linkedRegNo.toUpperCase() === regNo) ||
    (c.email && found.email && c.email.toLowerCase() === found.email.toLowerCase()));
  if (dup) { setErr('aggRegNo', found.company + ' is already added (' + (dup.type === 'aggregator' ? 'aggregator' : 'co-exhibitor') + ').'); return false; }
  window.__aggAsk = 'done'; window.__aggPrefill = found;
  closeModal(); aggOpenForm();
  toast('Details of ' + found.company + ' fetched — review and submit for approval.', 'success');
  return false;
}
/* show the add form (the list route shows it inline while no aggregator exists) */
function aggOpenForm() {
  const target = S.coexhibitors.some((c) => c.type === 'aggregator') ? '#/aggregators/add' : '#/aggregators';
  if (location.hash === target) render(); else location.hash = target;
}

function submitAgg(e, editId) {
  e.preventDefault();
  clearErrs();
  const company = $('aggCompany').value.trim();
  const email = $('aggEmail').value.trim();
  const first = $('aggFirst').value.trim();
  const last = $('aggLast').value.trim();
  const desig = $('aggDesig').value.trim();
  let ok = true;

  // Email must be unique across co-exhibitors AND aggregator companies
  const emailInUse = (em) =>
    S.coexhibitors.some((c) => c.id !== editId && c.email.toLowerCase() === em.toLowerCase());

  if (!company) { setErr('aggCompany', 'Company name is required'); ok = false; }
  if (!email) { setErr('aggEmail', 'Email is required'); ok = false; }
  else if (!EMAIL_RE.test(email)) { setErr('aggEmail', 'Enter a valid email address'); ok = false; }
  else if (emailInUse(email)) { setErr('aggEmail', 'This email is already used by another company'); ok = false; }
  if (!first) { setErr('aggFirst', 'First name is required'); ok = false; }
  if (!last) { setErr('aggLast', 'Last name is required'); ok = false; }
  const ph = readMobile('agg', true);
  if (!ph) ok = false;
  if (!ok) return false;
  const pre = editId ? null : window.__aggPrefill;

  if (editId) {
    // Resubmit a rejected company with corrected details
    const c = coexById(editId);
    Object.assign(c, {
      company: company, email: email, nodalFirst: first, nodalLast: last,
      nodalCc: ph.cc, nodalMobile: ph.mobile, nodalDesig: desig,
      status: 'pending_approval', remark: '', submittedAt: nowStr(), approvedAt: '',
    });
    save();
    toast('"' + company + '" resubmitted to the organiser for approval.', 'success');
  } else {
    const id = uid('coex');
    const regNo = 'AGG-2027-' + pad(S.seq.agg + 1, 4);
    S.seq.agg += 1;
    S.coexhibitors.push({
      id: id, type: 'aggregator', company: company, email: email,
      nodalFirst: first, nodalLast: last, nodalCc: ph.cc, nodalMobile: ph.mobile, nodalDesig: desig,
      regNo: regNo, status: 'pending_approval', remark: '',
      createdAt: nowStr(), submittedAt: nowStr(), approvedAt: '',
      linkedRegNo: pre ? pre.regNo : '', // registered Aero India company the details were fetched from
    });
    aggResetStart();
    save();
    toast('Reference ' + regNo + ' generated. "' + company + '" sent to the organiser for approval.', 'success');
  }
  location.hash = '#/aggregators'; render();
  return false;
}

function resubmitAgg(id) {
  const c = coexById(id);
  if (!c || !isAggregator(c)) return;
  window.__aggEditId = id;
  location.hash = '#/aggregators/resubmit';
  render();
}

/* ============================================================
   VIEW · Allocate Stall
   ============================================================ */
/* Stall space can be allotted ONLY to:
     · Separate co-exhibitors whose registration payment is complete
     · Aggregator companies approved by the organiser          (business rule) */
function stallEligibleCoex() {
  return S.coexhibitors.filter(isEntitled);
}

/* Which company group the allotment form is targeting. Set from the
   sidebar route (#/allocate-stall/aggregator) or the form's radio cards. */
window.__allocGroup = window.__allocGroup || 'coex';

function viewAllocateStall(group) {
  if (group === 'coex' || group === 'aggregator') window.__allocGroup = group;
  if (stallEligibleCoex().length === 0) {
    return '<h1 class="page-title">Allocate Stall</h1>' +
      '<p class="page-sub">Stall space can be allocated only to <b>Separate</b> co-exhibitors whose registration payment is complete, or to <b>Aggregator</b> companies approved by the organiser.</p>' +
      '<div class="card"><div class="empty"><span class="material-symbols-outlined">group_add</span>' +
      '<h3>No eligible company yet</h3><p>Add a Separate co-exhibitor (and complete its registration payment) or an Aggregator company (and wait for organiser approval), then allocate stall space.</p>' +
      '<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">' +
      '<a class="btn btn-primary" href="#/co-exhibitors/add"><span class="material-symbols-outlined">add</span>Add Co-Exhibitor</a>' +
      '<a class="btn btn-outline" href="#/aggregators/add"><span class="material-symbols-outlined">hub</span>Add Aggregator Company</a>' +
      '</div></div></div>' + footerTools();
  }

  const stallChips = S.stalls.map((st) => {
    const avail = stallAvailable(st.id);
    const pct = Math.round(((st.area - avail) / st.area) * 100);
    return '<div class="tile"><div class="t-label">' + esc(st.hall) + ' · ' + esc(st.stall) + '</div>' +
      '<div class="t-value">' + avail + '<span style="font-size:0.85rem;color:var(--muted);font-weight:600"> / ' + st.area + ' sqm free</span></div>' +
      '<div class="usage"><div class="bar"><i style="width:' + pct + '%"></i></div><span>' + pct + '% allocated</span></div></div>';
  }).join('');

  const hasAllocs = S.allocations.length > 0;
  const rows = S.allocations.map((a, i) => {
    const c = coexById(a.coexId); const st = stallById(a.stallId);
    return '<tr>' +
      '<td class="num">' + (i + 1) + '</td>' +
      '<td><span class="td-strong">' + esc(c.company) + '</span><span class="td-sub">' + esc(c.email) + '</span></td>' +
      '<td>' + companyGroupPill(c) + '</td>' +
      '<td>' + esc(st.hall) + '</td><td>' + esc(st.stall) + '</td>' +
      '<td class="num">' + a.sqm + ' sqm</td>' +
      '<td class="td-actions">' +
        '<button class="btn-link" onclick="openAllocForm(\'' + a.id + '\')">Edit</button>' +
        '<button class="btn-link danger" onclick="removeAlloc(\'' + a.id + '\')">Remove</button>' +
      '</td></tr>';
  }).join('');

  // Inline (empty-state) form: populate the stall dropdown after render
  if (!hasAllocs) setTimeout(function () { if ($('alStall') && !$('alStall').options.length) fillStallOptions(); }, 0);

  const listCard = hasAllocs
    ? '<div class="card"><div class="card-head-row"><h2 class="card-title">Allocated Stall List</h2>' +
      '<button class="btn btn-primary" onclick="openAllocForm()"><span class="material-symbols-outlined">add</span>Allocate Area</button></div>' +
      '<div class="tablewrap"><table class="grid">' +
      '<tr><th>Sr.</th><th>Company</th><th>Type</th><th>Hall</th><th>Stall</th><th>Allocated Space</th><th>Action</th></tr>' + rows +
      '</table></div></div>'
    : '<div class="card"><h2 class="card-title">Allocate Space</h2>' +
      '<p class="page-sub" style="margin-bottom:14px">No stall allocation yet — choose the company type and fill the form below to allocate area.</p>' +
      allocFormHtml(null) + '</div>';

  return '<h1 class="page-title">Allocate Stall</h1>' +
    '<p class="page-sub">Distribute your booked stall space among <b>Separate</b> co-exhibitors (registration payment complete) and <b>approved Aggregator</b> companies. You cannot allocate more than the space you have booked.</p>' +
    '<div class="tiles">' + stallChips + '</div>' +
    listCard + footerTools();
}

/* Options for the company dropdown, per group (Co-Exhibitor | Aggregator). */
function allocCompanyOptions(group, selectedId) {
  const list = activeOfGroup(group);
  if (!list.length) {
    return '<option value="">No ' + (group === 'aggregator' ? 'approved aggregator company' : 'paid Separate co-exhibitor') + ' available</option>';
  }
  return list.map((c) =>
    '<option value="' + c.id + '"' + (selectedId === c.id ? ' selected' : '') + '>' +
    esc(c.company) + (group === 'aggregator' ? ' (Aggregator · Approved)' : ' (Separate · Paid)') + '</option>').join('');
}

/* Radio-card click: switch the group and refill the company dropdown
   without re-rendering (keeps the modal open). */
function setAllocGroup(group) {
  window.__allocGroup = group;
  const rcC = $('rc_al_coex'), rcA = $('rc_al_agg');
  if (rcC) rcC.classList.toggle('selected', group === 'coex');
  if (rcA) rcA.classList.toggle('selected', group === 'aggregator');
  const radio = document.querySelector('input[name="allocGroup"][value="' + group + '"]');
  if (radio) radio.checked = true;
  const sel = $('alCoex');
  if (sel) sel.innerHTML = allocCompanyOptions(group);
  const lbl = $('alCoexLabel');
  if (lbl) lbl.textContent = GROUP_LABEL[group];
}

function allocFormHtml(alloc) {
  const editing = !!alloc;
  // When editing, the group follows the allocation's company; otherwise the page state.
  const group = editing ? groupOf(coexById(alloc.coexId)) : window.__allocGroup;
  const coexOpts = allocCompanyOptions(group, editing ? alloc.coexId : null);
  const halls = [...new Set(S.stalls.map((s) => s.hall))];
  const selHall = editing ? stallById(alloc.stallId).hall : halls[0];
  const hallOpts = halls.map((h) => '<option' + (h === selHall ? ' selected' : '') + '>' + esc(h) + '</option>').join('');
  const nCoex = activeOfGroup('coex').length, nAgg = activeOfGroup('aggregator').length;

  return '<form id="allocForm" onsubmit="return submitAlloc(event, \'' + (editing ? alloc.id : '') + '\')" novalidate>' +
    '<div class="field full" style="margin-bottom:14px">' +
      '<label>Allot To <span class="req">*</span></label>' +
      '<div class="radio-cards">' +
        '<label class="radio-card' + (group === 'coex' ? ' selected' : '') + '" id="rc_al_coex" onclick="setAllocGroup(\'coex\')">' +
          '<input type="radio" name="allocGroup" value="coex"' + (group === 'coex' ? ' checked' : '') + '>' +
          '<b>Co-Exhibitor</b><small>Separate co-exhibitors with completed registration payment · ' + nCoex + ' eligible</small>' +
        '</label>' +
        '<label class="radio-card' + (group === 'aggregator' ? ' selected' : '') + '" id="rc_al_agg" onclick="setAllocGroup(\'aggregator\')">' +
          '<input type="radio" name="allocGroup" value="aggregator"' + (group === 'aggregator' ? ' checked' : '') + '>' +
          '<b>Aggregator Company</b><small>Aggregator companies approved by the organiser · ' + nAgg + ' eligible</small>' +
        '</label>' +
      '</div>' +
    '</div>' +
    '<div class="form-grid">' +
      '<div class="field"><label><span id="alCoexLabel">' + GROUP_LABEL[group] + '</span> <span class="req">*</span></label>' +
        '<select id="alCoex">' + coexOpts + '</select><div class="error"></div></div>' +
      '<div class="field"><label>Hall <span class="req">*</span></label>' +
        '<select id="alHall" onchange="fillStallOptions()">' + hallOpts + '</select><div class="error"></div></div>' +
      '<div class="field"><label>Stall <span class="req">*</span></label>' +
        '<select id="alStall" onchange="updateAllocHint(\'' + (editing ? alloc.id : '') + '\')"></select><div class="error"></div></div>' +
      '<div class="field"><label>Allocate Space (Sqm) <span class="req">*</span></label>' +
        '<input type="number" id="alSqm" min="1" step="1" value="' + (editing ? alloc.sqm : '') + '" oninput="updateAllocHint(\'' + (editing ? alloc.id : '') + '\')">' +
        '<div class="hint" id="alHint"></div><div class="error"></div></div>' +
    '</div>' +
    '<div style="display:flex;gap:10px;justify-content:flex-end;margin-top:16px">' +
      (editing ? '<button class="btn btn-outline" type="button" onclick="closeModal()">Cancel</button>' : '') +
      '<button class="btn btn-primary" type="submit"><span class="material-symbols-outlined">check</span>' + (editing ? 'Update Allocation' : 'Allocate Space') + '</button>' +
    '</div></form>';
}

function fillStallOptions(selectedStallId) {
  const hall = $('alHall').value;
  const opts = S.stalls.filter((s) => s.hall === hall).map((s) =>
    '<option value="' + s.id + '"' + (s.id === selectedStallId ? ' selected' : '') + '>' +
    esc(s.stall) + ' — ' + s.area + ' sqm booked</option>').join('');
  $('alStall').innerHTML = opts;
  updateAllocHint(window.__editingAllocId || '');
}

function updateAllocHint(excludeId) {
  const stallId = $('alStall').value;
  if (!stallId) { $('alHint').textContent = ''; return; }
  const avail = stallAvailable(stallId, excludeId || undefined);
  const val = parseInt($('alSqm').value, 10);
  let txt = 'Available on this stall: ' + avail + ' sqm';
  if (!isNaN(val) && val > avail) txt += ' — exceeds available space!';
  $('alHint').textContent = txt;
  $('alHint').style.color = (!isNaN(val) && val > avail) ? 'var(--red)' : '';
}

function openAllocForm(allocId) {
  const alloc = allocId ? S.allocations.find((a) => a.id === allocId) : null;
  window.__editingAllocId = allocId || '';
  if (alloc) {
    openModal('Edit Allocation', allocFormHtml(alloc));
    fillStallOptions(alloc.stallId);
  } else {
    // inline form exists when list empty; when list present use modal
    openModal('Allocate Space', allocFormHtml(null));
    fillStallOptions();
  }
}

function submitAlloc(e, editId) {
  e.preventDefault();
  clearErrs();
  const coexId = $('alCoex').value;
  const stallId = $('alStall').value;
  const sqm = parseInt($('alSqm').value, 10);
  let ok = true;
  const groupEl = document.querySelector('input[name="allocGroup"]:checked');
  const group = groupEl ? groupEl.value : 'coex';
  if (!coexId) { setErr('alCoex', 'Select ' + (group === 'aggregator' ? 'an aggregator company' : 'a co-exhibitor')); ok = false; }
  else {
    const c = coexById(coexId);
    if (!isEntitled(c)) {
      setErr('alCoex', isAggregator(c)
        ? 'Stall space can be allocated only to Aggregator companies approved by the organiser'
        : 'Stall space can be allocated only to Separate co-exhibitors with completed registration payment');
      ok = false;
    } else if (groupOf(c) !== group) {
      setErr('alCoex', 'Selected company does not match the chosen type');
      ok = false;
    }
  }
  if (!stallId) { setErr('alStall', 'Select a stall'); ok = false; }
  if (isNaN(sqm) || sqm <= 0) { setErr('alSqm', 'Enter a valid area in sqm'); ok = false; }
  else {
    const avail = stallAvailable(stallId, editId || undefined);
    if (sqm > avail) { setErr('alSqm', 'Cannot allocate more than available space (' + avail + ' sqm) on this stall'); ok = false; }
  }
  if (!ok) return false;

  if (editId) {
    const a = S.allocations.find((x) => x.id === editId);
    a.coexId = coexId; a.stallId = stallId; a.sqm = sqm;
    toast('Allocation updated', 'success');
  } else {
    S.allocations.push({ id: uid('alloc'), coexId: coexId, stallId: stallId, sqm: sqm });
    toast(sqm + ' sqm allocated to ' + coexById(coexId).company, 'success');
  }
  save(); closeModal(); render();
  return false;
}

function removeAlloc(id) {
  if (!confirm('Remove this allocation? The area returns to your available pool.')) return;
  S.allocations = S.allocations.filter((a) => a.id !== id);
  save(); render();
  toast('Allocation removed', 'success');
}

/* ============================================================
   VIEW · Space Requirement (single page — five static fields)
   One fixed row per setup type, all saved together with a single
   Save button. Registration-time entries come pre-filled.
   A row with an empty value means "not required" (entry removed).
   Chalet: floors only (no sqm) · Shell/Raw: sqm + open sides.
   ============================================================ */
const SR_SETUP_TYPES = ['Shell', 'Raw', 'Static Display', 'Outdoor Space', 'Chalet'];
const SR_SIDES_TYPES = ['Shell', 'Raw'];
const SR_FLOOR_OPTS = ['1 Floor', '2 Floor'];
const SR_SIDE_OPTS = ['One Side', 'Two Side', 'Three Side', 'Four Side'];
const srKey = (t) => t.replace(/\W/g, '');
function srByType(type) { return S.spaceRequirements.find((r) => r.setupType === type); }

function srRow(type) {
  const k = srKey(type);
  const r = srByType(type);
  const isChalet = type === 'Chalet';
  const hasSides = SR_SIDES_TYPES.includes(type);

  const floorOpts = '<option value="">Select Floors</option>' +
    SR_FLOOR_OPTS.map((f) => '<option' + (r && r.floors === f ? ' selected' : '') + '>' + f + '</option>').join('');
  const sideOpts = SR_SIDE_OPTS.map((s) => '<option' + (r && r.openSides === s ? ' selected' : '') + '>' + s + '</option>').join('');

  const statusSub = r
    ? '<span class="td-sub">Submitted: ' + esc(r.submittedAt) + (r.modifiedAt ? ' · Modified: ' + esc(r.modifiedAt) : '') + '</span>'
    : '<span class="td-sub">Leave empty if not required</span>';

  return '<div class="sr-row">' +
    '<div class="sr-type"><b>' + esc(type) + '</b>' + statusSub + '</div>' +
    '<div class="sr-inputs">' +
      (!isChalet
        ? '<div class="field"><label>Required Space (Sqm)</label>' +
          '<input type="number" id="srSqm_' + k + '" min="1" step="1" value="' + (r && r.sqm != null ? r.sqm : '') + '" placeholder="e.g. 100"><div class="error"></div></div>'
        : '<div class="field"><label>Number of Floors</label><select id="srFloors_' + k + '">' + floorOpts + '</select><div class="error"></div></div>') +
      (hasSides
        ? '<div class="field"><label>Open Sides</label><select id="srSides_' + k + '">' + sideOpts + '</select><div class="error"></div></div>'
        : '') +
    '</div>' +
  '</div>';
}

function viewSpaceRequirement() {
  const srAll = S.spaceRequirements;
  const srTotalSqm = srAll.reduce((a, r) => a + (r.sqm || 0), 0);
  const tiles =
    '<div class="tiles">' +
      '<div class="tile blue"><div class="t-label">Total Requirements</div><div class="t-value">' + srAll.length + '</div></div>' +
      '<div class="tile"><div class="t-label">Total Space Requested</div><div class="t-value">' + srTotalSqm.toLocaleString('en-IN') + '<span style="font-size:0.85rem;color:var(--muted);font-weight:600"> sqm</span></div></div>' +
    '</div>';

  return '<h1 class="page-title">Space Requirement</h1>' +
    '<p class="page-sub">The details you provided <b>during registration</b> are pre-filled below. Fill or update any setup type and press Save — leave a field empty if that type is not required.</p>' +
    tiles +
    '<div class="card">' +
      '<h2 class="card-title" style="margin-bottom:6px">Space Requirements — All Setup Types</h2>' +
      SR_SETUP_TYPES.map(srRow).join('') +
      '<div style="display:flex;justify-content:flex-end;margin-top:18px;padding-top:16px;border-top:1px solid var(--line)">' +
        '<button class="btn btn-primary" onclick="saveAllSpaceReqs()"><span class="material-symbols-outlined">save</span>Save Requirements</button>' +
      '</div>' +
    '</div>' +
    footerTools();
}

/* Single save: upserts every type in one go.
   Value present -> add or update. Value cleared -> entry removed. */
function saveAllSpaceReqs() {
  clearErrs();
  let ok = true;
  const staged = [];

  SR_SETUP_TYPES.forEach((type) => {
    const k = srKey(type);
    const isChalet = type === 'Chalet';
    if (isChalet) {
      const floors = $('srFloors_' + k).value;
      staged.push({ type: type, wanted: !!floors, sqm: null, floors: floors || null, openSides: null });
    } else {
      const raw = $('srSqm_' + k).value.trim();
      if (raw === '') { staged.push({ type: type, wanted: false }); return; }
      const sqm = parseInt(raw, 10);
      if (isNaN(sqm) || sqm <= 0) { setErr('srSqm_' + k, 'Enter a valid area in sqm'); ok = false; return; }
      const openSides = SR_SIDES_TYPES.includes(type) ? $('srSides_' + k).value : null;
      staged.push({ type: type, wanted: true, sqm: sqm, floors: null, openSides: openSides });
    }
  });
  if (!ok) return;

  let added = 0, updated = 0, removed = 0;
  staged.forEach((sRow) => {
    const existing = srByType(sRow.type);
    if (sRow.wanted) {
      if (existing) {
        const changed = existing.sqm !== sRow.sqm || existing.floors !== sRow.floors || existing.openSides !== sRow.openSides;
        if (changed) {
          existing.sqm = sRow.sqm; existing.floors = sRow.floors; existing.openSides = sRow.openSides;
          existing.modifiedAt = nowStr();
          updated++;
        }
      } else {
        S.spaceRequirements.push({
          id: uid('sreq'), setupType: sRow.type, sqm: sRow.sqm, floors: sRow.floors, openSides: sRow.openSides,
          source: 'exhibitor-portal', submittedAt: nowStr(),
        });
        added++;
      }
    } else if (existing) {
      S.spaceRequirements = S.spaceRequirements.filter((r) => r.setupType !== sRow.type);
      removed++;
    }
  });

  save(); render();
  const parts = [];
  if (added) parts.push(added + ' added');
  if (updated) parts.push(updated + ' updated');
  if (removed) parts.push(removed + ' removed');
  toast(parts.length ? 'Space requirements saved (' + parts.join(', ') + ')' : 'No changes to save', parts.length ? 'success' : undefined);
}

/* ============================================================
   VIEW · Passes › Badge Details
   ============================================================ */
function catRow(cat, i, coexLabel) {
  const total = catTotal(cat);
  const used = usedByExhibitor(cat.id) + sumUnits(S.passes.filter((p) => p.catId === cat.id && p.coexId && passLive(p)));
  const bal = exhibitorBalance(cat.id);
  const pct = total ? Math.round((used / total) * 100) : 0;
  return '<tr>' +
    '<td class="num">' + (i + 1) + '</td>' +
    '<td><span class="td-strong">' + esc(cat.name) + '</span></td>' +
    '<td class="num">' + cat.free + '</td>' +
    '<td class="num">' + cat.paid + '</td>' +
    '<td class="num">' + total + '</td>' +
    '<td><div class="usage"><div class="bar"><i style="width:' + pct + '%"></i></div><span>' + bal + ' left</span></div></td>' +
    '<td class="td-actions">' +
      '<button class="btn-link" onclick="openViewPasses(\'' + cat.id + '\', null)">View Passes</button>' +
      '<a class="btn-link" href="#/' + passRouteOf(cat.kind) + '/coex/' + cat.id + '">' + (coexLabel || 'Co-Exhibitors / Aggregators') + '</a>' +
      '<button class="btn-link" onclick="' + (cat.kind === 'vehicle' ? 'openVehicleForm(\'' + cat.id + '\', null)' : 'openPassForm(\'' + cat.id + '\', null)') + '">Add New</button>' +
      (cat.kind === 'vehicle' || cat.kind === 'ceremony' ? '' : '<button class="btn-link" onclick="openSendLink(\'' + cat.id + '\', null)">' + (cat.kind === 'invitee' ? 'Invitee Link' : 'Send Link') + '</button>') +
    '</td></tr>';
}

/* Badge Quota Management — modelled on the live platform page:
   quota tiles, per-category cards with usage progress and actions
   (Invite Via Email · Registration Team · View Listing · Bulk
   Upload · Co-Exhibitor Quota) plus the badge-holder listing. */
window.__bqQ = window.__bqQ || '';
window.__bqCat = window.__bqCat || '';
function bqSetQ(v) { window.__bqQ = v; render(); const el = $('bqQ'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
function bqSetCat(v) { window.__bqCat = v; render(); }

function openBulkUpload(catId) {
  const cat = catById(catId);
  openModal('Bulk Upload — ' + esc(cat.name),
    '<p style="margin-top:0;font-size:0.84rem;color:var(--muted)">Upload the filled badge template (Excel/CSV). Each row registers one badge holder against this category’s quota.</p>' +
    '<div class="field"><label>Template File <span class="req">*</span></label><input type="file" id="bulkFile" accept=".xlsx,.xls,.csv"><div class="error"></div></div>' +
    '<div class="hint" style="margin-top:6px"><a class="btn-link" style="padding:0" onclick="toast(\'Template downloaded (demo).\', \'success\')">Download blank template</a> · Maximum 5MB</div>',
    '<button class="btn btn-outline" onclick="closeModal()">Cancel</button>' +
    '<button class="btn btn-primary" onclick="submitBulkUpload(\'' + catId + '\')"><span class="material-symbols-outlined">upload</span>Upload</button>');
}
function submitBulkUpload(catId) {
  const f = $('bulkFile').files[0];
  if (!f) { setErr('bulkFile', 'Choose the filled template file'); return; }
  closeModal();
  toast('"' + f.name + '" received — badge holders will be imported after validation (demo).', 'success');
}

window.__bqIdx = window.__bqIdx || 0;
window.__bqDate = window.__bqDate || '';
function bqNav(d) {
  const n = S.categories.filter((c) => c.kind === 'badge').length;
  window.__bqIdx = (window.__bqIdx + d + n) % n;
  render();
}
function bqGoto(i) { window.__bqIdx = i; render(); }

function openViewQuota() {
  const badgeCats = S.categories.filter((c) => c.kind === 'badge');
  const catUsed = (c) => usedByExhibitor(c.id) + sumUnits(S.passes.filter((p) => p.catId === c.id && p.coexId && passLive(p)));
  openModal('View Quota',
    '<div class="tablewrap"><table class="grid">' +
    '<tr><th>Category</th><th>Free</th><th>Paid</th><th>Total</th><th>Used</th><th>Balance</th></tr>' +
    badgeCats.map((c) =>
      '<tr><td class="td-strong">' + esc(c.name) + '</td><td class="num">' + c.free + '</td><td class="num">' + c.paid + '</td>' +
      '<td class="num">' + catTotal(c) + '</td><td class="num">' + catUsed(c) + '</td>' +
      '<td class="num"><b>' + (catTotal(c) - catUsed(c)) + '</b></td></tr>').join('') +
    '</table></div>', '', true);
}

function eBadgeDownload(passId) {
  const p = S.passes.find((x) => x.id === passId);
  toast('E-Badge for ' + ((p && p.data.firstName) || 'holder') + ' generated — QR badge PDF downloads in production.', 'success');
}

function viewBadges() {
  /* one Badges menu: exhibitor badges, exhibitor invitee passes, inaugural & dinner invites, paid passes */
  const KIND_ORDER = { badge: 0, invitee: 1, ceremony: 2 };
  const allCats = S.categories.filter((c) => KIND_ORDER[c.kind] != null);
  const isPaidTicket = badgePaidTicket;
  const freeCats = allCats.filter((c) => !isPaidTicket(c)).sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  const paidCats = allCats.filter(isPaidTicket);
  const badgeCats = freeCats.concat(paidCats);
  const catUsed = (c) => usedByExhibitor(c.id) + sumUnits(S.passes.filter((p) => p.catId === c.id && p.coexId && passLive(p)));
  const group = (kind) => freeCats.filter((c) => c.kind === kind);
  const tot = (list) => { const q = list.reduce((a, c) => a + c.free, 0); const u = list.reduce((a, c) => a + catUsed(c), 0); return { q: q, u: u, b: q - u }; };
  const GB = tot(group('badge')), GI = tot(group('invitee')), GC = tot(group('ceremony'));
  const P = paidPassStats(paidCats.map((c) => c.id));
  const bookedSqm = (S.stalls || []).reduce((a, s) => a + Number(s.area || s.sqm || 0), 0);
  const sel = badgeCats.some((c) => c.id === window.__bqCat) ? window.__bqCat : '';
  const selCat = sel ? catById(sel) : null;
  const cur = bbCur();
  const pendingOf = (kind) => approvalPasses(kind).filter((p) => p.status === 'pending_approval').length;

  /* ---- summary strip ---- */
  const stat = (cls, icon, label, val, sub) => '<div class="bd-stat ' + cls + '"><span class="material-symbols-outlined">' + icon + '</span>' +
    '<div><small>' + label + '</small><b>' + val + '</b>' + (sub ? '<em>' + sub + '</em>' : '') + '</div></div>';
  const summary = '<div class="bd-stats">' +
    stat('free', 'badge', 'Exhibitor Badges', GB.u + ' / ' + GB.q, GB.b + ' left · ' + (bookedSqm ? bookedSqm.toLocaleString('en-IN') + ' sq.m booked' : 'released on stall allotment')) +
    stat('used', 'mail', 'Invitee Passes', GI.u + ' / ' + GI.q, GI.b + ' left · single-day' + (pendingOf('invitee') ? ' · ' + pendingOf('invitee') + ' pending approval' : '')) +
    stat('bal', 'celebration', 'Inaugural & Dinner', GC.u + ' / ' + GC.q, GC.b + ' left · T&C 9(y)' + (pendingOf('ceremony') ? ' · ' + pendingOf('ceremony') + ' pending' : '')) +
    stat('paid', 'payments', 'Paid Passes', P.n, P.n ? bbFmt(P.amount, cur) + ' paid · incl. GST' : 'Bought per user while adding') +
  '</div>';

  /* ---- category tabs — grouped: All · Complimentary · Paid ---- */
  const TAB_META = {
    cat_exh: ['badge', 'Exhibitor'], cat_invitee: ['mail', 'Invitee'], cat_inaug: ['celebration', 'Inaugural'], cat_dinner: ['restaurant', 'Dinner'],
    cat_addl: ['person_add', 'Additional'], cat_invitee_paid: ['confirmation_number', 'Paid Invitee'],
  };
  const tabBtn = (id, icon, label, count, pct, opts) => {
    opts = opts || {};
    return '<button class="bt-tab' + (sel === id ? ' on' : '') + (opts.paid ? ' paid' : '') + '" role="tab" aria-selected="' + (sel === id) + '" onclick="bqSetCat(\'' + id + '\')" title="' + esc(opts.title || label) + '">' +
      '<span class="bt-ic"><span class="material-symbols-outlined">' + icon + '</span></span>' +
      '<span class="bt-txt"><b>' + esc(label) + '</b><small>' + count + '</small></span>' +
      (pct != null ? '<span class="bt-bar"><i style="width:' + pct + '%"></i></span>' : '') +
      (opts.pending ? '<span class="bt-dot" title="' + opts.pending + ' waiting for approval">' + opts.pending + '</span>' : '') +
    '</button>';
  };
  const freeTab = (c) => {
    const m = TAB_META[c.id] || ['badge', c.name];
    const u = catUsed(c);
    const pend = c.kind !== 'badge' ? approvalPasses(c.kind).filter((p) => p.catId === c.id && p.status === 'pending_approval').length : 0;
    return tabBtn(c.id, m[0], m[1], u + ' / ' + c.free, c.free ? Math.min(100, Math.round((u / c.free) * 100)) : 0, { title: c.name, pending: pend });
  };
  const paidTab = (c) => {
    const m = TAB_META[c.id] || ['payments', c.name];
    return tabBtn(c.id, m[0], m[1], paidPassStats([c.id]).n + ' paid', null, { title: c.name, paid: true });
  };
  const allPending = pendingOf('invitee') + pendingOf('ceremony');
  const tabs = '<div class="bt-bar-wrap" role="tablist">' +
    '<div class="bt-group">' + tabBtn('', 'apps', 'All', (GB.u + GI.u + GC.u + P.n) + ' registered', null, { title: 'All categories', pending: allPending }) + '</div>' +
    '<div class="bt-group"><span class="bt-glabel">Complimentary</span><div class="bt-row">' + freeCats.map(freeTab).join('') + '</div></div>' +
    (paidCats.length ? '<div class="bt-group"><span class="bt-glabel paid">Paid · per person</span><div class="bt-row">' + paidCats.map(paidTab).join('') + '</div></div>' : '') +
  '</div>';

  /* ---- per-kind wording & actions ---- */
  const btn = (icon, label, fn, cls) => '<button class="btn ' + (cls || 'btn-outline') + ' btn-sm" onclick="' + fn + '"><span class="material-symbols-outlined" style="font-size:16px">' + icon + '</span>' + label + '</button>';
  const ico = (icon, title, fn, cls) => '<button class="bd-ico' + (cls ? ' ' + cls : '') + '" title="' + title + '" aria-label="' + title + '" onclick="' + fn + '"><span class="material-symbols-outlined">' + icon + '</span></button>';
  const coexRoute = (c) => 'location.hash=\'#/passes/' + (c.kind === 'badge' ? 'badges' : c.kind) + '/coex/' + c.id + '\'';
  const addLabel = (c) => (c.kind === 'ceremony' ? 'Nominate' : 'Add New');
  const KIND_NOTE = {
    badge: 'Complimentary quota comes with your booked space',
    invitee: 'Single-day passes — each selected date consumes 1 quota · confirmed after nodal officer approval',
    ceremony: 'By invitation only (T&C 9(y)) · confirmed after nodal officer approval, then the nominee gets a personal e-invite',
  };
  const freeActions = (c, bal, asIcons) => {
    const add = bal > 0 ? (asIcons ? ico(c.kind === 'ceremony' ? 'celebration' : 'person_add', addLabel(c), 'openPassForm(\'' + c.id + '\')', 'pri') : btn(c.kind === 'ceremony' ? 'celebration' : 'person_add', addLabel(c), 'openPassForm(\'' + c.id + '\')', 'btn-primary'))
      : (asIcons ? ico('person_add', 'Quota used up', 'void 0', 'off') : '');
    const list = [add];
    if (c.kind === 'badge') list.push(asIcons ? ico('upload_file', 'Bulk upload', 'openBulkUpload(\'' + c.id + '\')') : btn('upload_file', 'Bulk Upload', 'openBulkUpload(\'' + c.id + '\')'));
    if (c.kind !== 'ceremony') list.push(asIcons ? ico('mail', c.kind === 'invitee' ? 'Invitee link' : 'Invite via email', 'openSendLink(\'' + c.id + '\')') : btn('mail', c.kind === 'invitee' ? 'Invitee Link' : 'Invite via Email', 'openSendLink(\'' + c.id + '\')'));
    list.push(asIcons ? ico('group_add', 'Co-exhibitor / aggregator quota', coexRoute(c)) : btn('group_add', 'Co-Exhibitor Quota', coexRoute(c)));
    return list.join('');
  };

  const paidCat = paidCats[0];
  const feeOf = (c) => { const q = paidPassQuote(c.id, 1); return bbFmt(q.rate, q.cur) + ' + 18% GST' + (paidDef(c.id).perDay ? ' per day' : ' per pass'); };
  const payOf = (c) => bbFmt(paidPassQuote(c.id, 1).total, cur) + (paidDef(c.id).perDay ? '/day' : '');
  const PAID_NOTE = {
    cat_addl: 'No quota limit — pay for each pass while adding the user. Each pass is valid for all 5 days (T&amp;C 9(q)).',
    cat_invitee_paid: 'Guest passes beyond your complimentary invitee quota — single-day passes, the fee is paid per selected date while adding the guest (T&amp;C 9(t) business pass rate). Issued as soon as the payment goes through.',
  };
  let panel;
  let extra = ''; // kind-specific cards below the quota card (approvals, 9(y) entitlement)
  if (selCat) {
    const c = selCat;
    const box = (k, v, cls) => '<div class="bd-q' + (cls ? ' ' + cls : '') + '"><small>' + k + '</small><b>' + v + '</b></div>';
    if (isPaidTicket(c)) {
      const s = paidPassStats([c.id]);
      panel = '<div class="bd-panel">' +
        '<div class="bd-qrow three">' + box('Paid passes', s.n) + box('Amount paid (incl. GST)', bbFmt(s.amount, cur)) + box('Fee', feeOf(c)) + '</div>' +
        '<div class="bd-paidnote"><span class="material-symbols-outlined">all_inclusive</span>' + (PAID_NOTE[c.id] || PAID_NOTE.cat_addl) + '</div>' +
        '<div class="bd-panel-f"><span class="result-count">' + s.n + ' paid pass' + (s.n === 1 ? '' : 'es') + ' registered</span>' +
          '<div class="bd-actbar">' + btn('person_add', 'Add New · Pay ' + payOf(c), 'openPassForm(\'' + c.id + '\')', 'btn-primary') +
            (c.kind === 'badge' ? btn('mail', 'Invite via Email', 'openSendLink(\'' + c.id + '\')') : '') + '</div></div></div>';
    } else {
      const used = catUsed(c);
      const bal = c.free - used;
      const pct = c.free ? Math.min(100, Math.round((used / c.free) * 100)) : 0;
      panel = '<div class="bd-panel">' +
        '<div class="bd-qrow three">' + box(c.kind === 'ceremony' ? 'Entitlement' : 'Complimentary quota', c.free) + box(c.kind === 'ceremony' ? 'Nominated' : 'Used', used) +
          box('Balance', bal, 'bal' + (bal <= 0 && c.free ? ' zero' : '')) + '</div>' +
        '<div class="bd-prog big" title="' + used + ' of ' + c.free + ' used"><i style="width:' + pct + '%"></i></div>' +
        '<div class="bd-panel-f"><span class="result-count">' + pct + '% used · ' + KIND_NOTE[c.kind] +
            (c.kind !== 'ceremony' && bal <= 0 && c.free && paidCats.find((p) => p.kind === c.kind) ? ' · quota used up — add more as <a href="javascript:void 0" onclick="bqSetCat(\'' + paidCats.find((p) => p.kind === c.kind).id + '\')">' + esc(paidCats.find((p) => p.kind === c.kind).name) + '</a> (paid)' : '') + '</span>' +
          '<div class="bd-actbar">' + freeActions(c, bal, false) + '</div></div></div>';
      if (c.kind === 'ceremony') extra = cerEntitlementCard();
    }
  } else {
    const dash = '<span class="bd-dash">—</span>';
    const GROUP_LABEL = { badge: 'Exhibitor Badges', invitee: 'Exhibitor Invitee · single-day passes', ceremony: 'Inaugural Function & Dinner Invites · T&C 9(y)' };
    const row = (c) => {
      if (isPaidTicket(c)) {
        const s = paidPassStats([c.id]);
        return '<tr class="bd-row" onclick="bqSetCat(\'' + c.id + '\')" title="Open ' + esc(c.name) + '">' +
          '<td><b>' + esc(c.name) + '</b><span class="bd-tag paid">Paid ticket</span><span class="td-sub">' + feeOf(c) + '</span></td>' +
          '<td class="num">' + dash + '</td><td class="num">' + s.n + '</td><td>' + (s.n ? '<span class="td-sub" style="margin:0">' + bbFmt(s.amount, cur) + ' paid</span>' : '') + '</td>' +
          '<td class="num"><span class="bd-nolimit">No limit</span></td>' +
          '<td onclick="event.stopPropagation()"><div class="bd-icos">' +
            ico('person_add', 'Add new — pay ' + payOf(c) + ' for this person', 'openPassForm(\'' + c.id + '\')', 'pri') +
            (c.kind === 'badge' ? ico('mail', 'Invite via email', 'openSendLink(\'' + c.id + '\')') : '') +
          '</div></td></tr>';
      }
      const used = catUsed(c);
      const bal = c.free - used;
      const pct = c.free ? Math.min(100, Math.round((used / c.free) * 100)) : 0;
      const pend = c.kind !== 'badge' ? approvalPasses(c.kind).filter((p) => p.catId === c.id && p.status === 'pending_approval').length : 0;
      return '<tr class="bd-row" onclick="bqSetCat(\'' + c.id + '\')" title="Open ' + esc(c.name) + '">' +
        '<td><b>' + esc(c.name) + '</b><span class="bd-tag free">Complimentary</span>' + (pend ? '<span class="bd-tag paid">' + pend + ' pending approval</span>' : '') + '</td>' +
        '<td class="num">' + c.free + '</td><td class="num">' + used + '</td>' +
        '<td style="width:18%"><div class="bd-prog" title="' + pct + '% used"><i style="width:' + pct + '%"></i></div></td>' +
        '<td class="num"><span class="bd-bal' + (bal <= 0 && c.free ? ' zero' : '') + '">' + bal + '</span></td>' +
        '<td onclick="event.stopPropagation()"><div class="bd-icos">' + freeActions(c, bal, true) + '</div></td></tr>';
    };
    const groupRows = ['badge', 'invitee', 'ceremony'].map((k) => group(k).length
      ? '<tr class="bd-group"><td colspan="6">' + GROUP_LABEL[k] + '</td></tr>' + group(k).map(row).join('') : '').join('');
    panel = '<div class="bd-panel"><div class="tablewrap"><table class="grid bd-qtable">' +
      '<tr><th>Category</th><th class="num">Quota</th><th class="num">Used</th><th>Usage</th><th class="num">Balance</th><th>Actions</th></tr>' +
      groupRows +
      (paidCats.length ? '<tr class="bd-group"><td colspan="6">Paid passes · bought per user</td></tr>' + paidCats.map(row).join('') : '') +
    '</table></div>' +
    '<p class="bd-note"><span class="material-symbols-outlined">info</span>Complimentary badges, invitee passes and inaugural / dinner invites are released with your booked space. ' +
      (paidCats.length ? 'Beyond that, add people as paid passes (' + paidCats.map((p) => esc(p.name) + ': ' + feeOf(p)).join(' · ') + ') — the fee is paid for each person while adding them.' : '') + '</p></div>';
  }

  /* ---- one common listing: every badge / invitee / invite / paid pass, with the nodal-officer approvals inline ---- */
  const q = window.__bqQ.toLowerCase();
  let holders = S.passes.filter((p) => badgeCats.some((x) => x.id === p.catId));
  if (sel) holders = holders.filter((p) => p.catId === sel);
  if (q) holders = holders.filter((p) =>
    ((p.data.firstName || '') + ' ' + (p.data.lastName || '') + ' ' + (p.data.email || '') + ' ' + (p.data.mobile || '')).toLowerCase().includes(q));
  if (window.__bqDate) holders = holders.filter((p) => moInDatePreset(p.createdAt, window.__bqDate));
  const stCount = (st) => holders.filter((p) => (st === 'issued' ? p.status === 'issued' || !p.status : p.status === st)).length;
  const nPending = stCount('pending_approval');
  const allN = holders.length;
  window.__bqPendingIds = holders.filter((p) => p.status === 'pending_approval').map((p) => p.id);
  const stF = window.__bqSt || '';
  if (stF) holders = holders.filter((p) => (stF === 'issued' ? p.status === 'issued' || !p.status : p.status === stF));
  const chip = (v, l, n) => '<button class="chip' + (stF === v ? ' on' : '') + '" onclick="window.__bqSt=\'' + v + '\';render()">' + l + ' <b>' + n + '</b></button>';
  const statusChips = '<div class="filter-chips bd-stchips">' + chip('', 'All', allN) +
    chip('pending_approval', 'Pending Approval', nPending) + chip('issued', 'Approved / Issued', stCount('issued')) + chip('rejected', 'Rejected', stCount('rejected')) +
    (nPending ? '<button class="btn btn-primary btn-sm" onclick="bqApproveAll()"><span class="material-symbols-outlined" style="font-size:16px">done_all</span>Approve All (' + nPending + ')</button>' : '') +
    '<span class="bd-stnote">Invitee entries and inaugural / dinner nominations are approved by the nodal officer · ' + esc(nodalOfficerName()) + '</span></div>';

  const rows = holders.map((p) => {
    const company = p.coexId && coexById(p.coexId) ? coexById(p.coexId).company : EVENT.exhibitor;
    const cat = catById(p.catId) || {};
    const paidPass = p.amount || isPaidTicket(cat);
    const sub = cat.kind === 'invitee' && p.data.dates && p.data.dates.length ? (p.data.dates.map((d) => d.split(' ')[0] + ' Feb').join(', ') + (isPaidTicket(cat) ? ' · ' + p.data.dates.length + ' day' + (p.data.dates.length === 1 ? '' : 's') : ' · ' + passUnits(p) + ' quota'))
      : cat.kind === 'ceremony' ? esc([p.data.designation, p.inviteNo].filter(Boolean).join(' · ')) : '';
    const action = p.status === 'pending_approval'
      ? '<button class="btn-link" style="color:var(--green)" onclick="approveInvitee(\'' + p.id + '\')">Approve</button>' +
        '<button class="btn-link danger" onclick="rejectInvitee(\'' + p.id + '\')">Reject</button>'
      : p.status === 'rejected' ? '<span class="bd-dash">—</span>'
      : cat.kind === 'ceremony'
        ? '<button class="icon-act" title="Open e-invite" onclick="openEInvite(\'' + p.id + '\')"><span class="material-symbols-outlined" style="font-size:19px;color:var(--muted)">mail</span></button>'
        : '<button class="icon-act" title="Download E-Badge" onclick="eBadgeDownload(\'' + p.id + '\')"><span class="material-symbols-outlined" style="font-size:19px;color:var(--muted)">badge</span></button>';
    return '<tr' + (p.status === 'pending_approval' ? ' class="bd-pend"' : '') + '>' +
      '<td><div class="profile-cell"><span class="avatar">' + esc((p.data.firstName || '?').charAt(0).toUpperCase()) + '</span>' +
        '<span><span class="td-strong">' + esc((p.data.salutation ? p.data.salutation + ' ' : '') + (p.data.firstName || '') + ' ' + (p.data.lastName || '')) + '</span>' +
        '<span class="td-sub" style="font-style:italic">' + esc(company) + '</span>' +
        (p.coexId ? '<span class="td-sub">co-exhibitor quota</span>' : '') + '</span></div></td>' +
      '<td class="contact-cell">' + esc(p.data.email || '—') + '<br><span class="ph">' + esc(p.data.mobile ? '+91 ' + p.data.mobile : '') + '</span></td>' +
      '<td>' + esc(cat.name || '') + (sub ? '<span class="td-sub">' + sub + '</span>' : '') + '</td>' +
      '<td><span class="bd-tag ' + (paidPass ? 'paid' : 'free') + '" style="margin:0">' + (paidPass ? 'Paid' : 'Complimentary') + '</span>' +
        (p.amount ? '<span class="td-sub">' + bbFmt(p.amount, p.currency || cur) + (p.orderNo ? ' · ' + esc(p.orderNo) : '') + '</span>' : '') + '</td>' +
      '<td style="white-space:nowrap">' + esc(String(p.createdAt || '').split(',')[0]) + '<span class="td-sub">' + esc((String(p.createdAt || '').split(',')[1] || '').trim()) + '</span></td>' +
      '<td>' + passStatusPill(p) + (p.status === 'issued' && p.approvedBy ? '<span class="td-sub">by ' + esc(p.approvedBy) + '</span>' : '') + '</td>' +
      '<td class="td-actions">' + action + '</td>' +
    '</tr>';
  }).join('');
  const emptyCat = sel || (freeCats[0] || badgeCats[0]).id;
  const empty = '<tr><td colspan="7"><div class="empty" style="padding:30px 10px">' +
    '<span class="material-symbols-outlined">badge</span><h3>' + (stF === 'pending_approval' ? 'Nothing waiting for approval' : 'No passes registered' + (selCat ? ' for ' + esc(selCat.name) : '')) + '</h3>' +
    '<p>' + (selCat && isPaidTicket(selCat) ? 'Add a person and pay ' + feeOf(selCat) + ' for their pass.' : 'Register your team against the available quota.') + '</p>' +
    '<button class="btn btn-primary btn-sm" onclick="openPassForm(\'' + emptyCat + '\')"><span class="material-symbols-outlined" style="font-size:16px">person_add</span>' + (selCat ? addLabel(selCat) : 'Add New') + '</button></div></td></tr>';

  const listing = '<div class="card section-gap"><div class="card-head-row" style="flex-wrap:wrap;gap:10px;margin-bottom:10px">' +
      '<div><h2 class="card-title" style="margin:0">Registered Passes</h2>' +
        '<span class="result-count">' + (selCat ? esc(selCat.name) : 'All categories') + ' · ' + holders.length + ' pass' + (holders.length === 1 ? '' : 'es') + '</span></div>' +
      '<div class="bd-filters" style="margin:0">' +
        '<label class="bd-search"><span class="material-symbols-outlined">search</span>' +
          '<input type="text" id="bqQ" value="' + esc(window.__bqQ) + '" placeholder="Search name, email or mobile" oninput="bqSetQ(this.value)"></label>' +
        '<select onchange="window.__bqDate=this.value;render()">' +
          [['', 'All Dates'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Last 7 Days'], ['month', 'Last 30 Days']].map(([v, l]) =>
            '<option value="' + v + '"' + (window.__bqDate === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>' +
      '</div></div>' +
    statusChips +
    '<div class="tablewrap"><table class="grid">' +
      '<tr><th>Profile Info</th><th>Contact Info</th><th>Category</th><th>Pass Type</th><th>Registered On</th><th>Status</th><th>Action</th></tr>' +
      (rows || empty) + '</table></div></div>';

  return '<div class="card-head-row" style="margin-bottom:0"><div>' +
      '<h1 class="page-title">Badge Details</h1>' +
      '<p class="page-sub">Exhibitor badges, invitee passes and inaugural &amp; dinner invites in one place. Complimentary quota comes with your booked space; extra people are added as paid passes — paid per user.</p></div>' +
      '<button class="btn btn-outline" onclick="openViewQuota()"><span class="material-symbols-outlined" style="font-size:17px">visibility</span>View Quota</button>' +
    '</div>' +
    summary +
    '<div class="card bd-quota">' + tabs + panel + '</div>' +
    extra + listing + footerTools();
}

/* ---- paid passes: no quota and no cart — the fee is paid for each user while adding them ---- */
/* paid ticket = a badge category with no complimentary quota (e.g. Additional Exhibitor Badges) */
/* paid tickets — no quota, the fee is paid per person while adding them:
   · Additional Exhibitor Badges — T&C 9(q): INR 5,000 / USD 150, valid all 5 days
   · Paid Invitee Pass           — T&C 9(t) business pass rate: INR 5,000 / USD 150 per day (single-day pass) */
const PAID_PASS = {
  cat_addl: { INR: 5000, USD: 150, perDay: false, clause: '9(q)', validity: 'valid all 5 days' },
  cat_invitee_paid: { INR: 5000, USD: 150, perDay: true, clause: '9(t)', validity: 'single-day pass · fee per date' },
};
const badgePaidTicket = (c) => !!c && (!!PAID_PASS[c.id] || (c.kind === 'badge' && !c.free && c.paid > 0));
const paidDef = (catId) => PAID_PASS[catId] || PAID_PASS.cat_addl;
/* T&C clause 9(q): additional exhibitor passes (05 days validity) beyond the free
   entitlement — INR 5,000 (Indian exhibitors) / USD 150 (Foreign exhibitors), exclusive of GST */
const BADGE_GST = 0.18;
const bbCur = () => (typeof sbCurrency === 'function' ? sbCurrency() : 'INR');
const bbFmt = (n, cur) => (typeof sbpFmt === 'function' ? sbpFmt(n, cur) : money(n));
function paidPassQuote(catId, units) {
  const cur = bbCur();
  const rate = paidDef(catId)[cur];
  const base = rate * (units || 1);
  const gst = Math.round(base * BADGE_GST * 100) / 100;
  return { cur: cur, rate: rate, units: units || 1, base: base, gst: gst, total: Math.round((base + gst) * 100) / 100 };
}
function paidPassStats(catIds) {
  const list = S.passes.filter((p) => catIds.includes(p.catId) && passLive(p));
  return { n: list.length, amount: list.reduce((a, p) => a + (p.amount || 0), 0) };
}

/* ============================================================
   VIEW · Category > Co-Exhibitors page (shared by badge/invitee/vehicle)
   ============================================================ */
/* Quota page: which company group the Assign Quota form targets */
window.__qGroup = window.__qGroup || 'coex';
function setQuotaGroup(group) { window.__qGroup = group; render(); }

function viewCatCoexPage(catId) {
  const cat = catById(catId);
  if (!cat) { location.hash = '#/passes/badges'; return ''; }
  const backRoute = '#/' + passRouteOf(cat.kind);
  const eligible = quotaEligibleCoex();
  const balance = exhibitorBalance(catId);
  const group = window.__qGroup;
  const groupList = activeOfGroup(group);
  const nCoex = activeOfGroup('coex').length, nAgg = activeOfGroup('aggregator').length;

  const groupCards =
    '<div class="field full" style="margin-bottom:14px">' +
      '<label>Assign To <span class="req">*</span></label>' +
      '<div class="radio-cards">' +
        '<label class="radio-card' + (group === 'coex' ? ' selected' : '') + '" onclick="setQuotaGroup(\'coex\')">' +
          '<input type="radio" name="qGroup" value="coex"' + (group === 'coex' ? ' checked' : '') + '>' +
          '<b>Co-Exhibitor</b><small>Separate co-exhibitors, registration payment complete · ' + nCoex + ' eligible</small></label>' +
        '<label class="radio-card' + (group === 'aggregator' ? ' selected' : '') + '" onclick="setQuotaGroup(\'aggregator\')">' +
          '<input type="radio" name="qGroup" value="aggregator"' + (group === 'aggregator' ? ' checked' : '') + '>' +
          '<b>Aggregator Company</b><small>Approved by the organiser · ' + nAgg + ' eligible</small></label>' +
      '</div>' +
    '</div>';

  const coexOpts = groupList.length
    ? groupList.map((c) => '<option value="' + c.id + '">' + esc(c.company) + ' — ' + esc(c.email) + '</option>').join('')
    : '<option value="">No ' + (group === 'aggregator' ? 'approved aggregator company' : 'paid Separate co-exhibitor') + ' available</option>';
  const assignCard = eligible.length === 0
    ? '<div class="note amber"><b class="title">No eligible companies.</b>Quota can be assigned only to <b>Separate</b> co-exhibitors whose registration payment is complete, or to <b>Aggregator</b> companies approved by the organiser. Subsidiary co-exhibitors are not entitled to passes &amp; services.</div>'
    : '<form onsubmit="return submitQuota(event, \'' + catId + '\')" novalidate>' +
      groupCards +
      '<div class="form-grid">' +
        '<div class="field"><label>' + GROUP_LABEL[group] + ' <span class="req">*</span></label>' +
          '<select id="qCoex" onchange="updateQuotaStrip(\'' + catId + '\')">' + coexOpts + '</select><div class="error"></div></div>' +
        '<div class="field"><label>Allocate Quota <span class="req">*</span></label>' +
          '<input type="number" id="qQty" min="1" step="1" placeholder="Enter quota" oninput="updateQuotaStrip(\'' + catId + '\')"><div class="error"></div></div>' +
      '</div>' +
      '<div class="quota-strip" id="quotaStrip"></div>' +
      '<div style="display:flex;justify-content:flex-end">' +
        '<button class="btn btn-primary" type="submit"><span class="material-symbols-outlined">assignment_turned_in</span>Assign Quota</button>' +
      '</div></form>';

  const qRows = S.quotas.filter((q) => q.catId === catId).map((q, i) => {
    const c = coexById(q.coexId);
    const used = quotaUsed(q.coexId, catId);
    return '<tr>' +
      '<td class="num">' + (i + 1) + '</td>' +
      '<td>' + esc(cat.name) + '</td>' +
      '<td><span class="td-strong">' + esc(c.company) + '</span><span class="td-sub">' + esc(c.email) + '</span></td>' +
      '<td>' + companyGroupPill(c) + '</td>' +
      '<td class="num">' + q.quota + '</td>' +
      '<td class="num">' + (q.quota - used) + '</td>' +
      '<td class="td-actions">' +
        '<button class="btn-link" onclick="openViewPasses(\'' + catId + '\',\'' + q.coexId + '\')">View Passes</button>' +
        '<button class="btn-link" onclick="' + (cat.kind === 'vehicle' ? 'openVehicleForm(\'' + catId + '\',\'' + q.coexId + '\')' : 'openPassForm(\'' + catId + '\',\'' + q.coexId + '\')') + '">Add New</button>' +
        (cat.kind === 'vehicle' || cat.kind === 'ceremony' ? '' : '<button class="btn-link" onclick="openSendLink(\'' + catId + '\',\'' + q.coexId + '\')">Send Link</button>') +
        '<button class="btn-link danger" onclick="removeQuota(\'' + q.id + '\')">Remove</button>' +
      '</td></tr>';
  }).join('');

  return '<a class="back-link" href="' + backRoute + '"><span class="material-symbols-outlined" style="font-size:16px">arrow_back</span>Back to ' + (cat.kind === 'vehicle' ? 'Vehicle Pass Details' : window.EVENUEFY_PORTAL === 'coex' && cat.kind === 'invitee' ? 'Exhibitor Invitee' : window.EVENUEFY_PORTAL === 'coex' && cat.kind === 'ceremony' ? 'Inaugural & Dinner Invites' : 'Badge Details') + '</a>' +
    '<h1 class="page-title">Co-Exhibitors &amp; Aggregators · ' + esc(cat.name) + '</h1>' +
    '<p class="page-sub">Assign ' + (cat.kind === 'vehicle' ? 'vehicle pass' : cat.kind === 'ceremony' ? 'invite' : 'badge') + ' quota from your balance to co-exhibitors or aggregator companies, and manage the passes they fill.</p>' +
    '<div class="card"><h2 class="card-title">Assign Quota</h2>' + assignCard + '</div>' +
    '<div class="card section-gap"><h2 class="card-title">Assigned Quota List</h2>' +
    '<div class="tablewrap"><table class="grid">' +
    '<tr><th>Sr.</th><th>Category of Passes</th><th>Company (Email)</th><th>Type</th><th>Quota</th><th>Balance</th><th>Action</th></tr>' +
    (qRows || '<tr><td colspan="7" style="color:var(--muted)">No quota assigned to any co-exhibitor or aggregator company yet.</td></tr>') +
    '</table></div></div>' + footerTools();
}

function updateQuotaStrip(catId) {
  const strip = $('quotaStrip'); if (!strip) return;
  const coexId = $('qCoex').value;
  const qty = parseInt($('qQty').value, 10) || 0;
  const avail = exhibitorBalance(catId);
  const current = quotaFor(coexId, catId);
  const remaining = avail - qty;
  strip.innerHTML =
    '<div>Current quota of selected company: <b>' + current + '</b></div>' +
    '<div>Available Quota Balance: <b>' + avail + '</b></div>' +
    '<div>Remaining after assignment: <b class="' + (remaining < 0 ? 'neg' : '') + '">' + remaining + '</b></div>';
}

function submitQuota(e, catId) {
  e.preventDefault();
  clearErrs();
  const coexId = $('qCoex').value;
  const qty = parseInt($('qQty').value, 10);
  if (!coexId) { setErr('qCoex', 'Select ' + (window.__qGroup === 'aggregator' ? 'an aggregator company' : 'a co-exhibitor')); return false; }
  if (!isEntitled(coexById(coexId))) { setErr('qCoex', 'Quota can be assigned only to paid Separate co-exhibitors or approved Aggregator companies'); return false; }
  if (isNaN(qty) || qty <= 0) { setErr('qQty', 'Enter a valid quota'); return false; }
  const avail = exhibitorBalance(catId);
  if (qty > avail) { setErr('qQty', 'Only ' + avail + ' available in your balance'); return false; }

  const existing = S.quotas.find((q) => q.coexId === coexId && q.catId === catId);
  if (existing) existing.quota += qty;
  else S.quotas.push({ id: uid('quota'), coexId: coexId, catId: catId, quota: qty });
  save(); render();
  toast(qty + ' quota assigned to ' + coexById(coexId).company, 'success');
  return false;
}

function removeQuota(id) {
  const q = S.quotas.find((x) => x.id === id);
  if (q && q.comp) { toast('This is the complimentary 1 + 1 invite of the co-exhibitor under T&C 9(y) — it cannot be removed.', 'error'); return; }
  const used = quotaUsed(q.coexId, q.catId);
  if (used > 0) {
    toast('Cannot remove: ' + used + ' pass(es) already filled against this quota. You can only reduce unused quota.', 'error');
    return;
  }
  if (!confirm('Remove this quota assignment? The quota returns to your balance.')) return;
  S.quotas = S.quotas.filter((x) => x.id !== id);
  save(); render();
  toast('Quota removed', 'success');
}

/* ============================================================
   Pass forms (badge / invitee)
   ============================================================ */
function passContextCheck(catId, coexId) {
  // Returns remaining balance in the given context, or -1 with toast when blocked.
  const cat = catById(catId);
  if (badgePaidTicket(cat) && !coexId) return Infinity; // paid per user — no quota limit
  if (coexId) {
    const bal = quotaFor(coexId, catId) - quotaUsed(coexId, catId);
    if (bal <= 0) { toast('No quota balance left for this co-exhibitor in this category.', 'error'); return -1; }
    return bal;
  }
  if (vehPaidTicket(cat) && !coexId) return Infinity; // VIP car / bus: paid per vehicle — no quota
  const bal = exhibitorBalance(catId);
  if (bal <= 0 && cat.kind === 'vehicle') { toast('Complimentary car passes are used up — add a VIP Car Pass (paid) instead.', 'error'); return -1; }
  if (bal <= 0) { toast('No balance left in this category. Reduce co-exhibitor quota or contact the organiser.', 'error'); return -1; }
  return bal;
}

function openPassForm(catId, coexId) {
  const cat = catById(catId);
  const bal = passContextCheck(catId, coexId);
  if (bal === -1) return;
  window.__passBal = bal;
  const onBehalf = coexId
    ? '<div class="note" style="margin-top:0"><b class="title">Filling on behalf of ' + esc(coexById(coexId).company) + '</b>This pass will consume the ' + (isAggregator(coexById(coexId)) ? 'aggregator company' : 'co-exhibitor') + '’s assigned quota.</div>'
    : '';
  const dateChecks = cat.kind === 'invitee'
    ? '<div class="field full"><label>Event Date Selection <span class="req">*</span></label>' +
      '<div class="checks">' + EVENT.eventDays.map((d, i) =>
        '<label class="check-item" id="dayChk' + i + '" onclick="toggleDay(' + i + ')"><input type="checkbox" id="day' + i + '" value="' + d + '">' + d + '</label>').join('') +
      '</div><div class="hint" id="dayUnits">' + (badgePaidTicket(cat) && !coexId ? 'Paid single-day passes — <b>the fee applies to each selected date</b>.' : 'Single-day passes — <b>each selected date consumes 1 quota</b>. Balance: <b>' + bal + '</b>.') + '</div>' +
      '<div class="error" id="dayErr" style="display:none;color:var(--red);font-size:0.75rem;font-weight:600;margin-top:4px">Select at least one event date</div></div>' +
      '<div class="field full"><label class="check-item" style="display:inline-flex" id="carChkWrap" onclick="toggleCarPass()">' +
        '<input type="checkbox" id="addCarPass"> Add Car Pass for this invitee</label>' +
        '<div class="hint">Car pass application opens after saving this invitee.</div></div>'
    : '';

  if (cat.kind === 'ceremony') { openCeremonyForm(catId, coexId, onBehalf); return; }
  const paidPass = badgePaidTicket(cat) && !coexId;
  const pd = paidDef(catId);
  const perDay = paidPass && pd.perDay;
  const pq = paidPass ? paidPassQuote(catId, 1) : null;
  window.__passPaidCat = paidPass ? catId : null;
  const payBlock = paidPass
    ? '<div class="field full"><label>Payment for this pass</label><div class="bd-buy-sum" style="margin-top:0">' +
        '<div><span id="ppLine">' + esc(cat.name) + ' · ' + (perDay ? bbFmt(pq.rate, pq.cur) + ' × 0 day(s)' : pd.validity) + '</span><b id="ppBase">' + (perDay ? '—' : bbFmt(pq.rate, pq.cur)) + '</b></div>' +
        '<div><span>GST (18%)</span><b id="ppGst">' + (perDay ? '—' : bbFmt(pq.gst, pq.cur)) + '</b></div>' +
        '<div class="tot"><span>Pay now</span><b id="ppTot">' + (perDay ? 'Select date(s)' : bbFmt(pq.total, pq.cur)) + '</b></div></div>' +
        '<div class="hint">As per T&amp;C clause ' + pd.clause + ' — the pass is issued as soon as the payment goes through.</div></div>' +
      '<div class="field"><label>Payment method</label><select id="pPayMethod"><option>Card</option><option>UPI</option><option>Net Banking</option></select></div>'
    : '';
  openModal((coexId ? 'Add Pass (' + (isAggregator(coexById(coexId)) ? 'Aggregator' : 'Co-Exhibitor') + ')' : 'Add New') + ' · ' + esc(cat.name),
    onBehalf +
    '<form id="passForm" onsubmit="return submitPass(event, \'' + catId + '\', \'' + (coexId || '') + '\')" novalidate>' +
    '<div class="form-grid">' +
      '<div class="field"><label>First Name <span class="req">*</span></label><input type="text" id="pFirst"><div class="error"></div></div>' +
      '<div class="field"><label>Last Name <span class="req">*</span></label><input type="text" id="pLast"><div class="error"></div></div>' +
      '<div class="field"><label>Email <span class="req">*</span></label><input type="email" id="pEmail"><div class="error"></div></div>' +
      '<div class="field"><label>Mobile <span class="req">*</span></label><input type="tel" id="pMobile" placeholder="10-digit mobile"><div class="error"></div></div>' +
      '<div class="field full"><label>Designation</label><input type="text" id="pDesig"></div>' +
      dateChecks + payBlock +
    '</div></form>',
    '<button class="btn btn-outline" onclick="closeModal()">Cancel</button>' +
    (paidPass
      ? '<button class="btn btn-primary" id="ppBtn" onclick="$(\'passForm\').requestSubmit()"><span class="material-symbols-outlined">payments</span>' + (perDay ? 'Pay &amp; Register' : 'Pay ' + bbFmt(pq.total, pq.cur) + ' &amp; Register') + '</button>'
      : '<button class="btn btn-primary" onclick="$(\'passForm\').requestSubmit()"><span class="material-symbols-outlined">badge</span>Save Pass</button>'));
}

function toggleDay(i) {
  setTimeout(() => {
    $('dayChk' + i).classList.toggle('selected', $('day' + i).checked);
    const n = EVENT.eventDays.filter((d, k) => $('day' + k) && $('day' + k).checked).length;
    const u = $('dayUnits'), bal = window.__passBal || 0;
    if (window.__passPaidCat && paidDef(window.__passPaidCat).perDay) { ppUpdate(n); return; }
    if (u) u.innerHTML = 'Single-day passes — <b>each selected date consumes 1 quota</b>. Selected <b>' + n + '</b> date(s) = <b>' + n + '</b> quota · Balance: <b>' + bal + '</b>' +
      (n > bal ? ' <span style="color:var(--red)">— exceeds balance</span>' : '');
  }, 0);
}
/* live fee for a paid single-day pass as dates are ticked */
function ppUpdate(n) {
  const catId = window.__passPaidCat;
  const q = paidPassQuote(catId, Math.max(1, n));
  const set = (id, v) => { if ($(id)) $(id).innerHTML = v; };
  set('ppLine', esc(catById(catId).name) + ' · ' + bbFmt(q.rate, q.cur) + ' × ' + n + ' day' + (n === 1 ? '' : 's'));
  set('ppBase', n ? bbFmt(q.base, q.cur) : '—');
  set('ppGst', n ? bbFmt(q.gst, q.cur) : '—');
  set('ppTot', n ? bbFmt(q.total, q.cur) : 'Select date(s)');
  set('ppBtn', '<span class="material-symbols-outlined">payments</span>' + (n ? 'Pay ' + bbFmt(q.total, q.cur) + ' &amp; Register' : 'Pay &amp; Register'));
}
function toggleCarPass() {
  setTimeout(() => { $('carChkWrap').classList.toggle('selected', $('addCarPass').checked); }, 0);
}

function submitPass(e, catId, coexId) {
  e.preventDefault();
  clearErrs();
  coexId = coexId || null;
  const cat = catById(catId);
  const first = $('pFirst').value.trim();
  const last = $('pLast').value.trim();
  const email = $('pEmail').value.trim();
  const mobile = $('pMobile').value.trim();
  let ok = true;
  if (!first) { setErr('pFirst', 'Required'); ok = false; }
  if (!last) { setErr('pLast', 'Required'); ok = false; }
  if (!email || !EMAIL_RE.test(email)) { setErr('pEmail', 'Enter a valid email'); ok = false; }
  if (!MOBILE_RE.test(mobile)) { setErr('pMobile', 'Enter a valid 10-digit mobile number'); ok = false; }

  let days = [];
  if (cat.kind === 'invitee') {
    days = EVENT.eventDays.filter((d, i) => $('day' + i).checked);
    if (days.length === 0) { $('dayErr').style.display = 'block'; ok = false; }
  }
  if (!ok) return false;
  const bal = passContextCheck(catId, coexId);
  if (bal === -1) return false;
  if (cat.kind === 'invitee' && days.length > bal) {
    const err = $('dayErr'); err.textContent = 'You selected ' + days.length + ' date(s) but only ' + bal + ' quota left — each date consumes 1 quota.'; err.style.display = 'block';
    return false;
  }

  const isInvitee = cat.kind === 'invitee';
  const passId = uid('pass');
  const pass = {
    id: passId, catId: catId, coexId: coexId,
    data: { firstName: first, lastName: last, email: email, mobile: mobile, designation: $('pDesig').value.trim(), dates: days },
    // invitee entries are confirmed only after the exhibitor's nodal officer approves them
    status: isInvitee && !(badgePaidTicket(cat) && !coexId) ? 'pending_approval' : 'issued', amount: 0, createdAt: nowStr(),
    submittedBy: coexId ? coexById(coexId).company : EVENT.exhibitor,
  };
  let paidMsg = '';
  if (badgePaidTicket(cat) && !coexId) {
    // paid per user: the fee is collected right here — no cart
    const pd = paidDef(catId);
    const pq = paidPassQuote(catId, pd.perDay ? days.length : 1);
    if (!S.orders) S.orders = [];
    if (!S.seq.order) S.seq.order = 0;
    const order = {
      id: uid('order'), orderNo: sbNextOrderNo(S), type: 'badge_addl',
      label: cat.name + ' — ' + first + ' ' + last,
      sub: (pd.perDay ? days.join(', ') + ' · ' + bbFmt(pq.rate, pq.cur) + '/day' : '5-day pass · ' + bbFmt(pq.rate, pq.cur)) + ' + 18% GST', refId: passId,
      amount: pq.total, currency: pq.cur, status: 'success', method: $('pPayMethod') ? $('pPayMethod').value : 'Card', mode: 'online',
      paidAt: nowStr(), paidAtIso: new Date().toISOString(), payer: EVENT.exhibitor,
    };
    S.orders.push(order);
    Object.assign(pass, { amount: pq.total, currency: pq.cur, orderNo: order.orderNo });
    paidMsg = 'Payment of ' + bbFmt(pq.total, pq.cur) + ' received (' + order.orderNo + ') — ';
  }
  S.passes.push(pass);
  save();
  const wantCar = isInvitee && $('addCarPass') && $('addCarPass').checked;
  closeModal(); render();
  toast(paidMsg ? paidMsg + 'pass issued for ' + first + ' ' + last
    : isInvitee ? 'Invitee ' + first + ' ' + last + ' submitted — awaiting nodal officer approval.' : 'Pass saved for ' + first + ' ' + last, 'success');
  if (wantCar) {
    const vehCat = S.categories.find((c) => c.kind === 'vehicle');
    openVehicleForm(vehCat.id, coexId);
  }
  return false;
}

/* ============================================================
   Send Link (e-invitee)
   ============================================================ */
function openSendLink(catId, coexId) {
  const cat = catById(catId);
  const ctx = coexId ? '<div class="note" style="margin-top:0"><b class="title">Sending for ' + esc(coexById(coexId).company) + '</b>The registration completed via this link will consume the ' + (isAggregator(coexById(coexId)) ? 'aggregator company' : 'co-exhibitor') + '’s quota.</div>' : '';
  openModal('Send ' + (cat.kind === 'invitee' ? 'Invitee' : 'Pass') + ' Link · ' + esc(cat.name),
    ctx +
    '<p style="margin-top:0;color:var(--muted);font-size:0.86rem">An email notification with a self-registration link will be sent to the person below.</p>' +
    '<form id="linkForm" onsubmit="return submitSendLink(event, \'' + catId + '\', \'' + (coexId || '') + '\')" novalidate>' +
    '<div class="form-grid">' +
      '<div class="field"><label>First Name <span class="req">*</span></label><input type="text" id="lFirst"><div class="error"></div></div>' +
      '<div class="field"><label>Last Name <span class="req">*</span></label><input type="text" id="lLast"><div class="error"></div></div>' +
      '<div class="field"><label>Email <span class="req">*</span></label><input type="email" id="lEmail"><div class="error"></div></div>' +
      '<div class="field"><label>Category of Passes</label><input type="text" value="' + esc(cat.name) + '" readonly></div>' +
    '</div></form>',
    '<button class="btn btn-outline" onclick="closeModal()">Cancel</button>' +
    '<button class="btn btn-primary" onclick="$(\'linkForm\').requestSubmit()"><span class="material-symbols-outlined">mail</span>Send Link</button>');
}

function submitSendLink(e, catId, coexId) {
  e.preventDefault();
  clearErrs();
  const first = $('lFirst').value.trim();
  const last = $('lLast').value.trim();
  const email = $('lEmail').value.trim();
  let ok = true;
  if (!first) { setErr('lFirst', 'Required'); ok = false; }
  if (!last) { setErr('lLast', 'Required'); ok = false; }
  if (!email || !EMAIL_RE.test(email)) { setErr('lEmail', 'Enter a valid email'); ok = false; }
  if (!ok) return false;
  S.invites.push({ id: uid('invite'), catId: catId, coexId: coexId || null, firstName: first, lastName: last, email: email, sentAt: nowStr() });
  save(); closeModal();
  toast('E-invitee link sent to ' + email, 'success');
  return false;
}

/* ============================================================
   View Passes modal
   ============================================================ */
function openViewPasses(catId, coexId) {
  const cat = catById(catId);
  const list = S.passes.filter((p) => p.catId === catId && (coexId ? p.coexId === coexId : true));
  const isVeh = cat.kind === 'vehicle';
  const head = isVeh
    ? '<tr><th>Sr.</th><th>Driver</th><th>Vehicle No.</th><th>Vehicle / Fee</th><th>Filled By</th><th>Status</th><th>Created</th></tr>'
    : '<tr><th>Sr.</th><th>Name</th><th>Email / Mobile</th>' + (cat.kind === 'invitee' ? '<th>Event Dates</th>' : cat.kind === 'ceremony' ? '<th>Designation / Invite No.</th>' : '') + '<th>Filled By</th><th>Status</th><th>Created</th></tr>';
  const rows = list.map((p, i) => {
    const by = p.coexId ? esc(coexById(p.coexId).company) : 'Exhibitor';
    const st = passStatusPill(p);
    if (isVeh) {
      return '<tr><td class="num">' + (i + 1) + '</td>' +
        '<td><span class="td-strong">' + esc(p.data.driverName) + '</span><span class="td-sub">' + esc(p.data.driverMobile) + '</span></td>' +
        '<td>' + esc(p.data.vehicleNo) + '</td>' +
        '<td>' + (p.data.seats ? esc(p.data.seats) + ' Seater' : p.data.seater ? esc(p.data.seater) + ' Seater' : 'Car') +
          (p.amount ? ' · ' + bbFmt(p.amount, p.currency || 'INR') : ' · Complimentary') +
          (p.data.dates && p.data.dates.length ? '<span class="td-sub">' + esc(p.data.dates.join(', ')) + '</span>' : '') + '</td>' +
        '<td>' + by + '</td><td>' + st + '</td><td class="num">' + esc(p.createdAt) + '</td></tr>';
    }
    return '<tr><td class="num">' + (i + 1) + '</td>' +
      '<td class="td-strong">' + esc(p.data.firstName + ' ' + p.data.lastName) + '</td>' +
      '<td>' + esc(p.data.email) + '<span class="td-sub">' + esc(p.data.mobile) + '</span></td>' +
      (cat.kind === 'invitee' ? '<td>' + p.data.dates.map((d) => d.split(' ')[0] + ' Feb').join(', ') + '<span class="td-sub">' + passUnits(p) + ' quota (single-day passes)</span></td>' : '') +
      (cat.kind === 'ceremony' ? '<td>' + esc(p.data.designation || '') + '<span class="td-sub">' + (p.inviteNo ? '<a class="btn-link" onclick="openEInvite(\'' + p.id + '\')">' + esc(p.inviteNo) + '</a>' : '—') + '</span></td>' : '') +
      '<td>' + by + '</td><td>' + st + '</td><td class="num">' + esc(p.createdAt) + '</td></tr>';
  }).join('') || '<tr><td colspan="7" style="color:var(--muted)">No passes filled yet.</td></tr>';

  openModal('Passes · ' + esc(cat.name) + (coexId ? ' · ' + esc(coexById(coexId).company) : ''),
    '<div class="tablewrap"><table class="grid">' + head + rows + '</table></div>',
    '<button class="btn btn-outline" onclick="closeModal()">Close</button>', true);
}

/* ============================================================
   VIEW · Passes › Exhibitor Invitee Details
   ============================================================ */
/* ---------------- invitee approval by the exhibitor's nodal officer ---------------- */
function passStatusPill(p) {
  if (p.status === 'pending_approval') return '<span class="pill amber">Pending Approval</span>';
  if (p.status === 'rejected') return '<span class="pill red">Rejected</span>' + (p.remark ? '<span class="td-sub" style="color:var(--red)">' + esc(p.remark) + '</span>' : '');
  if (p.status === 'issued') return '<span class="pill green">' + (p.approvedAt ? 'Approved' : 'Issued') + '</span>' + (p.approvedAt ? '<span class="td-sub">' + esc(p.approvedAt) + '</span>' : '');
  return '<span class="pill amber">Payment Pending</span>';
}
function nodalOfficerName() {
  const pc = (S.profile && S.profile.contacts && S.profile.contacts.primary) || {};
  const nm = [pc.first, pc.last].filter(Boolean).join(' ');
  return nm || 'Nodal Officer';
}
const approvalPasses = (kind) => S.passes.filter((p) => (catById(p.catId) || {}).kind === kind);
const inviteePasses = () => approvalPasses('invitee');
window.__invTab = window.__invTab || 'pending_approval';
window.__cerTab = window.__cerTab || 'pending_approval';
function invDecide(passId, approve, silent) {
  const p = S.passes.find((x) => x.id === passId);
  if (!p || p.status !== 'pending_approval') return false;
  const who = nodalOfficerName() + ' (Nodal Officer)';
  const name = p.data.firstName + ' ' + p.data.lastName;
  const isCer = (catById(p.catId) || {}).kind === 'ceremony';
  const what = isCer ? (catById(p.catId).name) : 'Invitee';
  if (approve) {
    p.status = 'issued'; p.approvedAt = nowStr(); p.approvedBy = who;
    if (isCer) p.inviteNo = cerInviteNo(p);
    if (!S.notifications) S.notifications = [];
    S.notifications.unshift({ id: 'nt_' + Date.now() + '_' + p.id, icon: isCer ? 'celebration' : 'mark_email_read', color: 'var(--green)',
      text: (isCer ? what + ' — ' + name + ' approved, e-invite ' + p.inviteNo : 'Invitee ' + name + ' approved — confirmation with the e-pass') + ' sent to ' + p.data.email + '.', time: nowStr(), read: false });
  } else {
    const remark = prompt('Reason for rejecting ' + name + ' (sent to the submitter):', '');
    if (remark === null) return false;
    p.status = 'rejected'; p.rejectedAt = nowStr(); p.rejectedBy = who; p.remark = remark.trim() || 'Rejected by nodal officer';
  }
  if (!silent) {
    save(); render();
    toast(approve ? name + ' approved — ' + (isCer ? 'e-invite ' + p.inviteNo : 'confirmation e-mail') + ' sent to ' + p.data.email + '.' : name + ' rejected — ' + (isCer ? 'invite' : 'quota') + ' released.', approve ? 'success' : 'error');
  }
  return true;
}
function approveInvitee(id) { invDecide(id, true); }
/* Badge Details listing: approve every pending entry in the current view (invitees + nominations) */
function bqApproveAll() {
  const ids = (window.__bqPendingIds || []).filter((id) => { const p = S.passes.find((x) => x.id === id); return p && p.status === 'pending_approval'; });
  if (!ids.length || !confirm('Approve all ' + ids.length + ' pending entr' + (ids.length === 1 ? 'y' : 'ies') + '? A confirmation e-mail (e-pass / e-invite) goes to each person.')) return;
  ids.forEach((id) => invDecide(id, true, true));
  save(); render();
  toast(ids.length + ' entr' + (ids.length === 1 ? 'y' : 'ies') + ' approved — confirmation e-mails sent.', 'success');
}
function rejectInvitee(id) { invDecide(id, false); }
function approveAllInvitees(kind) {
  kind = kind || 'invitee';
  const what = kind === 'ceremony' ? 'nomination(s)' : 'invitee(s)';
  const ids = approvalPasses(kind).filter((p) => p.status === 'pending_approval').map((p) => p.id);
  if (!ids.length || !confirm('Approve all ' + ids.length + ' pending ' + what + '? A confirmation e-mail goes to each ' + (kind === 'ceremony' ? 'nominee with the e-invite.' : 'invitee.'))) return;
  ids.forEach((id) => invDecide(id, true, true));
  save(); render();
  toast(ids.length + ' ' + what + ' approved — confirmation e-mails sent.', 'success');
}
function inviteeApprovalCard(kind) {
  kind = kind || 'invitee';
  const isCer = kind === 'ceremony';
  const tabKey = isCer ? '__cerTab' : '__invTab';
  const all = approvalPasses(kind);
  const n = (st) => all.filter((p) => p.status === st).length;
  const tab = window[tabKey];
  const list = all.filter((p) => (tab === 'all' ? true : p.status === tab)).slice().reverse();
  const tabBtn = (v, l, c) => '<button class="chip' + (tab === v ? ' on' : '') + '" onclick="window.' + tabKey + '=\'' + v + '\';render()">' + l + ' <b>' + c + '</b></button>';
  const rows = list.map((p, i) =>
    '<tr><td class="num">' + (i + 1) + '</td>' +
    '<td class="td-strong">' + esc((p.data.salutation ? p.data.salutation + ' ' : '') + p.data.firstName + ' ' + p.data.lastName) + (p.data.designation ? '<span class="td-sub">' + esc(p.data.designation) + '</span>' : '') + '</td>' +
    '<td>' + esc(p.data.email) + '<span class="td-sub">' + esc(p.data.mobile) + '</span></td>' +
    (isCer
      ? '<td>' + esc((catById(p.catId) || {}).name || '') + '<span class="td-sub">' + esc((p.data.idType || '') + ' ' + cerMaskId(p.data.idNo)) + '</span></td>'
      : '<td>' + (p.data.dates || []).map((d) => d.split(' ')[0] + ' Feb').join(', ') + '</td>') +
    '<td>' + (p.coexId ? esc(coexById(p.coexId) ? coexById(p.coexId).company : 'Co-exhibitor') + '<span class="td-sub">' + (isCer ? 'co-exhibitor invite' : 'co-exhibitor quota') + '</span>' : 'Exhibitor') + '</td>' +
    '<td class="num">' + esc(p.createdAt) + '</td>' +
    '<td>' + passStatusPill(p) + (p.approvedBy && p.status === 'issued' ? '<span class="td-sub">by ' + esc(p.approvedBy) + '</span>' : '') + '</td>' +
    '<td class="td-actions">' + (p.status === 'pending_approval'
      ? '<button class="btn-link" style="color:var(--green)" onclick="approveInvitee(\'' + p.id + '\')">Approve</button>' +
        '<button class="btn-link danger" onclick="rejectInvitee(\'' + p.id + '\')">Reject</button>'
      : isCer && p.status === 'issued' ? '<button class="btn-link" onclick="openEInvite(\'' + p.id + '\')">E-Invite</button>' : '') + '</td></tr>').join('') ||
    '<tr><td colspan="8" style="color:var(--muted)">' + (tab === 'pending_approval' ? 'No ' + (isCer ? 'nominations' : 'invitee entries') + ' waiting for approval.' : 'No ' + (isCer ? 'nominations' : 'invitee entries') + ' in this view.') + '</td></tr>';
  return '<div class="card section-gap"><div class="card-head-row" style="flex-wrap:wrap;gap:10px">' +
      '<div><h2 class="card-title" style="margin:0">' + (isCer ? 'Nomination Approvals' : 'Invitee Approvals') + '</h2>' +
      '<span class="result-count">Approved by the nodal officer · ' + esc(nodalOfficerName()) + ' — ' + (isCer ? 'the e-invite (non-transferable, photo ID mandatory) goes to the nominee on approval' : 'a confirmation e-mail with the e-pass goes to the invitee on approval') + '</span></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
        '<div class="filter-chips" style="margin:0">' + tabBtn('pending_approval', 'Pending', n('pending_approval')) + tabBtn('issued', 'Approved', n('issued')) + tabBtn('rejected', 'Rejected', n('rejected')) + tabBtn('all', 'All', all.length) + '</div>' +
        (n('pending_approval') ? '<button class="btn btn-primary btn-sm" onclick="approveAllInvitees(\'' + kind + '\')"><span class="material-symbols-outlined" style="font-size:16px">done_all</span>Approve All</button>' : '') +
      '</div></div>' +
    '<div class="tablewrap"><table class="grid"><tr><th>Sr.</th><th>' + (isCer ? 'Nominee' : 'Invitee') + '</th><th>Email / Mobile</th><th>' + (isCer ? 'Invite / Photo ID' : 'Event Dates') + '</th><th>Submitted By</th><th>Submitted</th><th>Status</th><th>Action</th></tr>' + rows + '</table></div></div>';
}

/* ============================================================
   VIEW · Passes › Inaugural Function & Dinner Invites (T&C 9(y))
   ============================================================ */
const CER_ID_TYPES = ['Aadhaar', 'Passport', 'PAN', 'Driving Licence', 'Voter ID'];
const cerMaskId = (v) => { v = String(v || ''); return v.length > 4 ? '••••' + v.slice(-4) : v; };
/* invite number — event-wide unique enough for the prototype: INV/<IN|DN>/<reg no>/<seq> */
function cerInviteNo(p) {
  const pre = p.catId === 'cat_inaug' ? 'IN' : 'DN';
  const seq = S.passes.filter((x) => x.catId === p.catId && x.inviteNo).length + 1;
  return 'AI27/' + pre + '/' + String(EVENT.exhibitorRegNo || 'EX').replace(/[^A-Z0-9]/gi, '').slice(-6) + '/' + String(seq).padStart(3, '0');
}
function openCeremonyForm(catId, coexId, onBehalf) {
  const cat = catById(catId);
  const ev = SB_CER_EVENT[catId === 'cat_inaug' ? 'inaug' : 'dinner'];
  const company = coexId ? coexById(coexId).company : EVENT.exhibitor;
  openModal('Nominate · ' + esc(cat.name) + (coexId ? ' (' + esc(company) + ')' : ''),
    (onBehalf || '') +
    '<div class="note" style="margin-top:0"><b class="title">' + esc(ev.title) + ' — by invitation only</b>' + esc(ev.when) + ' · ' + esc(ev.where) + '. ' +
      'The invite is personal and non-transferable; the nominee must carry the photo ID given below. It is confirmed once the nodal officer approves the nomination.</div>' +
    '<form id="cerForm" onsubmit="return submitCeremony(event, \'' + catId + '\', \'' + (coexId || '') + '\')" novalidate>' +
    '<div class="form-grid">' +
      '<div class="field"><label>Salutation <span class="req">*</span></label><select id="cSal">' + ['Mr.', 'Ms.', 'Mrs.', 'Dr.', 'Shri', 'Smt.', 'Gp Capt', 'Air Cmde', 'AVM', 'Col', 'Brig', 'Gen'].map((x) => '<option>' + x + '</option>').join('') + '</select></div>' +
      '<div class="field"><label>Organisation</label><input type="text" id="cOrg" value="' + esc(company) + '" readonly></div>' +
      '<div class="field"><label>First Name <span class="req">*</span></label><input type="text" id="pFirst"><div class="error"></div></div>' +
      '<div class="field"><label>Last Name <span class="req">*</span></label><input type="text" id="pLast"><div class="error"></div></div>' +
      '<div class="field"><label>Designation <span class="req">*</span></label><input type="text" id="pDesig" placeholder="e.g. CEO & Managing Director"><div class="error"></div></div>' +
      '<div class="field"><label>Nationality <span class="req">*</span></label><select id="cNat"><option>Indian</option><option>Foreign National</option></select></div>' +
      '<div class="field"><label>Email <span class="req">*</span></label><input type="email" id="pEmail"><div class="error"></div></div>' +
      '<div class="field"><label>Mobile <span class="req">*</span></label><input type="tel" id="pMobile" placeholder="10-digit mobile"><div class="error"></div></div>' +
      '<div class="field"><label>Photo ID Type <span class="req">*</span></label><select id="cIdType">' + CER_ID_TYPES.map((x) => '<option>' + x + '</option>').join('') + '</select></div>' +
      '<div class="field"><label>Photo ID Number <span class="req">*</span></label><input type="text" id="cIdNo"><div class="error"></div></div>' +
    '</div></form>',
    '<button class="btn btn-outline" onclick="closeModal()">Cancel</button>' +
    '<button class="btn btn-primary" onclick="$(\'cerForm\').requestSubmit()"><span class="material-symbols-outlined">celebration</span>Submit Nomination</button>');
}
/* shared field check for the nomination form (exhibitor + co-exhibitor portal) */
function cerReadForm() {
  const v = (id) => ($(id) ? $(id).value.trim() : '');
  const d = { salutation: v('cSal'), firstName: v('pFirst'), lastName: v('pLast'), designation: v('pDesig'), nationality: v('cNat'),
    email: v('pEmail'), mobile: v('pMobile'), idType: v('cIdType'), idNo: v('cIdNo').toUpperCase(), organisation: v('cOrg') };
  let ok = true;
  if (!d.firstName) { setErr('pFirst', 'Required'); ok = false; }
  if (!d.lastName) { setErr('pLast', 'Required'); ok = false; }
  if (!d.designation) { setErr('pDesig', 'Required'); ok = false; }
  if (!d.email || !EMAIL_RE.test(d.email)) { setErr('pEmail', 'Enter a valid email'); ok = false; }
  if (!MOBILE_RE.test(d.mobile)) { setErr('pMobile', 'Enter a valid 10-digit mobile number'); ok = false; }
  if (!d.idNo || d.idNo.length < 6) { setErr('cIdNo', 'Enter the photo ID number'); ok = false; }
  else if (d.idType === 'Aadhaar' && !/^\d{12}$/.test(d.idNo.replace(/\s/g, ''))) { setErr('cIdNo', 'Aadhaar is 12 digits'); ok = false; }
  else if (d.idType === 'PAN' && !/^[A-Z]{5}\d{4}[A-Z]$/.test(d.idNo)) { setErr('cIdNo', 'Enter a valid PAN (e.g. ABCDE1234F)'); ok = false; }
  return ok ? d : null;
}
function submitCeremony(e, catId, coexId) {
  e.preventDefault();
  clearErrs();
  coexId = coexId || null;
  const d = cerReadForm();
  if (!d) return false;
  // the same person can hold one inaugural and one dinner invite — not two of the same
  if (S.passes.some((p) => p.catId === catId && passLive(p) && ((p.data.email || '').toLowerCase() === d.email.toLowerCase() || p.data.idNo === d.idNo))) {
    setErr('pEmail', 'This person is already nominated for this invite'); return false;
  }
  if (passContextCheck(catId, coexId) === -1) return false;
  S.passes.push({
    id: uid('pass'), catId: catId, coexId: coexId, data: d,
    status: 'pending_approval', amount: 0, createdAt: nowStr(),
    submittedBy: coexId ? coexById(coexId).company : EVENT.exhibitor,
  });
  save(); closeModal(); render();
  toast(catById(catId).name + ' nomination for ' + d.firstName + ' ' + d.lastName + ' submitted — awaiting nodal officer approval.', 'success');
  return false;
}

/* e-invite card (opens in a new tab, printable) — shared with the co-exhibitor portal */
function cerInviteHtml(p, company) {
  const inaug = p.catId === 'cat_inaug';
  const ev = SB_CER_EVENT[inaug ? 'inaug' : 'dinner'];
  const d = p.data;
  return '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(ev.title) + ' · ' + esc(d.firstName + ' ' + d.lastName) + '</title>' +
    '<style>body{font-family:Georgia,serif;background:#eef1f6;margin:0;padding:30px;color:#1d2433}' +
    '.card{max-width:640px;margin:auto;background:#fff;border:2px solid #b08d3c;border-radius:14px;padding:38px 44px;text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.08)}' +
    '.k{letter-spacing:.25em;font-size:12px;color:#b08d3c;font-family:Arial,sans-serif;font-weight:700}' +
    'h1{margin:10px 0 2px;font-size:30px}h2{margin:0 0 22px;font-weight:normal;font-size:16px;color:#55607a}' +
    '.who{font-size:22px;margin:18px 0 4px}.org{color:#55607a;font-size:15px}' +
    '.box{margin:24px 0;padding:14px;border-top:1px solid #e3d6b3;border-bottom:1px solid #e3d6b3;font-family:Arial,sans-serif;font-size:14px;line-height:1.7}' +
    '.no{font-family:monospace;font-size:15px;letter-spacing:.08em}.fine{font-family:Arial,sans-serif;font-size:11.5px;color:#6b7489;line-height:1.6;text-align:left}' +
    '.btn{margin:18px auto 0;display:block;font:600 13px Arial;padding:9px 18px;border:1px solid #b08d3c;background:#fff;border-radius:8px;cursor:pointer}@media print{.btn{display:none}body{background:#fff}}</style></head><body>' +
    '<div class="card"><div class="k">AERO INDIA 2027 · DEFENCE EXHIBITION ORGANISATION</div>' +
    '<h1>' + esc(ev.title) + '</h1><h2>' + (inaug ? 'Inauguration by invitation only' : 'Networking Dinner hosted by Hon’ble Raksha Mantri') + '</h2>' +
    '<div class="k">CORDIALLY INVITES</div>' +
    '<div class="who">' + esc((d.salutation ? d.salutation + ' ' : '') + d.firstName + ' ' + d.lastName) + '</div>' +
    '<div class="org">' + esc(d.designation || '') + (d.designation ? ' · ' : '') + esc(company) + '</div>' +
    '<div class="box"><b>' + esc(ev.when) + '</b><br>' + esc(ev.where) + '<br>Invite No. <span class="no">' + esc(p.inviteNo || '—') + '</span><br>' +
      'Photo ID: ' + esc(d.idType || '') + ' ' + esc(cerMaskId(d.idNo)) + '</div>' +
    '<div class="fine">• This invite is personal and non-transferable; entry only on production of the photo ID above.<br>' +
      '• Nominated by ' + esc(p.submittedBy || company) + '; approved by ' + esc(p.approvedBy || 'the nodal officer') + (p.approvedAt ? ' on ' + esc(p.approvedAt) : '') + '.<br>' +
      '• Issued under clause 9(y) of the Aero India 2027 Terms &amp; Conditions for exhibitors.</div>' +
    '<button class="btn" onclick="print()">Print / Save as PDF</button></div></body></html>';
}
function cerOpenInvite(p, company) {
  const w = window.open('', '_blank');
  if (!w) { toast('Allow pop-ups to open the e-invite.', 'error'); return; }
  w.document.write(cerInviteHtml(p, company)); w.document.close();
}
function openEInvite(passId) {
  const p = S.passes.find((x) => x.id === passId);
  if (!p || p.status !== 'issued') return;
  cerOpenInvite(p, p.coexId && coexById(p.coexId) ? coexById(p.coexId).company : EVENT.exhibitor);
}

/* T&C 9(y) entitlement breakdown — shown on the Inaugural / Dinner tabs of Badge Details */
function cerEntitlementCard() {
  const e = sbCeremonySync(S);
  const r = e.rates;
  const line = (label, sub, a, b) => '<tr><td><span class="td-strong">' + label + '</span>' + (sub ? '<span class="td-sub">' + sub + '</span>' : '') + '</td><td class="num">' + a + '</td><td class="num">' + b + '</td></tr>';
  return '<div class="card"><div class="card-head-row"><h2 class="card-title">Entitlement — T&amp;C clause 9(y)</h2>' +
      '<span class="result-count">updates automatically with stall allotment, co-exhibitors and sponsorship</span></div>' +
    '<div class="tablewrap"><table class="grid"><tr><th>Basis</th><th>Inaugural</th><th>Dinner</th></tr>' +
    line('Space booked', e.sqm ? e.sqm + ' sq.m → ' + e.blocks + ' block(s) of 50 sq.m × ' + r.inaugPer50 + ' + ' + r.dinnerPer50 : 'No hall / chalet space allotted yet',
      e.blocks * r.inaugPer50, e.blocks * r.dinnerPer50) +
    (e.pods ? line('Startup Zone pod', e.pods + ' pod(s) × ' + r.podInaug + ' + ' + r.podDinner, e.pods * r.podInaug, e.pods * r.podDinner) : '') +
    line('Co-exhibitors / aggregators (complimentary)', e.coex.length ? e.coex.length + ' active compan' + (e.coex.length === 1 ? 'y' : 'ies') + ' × ' + r.coexInaug + ' + ' + r.coexDinner + ' — auto-assigned to each company’s quota' : 'No active separate co-exhibitor / aggregator yet',
      e.coexEnt.inaug, e.coexEnt.dinner) +
    (e.sponsor.names.length ? line('Sponsorship', esc(e.sponsor.names.join(', ')) + ' — additional invites', e.sponsor.inaug, e.sponsor.dinner) : '') +
    '<tr><td class="td-strong">Total entitlement</td><td class="num td-strong">' + e.inaug + '</td><td class="num td-strong">' + e.dinner + '</td></tr>' +
    '</table></div></div>';
}

/* ============================================================
   VIEW · Passes › Vehicle Pass Details — T&C clause 9(r)
   · Car Pass (P-6 parking)  — complimentary: 1 per 50 sq.m booked (pro-rata),
                               parking at P-6 + complimentary shuttle to the Business Zone
   · VIP Car Pass            — paid, one-day validity, access to the Exhibition Area,
                               limited (first come, first served): INR 5,000 / USD 80 + GST
   · Bus Pass (9–18 seater)  — paid, one-day validity: INR 7,000 / USD 150 + GST
   Paid passes have no quota — the fee is paid per vehicle while adding it (no cart).
   ============================================================ */
const VEH_RATE = { cat_vip: { INR: 5000, USD: 80 }, cat_veh12: { INR: 7000, USD: 150 } };
const vehPaidTicket = (c) => c && c.kind === 'vehicle' && !!VEH_RATE[c.id];
function vehQuote(catId, days) {
  const cur = bbCur();
  const rate = VEH_RATE[catId][cur];
  const base = rate * days;
  const gst = Math.round(base * BADGE_GST * 100) / 100;
  return { cur: cur, rate: rate, days: days, base: base, gst: gst, total: Math.round((base + gst) * 100) / 100 };
}
/* keep saved portals in step with clause 9(r): names, the VIP car pass, paid tickets carry no quota */
function vehMigrate(state) {
  const cats = state.categories || [];
  // Support Staff and Contractor Badges are no longer pass categories — drop them with their passes / quotas
  const GONE = ['cat_staff', 'cat_contr'];
  for (let i = cats.length - 1; i >= 0; i--) if (GONE.includes(cats[i].id)) cats.splice(i, 1);
  if (state.passes) state.passes = state.passes.filter((p) => !GONE.includes(p.catId));
  if (state.quotas) state.quotas = state.quotas.filter((q) => !GONE.includes(q.catId));
  // Paid Invitee Pass next to the complimentary invitee category
  if (!cats.some((c) => c.id === 'cat_invitee_paid')) {
    const at = cats.findIndex((c) => c.id === 'cat_invitee');
    cats.splice(at >= 0 ? at + 1 : cats.length, 0, { id: 'cat_invitee_paid', kind: 'invitee', name: 'Paid Invitee Pass', free: 0, paid: 0 });
  }
  const car = cats.find((c) => c.id === 'cat_veh');
  if (car) car.name = 'Car Pass · P-6 Parking';
  if (!cats.some((c) => c.id === 'cat_vip')) {
    const at = cats.findIndex((c) => c.id === 'cat_veh');
    cats.splice(at >= 0 ? at + 1 : cats.length, 0, { id: 'cat_vip', kind: 'vehicle', name: 'VIP Car Pass · Exhibition Area', free: 0, paid: 0 });
  }
  const bus = cats.find((c) => c.id === 'cat_veh12');
  if (bus) { bus.name = 'Bus Pass · 9–18 Seater'; bus.free = 0; bus.paid = 0; }
}

function viewVehicle() {
  const cats = S.categories.filter((c) => c.kind === 'vehicle');
  const freeCats = cats.filter((c) => !vehPaidTicket(c));
  const paidCats = cats.filter(vehPaidTicket);
  const catUsed = (c) => usedByExhibitor(c.id) + sumUnits(S.passes.filter((p) => p.catId === c.id && p.coexId && passLive(p)));
  const sum = (list, f) => list.reduce((a, c) => a + f(c), 0);
  const F = { quota: sum(freeCats, (c) => c.free), used: sum(freeCats, catUsed) };
  F.bal = F.quota - F.used;
  const P = paidPassStats(paidCats.map((c) => c.id));
  const bookedSqm = (S.stalls || []).reduce((a, s) => a + Number(s.area || s.sqm || 0), 0);
  const sel = cats.some((c) => c.id === window.__vhCat) ? window.__vhCat : '';
  const selCat = sel ? catById(sel) : null;
  const cur = bbCur();
  const fee = (c) => bbFmt(VEH_RATE[c.id][cur], cur) + ' + 18% GST per day';
  const setCat = (id) => 'window.__vhCat=\'' + id + '\';render()';

  const stat = (cls, icon, label, val, sub) => '<div class="bd-stat ' + cls + '"><span class="material-symbols-outlined">' + icon + '</span>' +
    '<div><small>' + label + '</small><b>' + val + '</b>' + (sub ? '<em>' + sub + '</em>' : '') + '</div></div>';
  const summary = '<div class="bd-stats">' +
    stat('free', 'local_parking', 'Complimentary Car Passes', F.quota, bookedSqm ? '1 per 50 sq.m · ' + bookedSqm.toLocaleString('en-IN') + ' sq.m booked' : 'Released on stall allotment') +
    stat('used', 'directions_car', 'Issued', F.used, 'against complimentary quota') +
    stat('bal', 'confirmation_number', 'Balance', F.bal, 'complimentary car passes left') +
    stat('paid', 'payments', 'Paid Passes', P.n, P.n ? bbFmt(P.amount, cur) + ' paid · incl. GST' : 'VIP car & bus — paid per vehicle') +
  '</div>';

  const tab = (id, label, count, tag) => '<button class="bd-tab' + (sel === id ? ' on' : '') + '" onclick="' + setCat(id) + '">' +
    '<span class="bd-tab-l">' + esc(label) + (tag || '') + '</span><span class="bd-tab-n">' + count + '</span></button>';
  const tabs = '<div class="bd-tabs" role="tablist">' +
    tab('', 'All Vehicle Passes', (F.used + P.n) + ' issued') +
    cats.map((c) => vehPaidTicket(c)
      ? tab(c.id, c.name, paidPassStats([c.id]).n + ' paid', '<span class="bd-tag paid">Paid</span>')
      : tab(c.id, c.name, catUsed(c) + ' / ' + c.free)).join('') +
  '</div>';

  const btn = (icon, label, fn, cls) => '<button class="btn ' + (cls || 'btn-outline') + ' btn-sm" onclick="' + fn + '"><span class="material-symbols-outlined" style="font-size:16px">' + icon + '</span>' + label + '</button>';
  const ico = (icon, title, fn, cls) => '<button class="bd-ico' + (cls ? ' ' + cls : '') + '" title="' + title + '" aria-label="' + title + '" onclick="' + fn + '"><span class="material-symbols-outlined">' + icon + '</span></button>';
  const box = (k, v, cls) => '<div class="bd-q' + (cls ? ' ' + cls : '') + '"><small>' + k + '</small><b>' + v + '</b></div>';
  const vipCat = paidCats.find((c) => c.id === 'cat_vip');
  let panel;
  if (selCat && vehPaidTicket(selCat)) {
    const c = selCat;
    const s = paidPassStats([c.id]);
    const isVip = c.id === 'cat_vip';
    panel = '<div class="bd-panel">' +
      '<div class="bd-qrow three">' + box('Paid passes', s.n) + box('Amount paid (incl. GST)', bbFmt(s.amount, cur)) + box('Fee', fee(c)) + '</div>' +
      '<div class="bd-paidnote"><span class="material-symbols-outlined">' + (isVip ? 'stars' : 'airport_shuttle') + '</span>' +
        (isVip ? 'VIP car passes give access to the Exhibition Area. One-day validity, limited — first come, first served. Pay per vehicle while adding it.'
          : 'Passes for 09–18 seater buses. One-day validity. Pay per vehicle while adding it.') + ' (T&amp;C 9(r))</div>' +
      '<div class="bd-panel-f"><span class="result-count">' + s.n + ' paid pass' + (s.n === 1 ? '' : 'es') + ' issued</span>' +
        '<div class="bd-actbar">' + btn('add', 'Add Vehicle · Pay ' + bbFmt(vehQuote(c.id, 1).total, cur) + '/day', 'openVehicleForm(\'' + c.id + '\', null)', 'btn-primary') +
          btn('list', 'View Passes', 'openViewPasses(\'' + c.id + '\', null)') + '</div></div></div>';
  } else if (selCat) {
    const c = selCat;
    const used = catUsed(c);
    const bal = c.free - used;
    const pct = c.free ? Math.min(100, Math.round((used / c.free) * 100)) : 0;
    panel = '<div class="bd-panel">' +
      '<div class="bd-qrow three">' + box('Complimentary quota', c.free) + box('Issued', used) + box('Balance', bal, 'bal' + (bal <= 0 && c.free ? ' zero' : '')) + '</div>' +
      '<div class="bd-prog big" title="' + used + ' of ' + c.free + ' issued"><i style="width:' + pct + '%"></i></div>' +
      '<div class="bd-panel-f"><span class="result-count">Parking at P-6, Air Force Station Yelahanka (domestic area) with complimentary shuttle to the Business Zone' +
          (bal <= 0 && c.free && vipCat ? ' · quota used up — add a <a href="javascript:void 0" onclick="' + setCat(vipCat.id) + '">' + esc(vipCat.name) + '</a> (paid)' : '') + '</span>' +
        '<div class="bd-actbar">' +
          (bal > 0 ? btn('add', 'Add Vehicle', 'openVehicleForm(\'' + c.id + '\', null)', 'btn-primary') : '') +
          btn('list', 'View Passes', 'openViewPasses(\'' + c.id + '\', null)') +
          btn('group_add', 'Co-Exhibitor / Aggregator', 'location.hash=\'#/passes/vehicle/coex/' + c.id + '\'') +
        '</div></div></div>';
  } else {
    const dash = '<span class="bd-dash">—</span>';
    const row = (c) => {
      if (vehPaidTicket(c)) {
        const s = paidPassStats([c.id]);
        return '<tr class="bd-row" onclick="' + setCat(c.id) + '" title="Open ' + esc(c.name) + '">' +
          '<td><b>' + esc(c.name) + '</b><span class="bd-tag paid">Paid · 1 day</span><span class="td-sub">' + fee(c) + '</span></td>' +
          '<td class="num">' + dash + '</td><td class="num">' + s.n + '</td><td>' + (s.n ? '<span class="td-sub" style="margin:0">' + bbFmt(s.amount, cur) + ' paid</span>' : '') + '</td>' +
          '<td class="num"><span class="bd-nolimit">' + (c.id === 'cat_vip' ? 'Limited · FCFS' : 'No limit') + '</span></td>' +
          '<td onclick="event.stopPropagation()"><div class="bd-icos">' +
            ico('add', 'Add vehicle — pay ' + bbFmt(vehQuote(c.id, 1).total, cur) + ' per day', 'openVehicleForm(\'' + c.id + '\', null)', 'pri') +
            ico('list', 'View passes', 'openViewPasses(\'' + c.id + '\', null)') +
          '</div></td></tr>';
      }
      const used = catUsed(c);
      const bal = c.free - used;
      const pct = c.free ? Math.min(100, Math.round((used / c.free) * 100)) : 0;
      return '<tr class="bd-row" onclick="' + setCat(c.id) + '" title="Open ' + esc(c.name) + '">' +
        '<td><b>' + esc(c.name) + '</b><span class="bd-tag free">Complimentary</span><span class="td-sub">1 per 50 sq.m booked · shuttle to Business Zone</span></td>' +
        '<td class="num">' + c.free + '</td><td class="num">' + used + '</td>' +
        '<td style="width:18%"><div class="bd-prog" title="' + pct + '% issued"><i style="width:' + pct + '%"></i></div></td>' +
        '<td class="num"><span class="bd-bal' + (bal <= 0 && c.free ? ' zero' : '') + '">' + bal + '</span></td>' +
        '<td onclick="event.stopPropagation()"><div class="bd-icos">' +
          (bal > 0 ? ico('add', 'Add vehicle', 'openVehicleForm(\'' + c.id + '\', null)', 'pri') : ico('add', 'Quota used up', 'void 0', 'off')) +
          ico('list', 'View passes', 'openViewPasses(\'' + c.id + '\', null)') +
          ico('group_add', 'Co-exhibitor / aggregator quota', 'location.hash=\'#/passes/vehicle/coex/' + c.id + '\'') +
        '</div></td></tr>';
    };
    panel = '<div class="bd-panel"><div class="tablewrap"><table class="grid bd-qtable">' +
      '<tr><th>Pass</th><th class="num">Quota</th><th class="num">Issued</th><th>Usage</th><th class="num">Balance</th><th>Actions</th></tr>' +
      freeCats.map(row).join('') + paidCats.map(row).join('') +
    '</table></div>' +
    '<p class="bd-note"><span class="material-symbols-outlined">gavel</span>T&amp;C clause 9(r): exhibitors booking up to 50 sq.m get 1 car pass for P-6 parking, pro-rata for every additional 50 sq.m. ' +
      'Only VIP car passes (paid, one-day, limited) can enter the Exhibition Area; 09–18 seater buses need a paid bus pass. Prices exclude GST.</p></div>';
  }

  /* ---- vehicles listing ---- */
  let list = S.passes.filter((p) => cats.some((c) => c.id === p.catId));
  if (sel) list = list.filter((p) => p.catId === sel);
  const rows = list.map((p) => {
    const c = catById(p.catId) || {};
    const paid = p.amount > 0 || vehPaidTicket(c);
    const days = (p.data.dates && p.data.dates.length) ? p.data.dates.join(', ') : 'All event days';
    return '<tr>' +
      '<td><span class="td-strong">' + esc(p.data.driverName || '') + '</span><span class="td-sub">' + esc(p.data.driverMobile || '') + '</span></td>' +
      '<td><b>' + esc(p.data.vehicleNo || '') + '</b>' + (p.data.seats ? '<span class="td-sub">' + esc(p.data.seats) + ' seater</span>' : '') + '</td>' +
      '<td>' + esc(c.name || '') + '<span class="td-sub" style="font-style:italic">' + esc(p.coexId && coexById(p.coexId) ? coexById(p.coexId).company : EVENT.exhibitor) + '</span></td>' +
      '<td><span class="bd-tag ' + (paid ? 'paid' : 'free') + '" style="margin:0">' + (paid ? 'Paid' : 'Complimentary') + '</span>' +
        (p.amount ? '<span class="td-sub">' + bbFmt(p.amount, p.currency || cur) + (p.orderNo ? ' · ' + esc(p.orderNo) : '') + '</span>' : '') + '</td>' +
      '<td>' + esc(days) + '</td>' +
      '<td>' + passStatusPill(p) + '</td>' +
      '<td style="white-space:nowrap">' + esc(p.createdAt || '') + '</td></tr>';
  }).join('') || '<tr><td colspan="7"><div class="empty" style="padding:26px 10px"><span class="material-symbols-outlined">directions_car</span>' +
    '<h3>No vehicle passes yet</h3><p>Add a vehicle against your complimentary car passes, or as a paid VIP car / bus pass.</p></div></td></tr>';
  const listing = '<div class="card section-gap"><div class="card-head-row" style="margin-bottom:10px"><div><h2 class="card-title" style="margin:0">Vehicle Passes</h2>' +
      '<span class="result-count">' + (selCat ? esc(selCat.name) : 'All vehicle passes') + ' · ' + list.length + ' vehicle' + (list.length === 1 ? '' : 's') + '</span></div></div>' +
    '<div class="tablewrap"><table class="grid"><tr><th>Driver</th><th>Vehicle No.</th><th>Pass</th><th>Pass Type</th><th>Valid On</th><th>Status</th><th>Created</th></tr>' + rows + '</table></div></div>';

  return '<h1 class="page-title">Vehicle Pass Details</h1>' +
    '<p class="page-sub">Complimentary car passes come with your booked space (T&amp;C 9(r)). VIP car and bus passes are paid per vehicle, per day.</p>' +
    summary + '<div class="card bd-quota">' + tabs + panel + '</div>' + listing + footerTools();
}

/* ----- Vehicle pass application form ----- */
function openVehicleForm(catId, coexId) {
  const cat = catById(catId);
  if (passContextCheck(catId, coexId) === -1) return;
  const paid = vehPaidTicket(cat) && !coexId;
  const isBus = catId === 'cat_veh12';
  const cur = bbCur();
  const head = paid
    ? '<div class="note amber" style="margin-top:0"><b class="title">Paid pass · one-day validity</b>' +
        bbFmt(VEH_RATE[catId][cur], cur) + ' + 18% GST per day (T&amp;C 9(r)). Select the day(s) below — the pass is issued as soon as the payment goes through.' +
        (catId === 'cat_vip' ? ' VIP car passes are limited and given on a first come, first served basis.' : '') + '</div>'
    : '<div class="note green" style="margin-top:0"><b class="title">Complimentary car pass</b>Uses one pass from your complimentary quota — parking at P-6 with shuttle to the Business Zone. No payment needed.</div>';
  const onBehalf = coexId ? '<div class="note" style="margin-top:0"><b class="title">On behalf of ' + esc(coexById(coexId).company) + '</b>This pass uses the quota assigned to this company.</div>' : '';
  const dayPick = paid
    ? '<div class="field full"><label>Valid on <span class="req">*</span></label><div class="checks">' +
        EVENT.eventDays.map((d, i) => '<label class="check-item" id="vdChk' + i + '" onclick="vehDayToggle(' + i + ')"><input type="checkbox" id="vd' + i + '" value="' + d + '">' + d + '</label>').join('') +
      '</div><div class="error" id="vdErr" style="display:none;color:var(--red);font-size:0.75rem;font-weight:600;margin-top:4px">Select at least one day</div></div>' +
      '<div class="field full"><label>Payment</label><div class="bd-buy-sum" id="vehSum" style="margin-top:0"></div></div>' +
      '<div class="field"><label>Payment method</label><select id="vPayMethod"><option>Card</option><option>UPI</option><option>Net Banking</option></select></div>'
    : '';
  const seats = isBus
    ? '<div class="field"><label>Seating capacity <span class="req">*</span></label><select id="vSeats">' +
        Array.from({ length: 10 }, (_, k) => 9 + k).map((n) => '<option value="' + n + '">' + n + ' seater</option>').join('') + '</select></div>'
    : '';

  openModal('Add Vehicle · ' + esc(cat.name),
    onBehalf + head +
    '<form id="vehForm" onsubmit="return submitVehicle(event, \'' + catId + '\', \'' + (coexId || '') + '\')" novalidate>' +
    '<div class="form-grid">' +
      '<div class="field"><label>Driver Name <span class="req">*</span></label><input type="text" id="vName"><div class="error"></div></div>' +
      '<div class="field"><label>Driver Mobile <span class="req">*</span></label><input type="tel" id="vMobile" placeholder="10-digit mobile"><div class="error"></div></div>' +
      '<div class="field"><label>Vehicle No. <span class="req">*</span></label><input type="text" id="vVehNo" placeholder="e.g. KA 01 AB 1234"><div class="error"></div></div>' +
      '<div class="field"><label>Email <span class="req">*</span></label><input type="email" id="vEmail"><div class="error"></div></div>' +
      '<div class="field"><label>Driver Licence Number <span class="req">*</span></label><input type="text" id="vDlNo"><div class="error"></div></div>' +
      '<div class="field"><label>Company Name</label><input type="text" id="vCompany" value="' + esc(coexId ? coexById(coexId).company : EVENT.exhibitor) + '" readonly></div>' +
      seats +
      '<div class="field"><label>Upload Driving Licence <span class="req">*</span></label><input type="file" id="vDlFile" accept="image/*,.pdf"><div class="error"></div></div>' +
      '<div class="field"><label>Upload Delivery Challan Photo <span class="req">*</span></label><input type="file" id="vChallan" accept="image/*,.pdf"><div class="error"></div></div>' +
      dayPick +
    '</div></form>',
    '<button class="btn btn-outline" onclick="closeModal()">Cancel</button>' +
    '<button class="btn btn-primary" id="vehSubmit" onclick="$(\'vehForm\').requestSubmit()"><span class="material-symbols-outlined">' + (paid ? 'payments' : 'check') + '</span>' +
      (paid ? 'Pay &amp; Issue Pass' : 'Issue Complimentary Pass') + '</button>');
  if (paid) vehCalc(catId);
}
function vehDays() { return EVENT.eventDays.filter((d, i) => $('vd' + i) && $('vd' + i).checked); }
function vehDayToggle(i) {
  setTimeout(() => {
    $('vdChk' + i).classList.toggle('selected', $('vd' + i).checked);
    const form = $('vehForm');
    const m = form && form.getAttribute('onsubmit').match(/'(cat_[a-z0-9]+)'/);
    if (m) vehCalc(m[1]);
  }, 0);
}
function vehCalc(catId) {
  const n = vehDays().length;
  const q = vehQuote(catId, Math.max(1, n));
  const el = $('vehSum');
  if (el) el.innerHTML =
    '<div><span>' + bbFmt(q.rate, q.cur) + ' × ' + n + ' day' + (n === 1 ? '' : 's') + '</span><b>' + (n ? bbFmt(q.base, q.cur) : '—') + '</b></div>' +
    '<div><span>GST (18%)</span><b>' + (n ? bbFmt(q.gst, q.cur) : '—') + '</b></div>' +
    '<div class="tot"><span>Pay now</span><b>' + (n ? bbFmt(q.total, q.cur) : 'Select day(s)') + '</b></div>';
  const b = $('vehSubmit');
  if (b) b.innerHTML = '<span class="material-symbols-outlined">payments</span>' + (n ? 'Pay ' + bbFmt(q.total, q.cur) + ' &amp; Issue Pass' : 'Pay &amp; Issue Pass');
}

function submitVehicle(e, catId, coexId) {
  e.preventDefault();
  clearErrs();
  coexId = coexId || null;
  const cat = catById(catId);
  const paid = vehPaidTicket(cat) && !coexId;
  const name = $('vName').value.trim();
  const mobile = $('vMobile').value.trim();
  const vehNo = $('vVehNo').value.trim();
  const email = $('vEmail').value.trim();
  const dlNo = $('vDlNo').value.trim();
  const dlFile = $('vDlFile').files[0];
  const challan = $('vChallan').files[0];
  const days = paid ? vehDays() : [];
  let ok = true;
  if (!name) { setErr('vName', 'Required'); ok = false; }
  if (!MOBILE_RE.test(mobile)) { setErr('vMobile', 'Enter a valid 10-digit mobile number'); ok = false; }
  if (!vehNo) { setErr('vVehNo', 'Required'); ok = false; }
  else if (!VEHNO_RE.test(vehNo)) { setErr('vVehNo', 'Enter a valid vehicle number (e.g. KA 01 AB 1234)'); ok = false; }
  if (!email || !EMAIL_RE.test(email)) { setErr('vEmail', 'Enter a valid email'); ok = false; }
  if (!dlNo) { setErr('vDlNo', 'Required'); ok = false; }
  if (!dlFile) { setErr('vDlFile', 'Upload the driving licence'); ok = false; }
  if (!challan) { setErr('vChallan', 'Upload the delivery challan photo'); ok = false; }
  if (paid && !days.length) { $('vdErr').style.display = 'block'; ok = false; }
  if (!ok) return false;
  if (passContextCheck(catId, coexId) === -1) return false;

  const passId = uid('pass');
  const pass = {
    id: passId, catId: catId, coexId: coexId,
    data: {
      driverName: name, driverMobile: mobile, vehicleNo: vehNo.toUpperCase(), email: email,
      dlNumber: dlNo, dlFile: dlFile.name, challanFile: challan.name, company: $('vCompany').value,
      seats: $('vSeats') ? $('vSeats').value : '', dates: days,
    },
    status: 'issued', amount: 0, createdAt: nowStr(),
  };
  let msg = 'Complimentary car pass issued for ' + vehNo.toUpperCase();
  if (paid) {
    // paid per vehicle — collected right here, no cart
    const q = vehQuote(catId, days.length);
    if (!S.orders) S.orders = [];
    if (!S.seq.order) S.seq.order = 0;
    const order = {
      id: uid('order'), orderNo: sbNextOrderNo(S), type: 'vehicle',
      label: cat.name + ' — ' + vehNo.toUpperCase(), sub: days.join(', ') + ' · ' + bbFmt(q.rate, q.cur) + '/day + 18% GST', refId: passId,
      amount: q.total, currency: q.cur, status: 'success', method: $('vPayMethod') ? $('vPayMethod').value : 'Card', mode: 'online',
      paidAt: nowStr(), paidAtIso: new Date().toISOString(), payer: EVENT.exhibitor,
    };
    S.orders.push(order);
    Object.assign(pass, { amount: q.total, currency: q.cur, orderNo: order.orderNo });
    msg = 'Payment of ' + bbFmt(q.total, q.cur) + ' received (' + order.orderNo + ') — ' + cat.name + ' issued for ' + vehNo.toUpperCase();
  }
  S.passes.push(pass);
  save(); closeModal(); render();
  toast(msg, 'success');
  return false;
}

/* ============================================================
   Cart & payment (simulated gateway)
   ============================================================ */
function updateCartBadge() {
  const n = S.cart.length;
  const b = $('cartCount');
  b.style.display = n ? 'flex' : 'none';
  b.textContent = n;
}

function openCart() {
  closeCart();
  const fmtItem = (i) => i.currency === 'USD' ? '$' + Number(i.amount).toLocaleString('en-US') : money(i.amount);
  const spaceItems = S.cart.filter((i) => i.type === 'space');
  const otherItems = S.cart.filter((i) => i.type !== 'space');
  /* stall applications — one card per stall, linking to its application page */
  const spaceCard = (i) => {
    const r = typeof sbRes === 'function' ? sbRes(i.refId) : null;
    if (!r) return '';
    const s = r.stalls[0];
    const left = sbpDaysLeft(r.holdUntil);
    return '<div class="cart-card" onclick="closeCart();location.hash=\'#/space-booking/application/' + r.id + '\'">' +
      '<div class="cc-top"><span class="cc-ic"><span class="material-symbols-outlined">storefront</span></span>' +
        '<div class="cc-main"><b>' + esc(s.name) + ' · ' + esc(sbZoneLabel(s.hall)) + '</b><small>' + esc(sbSchemeLabel(s.scheme)) + ' · ' + s.sqm + ' sq.m' + (s.mezzSqm ? ' + ' + s.mezzSqm + ' mezz.' : '') + ' · Application ' + esc(r.no) + '</small></div>' +
        '<span class="cc-amt">' + sbpFmt(i.amount, r.pricing.currency) + '</span></div>' +
      '<div class="cc-foot"><span><span class="material-symbols-outlined">timer</span>Valid till ' + sbpDate(r.holdUntil) + ' · ' + (left <= 0 ? 'expires today' : left + ' day' + (left === 1 ? '' : 's') + ' left') + '</span>' +
        '<span class="cc-links" onclick="event.stopPropagation()"><button class="btn-link" onclick="closeCart();location.hash=\'#/space-booking/application/' + r.id + '\'">View &amp; pay</button>' +
        '<button class="btn-link danger" onclick="removeCartItem(\'' + i.id + '\')">Remove</button></span></div></div>';
  };
  const otherCard = (i) =>
    '<div class="cart-card plain"><div class="cc-top"><span class="cc-ic"><span class="material-symbols-outlined">' + ({ coex_reg: 'group_add', vehicle: 'directions_car', aircraft_reg: 'flight' }[i.type] || 'receipt_long') + '</span></span>' +
      '<div class="cc-main"><b>' + esc(i.label) + '</b><small>' + esc(i.sub) + '</small></div><span class="cc-amt">' + fmtItem(i) + '</span></div>' +
      '<div class="cc-foot"><span></span><span class="cc-links"><button class="btn-link danger" onclick="removeCartItem(\'' + i.id + '\')">Remove</button></span></div></div>';
  const items = (spaceItems.length
      ? '<div class="cart-sec"><h4>Stall Applications <b>' + spaceItems.length + '</b></h4>' +
        '<p>Each stall is a separate application with its own proforma invoice. Pay all below in one go, or open an application to pay it individually, offline or online.</p>' +
        spaceItems.map(spaceCard).join('') + '</div>' : '') +
    (otherItems.length
      ? '<div class="cart-sec"><h4>Other Items <b>' + otherItems.length + '</b></h4>' + otherItems.map(otherCard).join('') + '</div>' : '') ||
    '<div class="empty" style="padding:30px 10px"><span class="material-symbols-outlined">shopping_cart</span><h3>Cart is empty</h3><p style="font-size:0.8rem">Stalls you reserve from Book Space and other paid items appear here.</p></div>';
  const totalInr = S.cart.filter((i) => i.currency !== 'USD').reduce((a, i) => a + i.amount, 0);
  const totalUsd = S.cart.filter((i) => i.currency === 'USD').reduce((a, i) => a + i.amount, 0);
  const totalStr = [totalInr ? money(totalInr) : '', totalUsd ? '$' + totalUsd.toLocaleString('en-US') : '']
    .filter(Boolean).join(' + ') || money(0);

  const wrap = document.createElement('div');
  wrap.id = 'cartWrap';
  wrap.innerHTML =
    '<div class="drawer-overlay" onclick="closeCart()"></div>' +
    '<div class="drawer cart"><div class="drawer-head"><div><h3>Cart</h3><small style="color:var(--muted);font-size:0.76rem">' + esc(EVENT.exhibitor) + ' · ' + S.cart.length + ' item' + (S.cart.length === 1 ? '' : 's') + '</small></div>' +
    '<button class="modal-close" onclick="closeCart()"><span class="material-symbols-outlined">close</span></button></div>' +
    '<div class="drawer-body">' + items + '</div>' +
    '<div class="drawer-foot"><div class="cart-total"><span>Total payable <small style="font-weight:600;color:var(--muted)">incl. GST</small></span><span class="money">' + totalStr + '</span></div>' +
    '<button class="btn btn-primary" style="width:100%;justify-content:center" ' + (S.cart.length ? '' : 'disabled') + ' onclick="payCart()">' +
    '<span class="material-symbols-outlined">lock</span>Pay All Online · ' + totalStr + '</button>' +
    '<p style="font-size:0.72rem;color:var(--muted);text-align:center;margin:8px 0 0">Demo checkout — integrate your payment gateway here.</p></div></div>';
  document.body.appendChild(wrap);
}
function closeCart() { const c = $('cartWrap'); if (c) c.remove(); }

function removeCartItem(id) {
  const item = S.cart.find((i) => i.id === id);
  if (item.type === 'coex_reg') {
    toast('Registration fee can’t be removed while the co-exhibitor exists. Delete the co-exhibitor instead.', 'error');
    return;
  }
  if (item.type === 'aircraft_reg') {
    toast('Registration fee can’t be removed while the aircraft exists. Delete the aircraft instead.', 'error');
    return;
  }
  if (item.type === 'space') {
    // removing a stall reservation releases the stalls (handled in spacebooking.js)
    if (typeof sbCancelReservation === 'function' && sbCancelReservation(item.refId)) { openCart(); render(); }
    return;
  }
  // vehicle: drop the pending pass too
  S.passes = S.passes.filter((p) => p.id !== item.refId);
  S.cart = S.cart.filter((i) => i.id !== id);
  save(); openCart(); render();
  toast('Removed from cart', 'success');
}

function payCart() {
  const paidCoex = [];
  if (!S.orders) S.orders = [];
  if (!S.seq.order) S.seq.order = 0;
  S.cart.forEach((i) => {
    // Payment ledger record (Orders page reads this)
    const order = {
      id: uid('order'),
      orderNo: sbNextOrderNo(S), // one series across every company
      type: i.type, label: i.label, sub: i.sub || '', refId: i.refId,
      amount: i.amount, currency: i.currency || 'INR',
      status: 'success', method: 'Card', mode: 'online',
      paidAt: nowStr(), paidAtIso: new Date().toISOString(),
      payer: EVENT.exhibitor,
    };
    if (i.type === 'coex_reg') {
      const c = coexById(i.refId);
      if (c) { c.status = 'active'; paidCoex.push(c); }
    } else if (i.type === 'vehicle') {
      const p = S.passes.find((x) => x.id === i.refId);
      if (p) p.status = 'issued';
    } else if (i.type === 'aircraft_reg') {
      const a = (S.aircraft || []).find((x) => x.id === i.refId);
      if (a) { a.status = 'registered'; a.paidAt = nowStr(); }
    } else if (i.type === 'space' && typeof sbOnlinePaid === 'function') {
      sbOnlinePaid(i.refId, order); // 100% paid online → reservation confirmed
    }
    S.orders.push(order);
  });
  S.cart = [];
  save(); closeCart(); render();
  toast('Payment successful!', 'success');
  paidCoex.forEach((c) => {
    setTimeout(() => toast('Welcome email with login credentials sent to ' + c.email + ' (' + c.company + ')', 'success'), 500);
  });
}

/* ============================================================
   Shared footer + boot
   ============================================================ */
function footerTools() {
  return '<div class="footer-tools"><button onclick="resetDemo()">Reset demo data</button></div>';
}

/* ============================================================
   VIEW · Exhibitor Dashboard — quick access to every module
   ============================================================ */
function viewExhibitorDashboard() {
  const aircraft = S.aircraft || [];
  const paidInr = S.orders.filter((o) => o.currency !== 'USD').reduce((a, o) => a + Number(o.amount || 0), 0);
  const quotaTotal = S.categories.filter((c) => c.kind !== 'ceremony').reduce((a, c) => a + catTotal(c), 0);
  const passesUsed = S.passes.filter((p) => (catById(p.catId) || {}).kind !== 'ceremony').length;
  const coexPending = S.coexhibitors.filter((c) => c.status === 'payment_pending').length;
  const aggPending = aggregators().filter((c) => c.status === 'pending_approval').length;
  const aggRejected = aggregators().filter((c) => c.status === 'rejected').length;
  const acftDrafts = aircraft.filter((a) => a.status === 'draft').length;
  const acftUnpaid = aircraft.filter((a) => a.status === 'approved' && a.price != null).length;

  /* --- Aero Space hero — gradient banner with boarding-pass style
     stall tickets; friendly amber hero when nothing is booked yet --- */
  const totalSqm = S.stalls.reduce((a, st) => a + st.area, 0);
  const stallTickets = S.stalls.map((st) =>
    '<div class="stall-ticket">' +
      '<span class="sicon"><span class="material-symbols-outlined">storefront</span></span>' +
      '<div><div class="sno">' + esc(st.stall) + '</div>' +
      '<div class="smeta">' + esc(st.hall) + ' · ' + st.area + ' SQM' + (st.mezzSqm ? ' + ' + st.mezzSqm + ' MEZZ' : '') + '</div></div>' +
    '</div>').join('');
  const spaceCard = S.stalls.length
    ? '<div class="hero-space">' +
        '<span class="material-symbols-outlined watermark">flight_takeoff</span>' +
        '<div class="hero-flex"><div style="flex:1;min-width:260px">' +
          '<span class="hero-eyebrow"><span class="material-symbols-outlined" style="font-size:13px">verified</span>Aero Space · Booking Confirmed</span>' +
          '<h2>' + esc(EVENT.exhibitor) + '</h2>' +
          '<div class="stall-tickets">' + stallTickets + '</div>' +
          '<div class="hero-stats">' +
            '<div class="hero-stat"><b>' + S.stalls.length + '</b><span>Stalls Booked</span></div>' +
            '<div class="hero-stat"><b>' + totalSqm + ' <small style="font-size:0.75rem;font-weight:700">SQM</small></b><span>Total Area</span></div>' +
            (S.stalls.some((st) => st.mezzSqm) ? '<div class="hero-stat"><b>' + S.stalls.reduce((a, st) => a + Number(st.mezzSqm || 0), 0) + ' <small style="font-size:0.75rem;font-weight:700">SQM</small></b><span>Mezzanine</span></div>' : '') +
          '</div>' +
        '</div>' +
        '<div class="hero-actions">' +
          '<a class="btn-hero" href="#/space-requirement"><span class="material-symbols-outlined" style="font-size:17px">design_services</span>Space Requirement</a>' +
          '<a class="btn-hero btn-hero-ghost" href="#/exhibition-forms"><span class="material-symbols-outlined" style="font-size:17px">assignment</span>Exhibition Forms</a>' +
        '</div></div></div>'
    : '<div class="hero-space amber">' +
        '<span class="material-symbols-outlined watermark">flight</span>' +
        '<div class="hero-flex"><div style="flex:1;min-width:260px">' +
          '<span class="hero-eyebrow"><span class="material-symbols-outlined" style="font-size:13px">hourglass_top</span>Aero Space · Booking Pending</span>' +
          '<h2>' + esc(EVENT.exhibitor) + '</h2>' +
          '<p style="margin:10px 0 0;font-size:0.86rem;color:#FBE9C8;max-width:520px">Your space booking is not confirmed yet. Reserve stalls from Book Space and pay 100% within 21 days — confirmed stalls will appear here.</p>' +
        '</div>' +
        '<div class="hero-actions">' +
          '<a class="btn-hero" href="#/space-requirement"><span class="material-symbols-outlined" style="font-size:17px">design_services</span>Submit Requirement</a>' +
        '</div></div></div>';

  /* --- Pending actions (only what actually needs attention) --- */
  const actions = [];
  const invPending = inviteePasses().filter((p) => p.status === 'pending_approval').length;
  const cerPending = approvalPasses('ceremony').filter((p) => p.status === 'pending_approval').length;
  if (cerPending) actions.push({
    icon: 'celebration', title: cerPending + ' inaugural / dinner nomination' + (cerPending === 1 ? '' : 's') + ' awaiting nodal officer approval',
    sub: 'Approve to confirm the nominee and issue the e-invite, or reject to release the invite.',
    btn: '<a class="btn btn-primary btn-sm" href="#/passes/ceremony" onclick="window.__cerTab=\'pending_approval\'">Review</a>',
  });
  if (invPending) actions.push({
    icon: 'how_to_reg', title: invPending + ' invitee entr' + (invPending === 1 ? 'y' : 'ies') + ' awaiting nodal officer approval',
    sub: 'Approve to confirm the invitee and send the e-pass confirmation, or reject to release the quota.',
    btn: '<a class="btn btn-primary btn-sm" href="#/passes/invitee" onclick="window.__invTab=\'pending_approval\'">Review</a>',
  });
  ((S.spaceBooking && S.spaceBooking.reservations) || []).forEach((r) => {
    if (r.status === 'reserved') {
      const left = sbpDaysLeft(r.holdUntil);
      actions.push({
        icon: 'timer', title: 'Stall ' + r.stalls[0].name + ' — application ' + r.no + ' valid till ' + sbpDate(r.holdUntil) + (left <= 0 ? ' (expires today)' : ' (' + left + ' day' + (left === 1 ? '' : 's') + ' left)'),
        sub: 'Pay ' + sbpFmt(r.amount, r.pricing.currency) + ' (100%) online or upload offline payment proof — the stall is allotted automatically on receipt.',
        btn: '<a class="btn btn-primary btn-sm" href="#/space-booking/application/' + r.id + '">View &amp; Pay</a>',
      });
    } else if (r.status === 'payment_under_verification') actions.push({
      icon: 'hourglass_top', title: 'Offline payment for stall ' + r.stalls[0].name + ' (' + r.no + ') under verification',
      sub: r.payment.method + ' · Ref ' + r.payment.ref + ' · ' + sbpFmt(r.payment.amount, r.pricing.currency) + ' — the validity clock is paused until DEO verifies the receipt.',
      btn: '<a class="btn btn-outline btn-sm" href="#/space-booking/application/' + r.id + '">View</a>',
    });
  });
  const otherCart = S.cart.filter((i) => i.type !== 'space').length;
  if (otherCart) actions.push({
    icon: 'shopping_cart', title: otherCart + ' item(s) in cart awaiting payment',
    sub: 'Complete the payment to activate registrations & passes.',
    btn: '<button class="btn btn-primary btn-sm" onclick="openCart()">Pay Now</button>',
  });
  if (coexPending) actions.push({
    icon: 'group_add', title: coexPending + ' co-exhibitor registration payment pending',
    sub: 'Separate co-exhibitors unlock stall & quotas after the ' + money(EVENT.coexRegFee) + ' fee.',
    btn: '<button class="btn btn-outline btn-sm" onclick="openCart()">Complete Payment</button>',
  });
  if (aggPending) actions.push({
    icon: 'hub', title: aggPending + ' aggregator compan' + (aggPending === 1 ? 'y' : 'ies') + ' awaiting organiser approval',
    sub: 'Stall space & pass quotas unlock after the organiser approves. Login credentials are emailed on approval.',
    btn: '<a class="btn btn-outline btn-sm" href="#/aggregators">View Status</a>',
  });
  if (aggRejected) actions.push({
    icon: 'report', title: aggRejected + ' aggregator compan' + (aggRejected === 1 ? 'y' : 'ies') + ' rejected by organiser',
    sub: 'Check the organiser remark, correct the details and resubmit.',
    btn: '<a class="btn btn-outline btn-sm" href="#/aggregators">Review</a>',
  });
  if (acftDrafts) actions.push({
    icon: 'flight', title: acftDrafts + ' aircraft application(s) in draft',
    sub: 'Complete all 4 forms to submit for committee approval.',
    btn: '<a class="btn btn-outline btn-sm" href="#/aircraft">Continue</a>',
  });
  if (acftUnpaid) actions.push({
    icon: 'payments', title: acftUnpaid + ' approved aircraft registration(s) unpaid',
    sub: 'The committee approved — pay the registration fee from your cart.',
    btn: '<button class="btn btn-outline btn-sm" onclick="openCart()">Pay Fee</button>',
  });
  const formsPending = (typeof exFormsSubmitted === 'function') ? 5 - exFormsSubmitted() : 0;
  if (formsPending > 0) actions.push({
    icon: 'assignment', title: formsPending + ' exhibition form(s) pending',
    sub: 'Catalogue, sponsorship, contractor, furniture & electrical forms — deadline 31 Dec 2026.',
    btn: '<a class="btn btn-outline btn-sm" href="#/exhibition-forms">Fill Now</a>',
  });
  const b2bPending = (typeof b2bIncomingPending === 'function' && S.b2b) ? b2bIncomingPending() : 0;
  if (b2bPending > 0) actions.push({
    icon: 'hub', title: b2bPending + ' incoming B2B meeting request(s)',
    sub: 'Visitors matched to your offering want to meet — accept or decline their requests.',
    btn: '<a class="btn btn-outline btn-sm" href="#/b2b-matchmaking" onclick="window.__b2bTab=\'meetings\'">Respond</a>',
  });
  const actionsCard = actions.length
    ? '<div class="card section-gap pending-card"><div class="card-head-row"><h2 class="card-title">Pending Actions</h2>' +
      '<span class="pill amber">' + actions.length + ' pending</span></div>' +
      actions.map((a) =>
        '<div class="action-row"><span class="aicon"><span class="material-symbols-outlined">' + a.icon + '</span></span>' +
        '<div class="atext"><b>' + a.title + '</b><span>' + a.sub + '</span></div>' + a.btn + '</div>').join('') +
      '</div>'
    : '';

  /* --- Feature grid --- */
  const feat = (route, color, icon, title, sub) =>
    '<div class="feat-card" onclick="location.hash=\'' + route + '\'">' +
      '<span class="material-symbols-outlined fgo">arrow_forward</span>' +
      '<span class="ficon ' + color + '"><span class="material-symbols-outlined">' + icon + '</span></span>' +
      '<span class="ftitle">' + title + '</span>' +
      (sub ? '<span class="fsub">' + sub + '</span>' : '') +
    '</div>';
  const soon = (color, icon, title) =>
    '<div class="feat-card soon">' +
      '<span class="soon-pill">Coming Soon</span>' +
      '<span class="ficon ' + color + '"><span class="material-symbols-outlined">' + icon + '</span></span>' +
      '<span class="ftitle">' + title + '</span>' +
    '</div>';

  const grid =
    '<div class="feat-grid">' +
      feat('#/profile', 'fc-slate', 'account_circle', 'Exhibitor Profile',
        (typeof profileOverallPct === 'function' ? profileOverallPct() + '% profile complete' : '')) +
      feat('#/space-booking/my', 'fc-blue', 'view_comfy_alt', 'Space Booking',
        ((S.spaceBooking && S.spaceBooking.reservations && S.spaceBooking.reservations.length) || 0) + ' application(s) · ' + S.stalls.length + ' stall(s) booked') +
      feat('#/aircraft', 'fc-cyan', 'flight', 'Aircraft Registration',
        aircraft.length + ' application(s)') +
      feat('#/orders', 'fc-orange', 'receipt_long', 'My Orders',
        S.orders.length + ' order(s) · ' + money(paidInr) + ' paid') +
      feat('#/passes/badges', 'fc-green', 'badge', 'Badges',
        passesUsed + ' of ' + quotaTotal + ' passes used') +
      feat('#/passes/ceremony', 'fc-amber', 'celebration', 'Inaugural & Dinner Invites',
        S.categories.filter((c) => c.kind === 'ceremony').map((c) => catTotal(c) + ' ' + (c.id === 'cat_inaug' ? 'inaugural' : 'dinner')).join(' · ') + ' entitled') +
      feat('#/co-exhibitors', 'fc-teal', 'group_add', 'Co-Exhibitor',
        coexOnly().length + ' added' + (coexPending ? ' · ' + coexPending + ' payment pending' : '')) +
      feat('#/aggregators', 'fc-purple', 'hub', 'Aggregator Company',
        aggregators().length + ' added' + (aggPending ? ' · ' + aggPending + ' awaiting approval' : '')) +
      feat('#/exhibition-forms', 'fc-purple', 'assignment', 'Exhibition Forms',
        (typeof exFormsSubmitted === 'function' ? exFormsSubmitted() + ' of 5 forms submitted' : '')) +
      feat('#/conference-hall', 'fc-pink', 'meeting_room', 'Meeting Rooms',
        (S.bookings ? S.bookings.filter((b) => b.kind === 'conference').length : 0) + ' booking(s)') +
      feat('#/meeting-room', 'fc-amber', 'handshake', 'B2B Table',
        (S.bookings ? S.bookings.filter((b) => b.kind === 'b2b').length : 0) + ' booking(s)') +
      feat('#/b2b-matchmaking', 'fc-teal', 'hub', 'B2B Matchmaking',
        (typeof b2bIncomingPending === 'function' && S.b2b
          ? S.b2b.meetings.filter((m) => m.status === 'confirmed').length + ' confirmed · ' + b2bIncomingPending() + ' incoming'
          : '')) +
      feat('#/digital-showcase', 'fc-red', 'storefront', 'Digital Showcase',
        ((S.profile && S.profile.business.products.length) || 0) + ' product(s) · ' +
        (S.booth ? S.booth.videos.length : 0) + ' video(s) · ' +
        (S.booth ? S.booth.documents.length : 0) + ' doc(s)') +
    '</div>';

  /* --- Important Documents and Agenda (organiser circulars) --- */
  const impDocsCard =
    '<div class="card section-gap" style="display:flex;gap:18px;align-items:center;flex-wrap:wrap">' +
      '<span class="icon-sq" style="width:56px;height:56px;border-radius:14px;background:linear-gradient(135deg,#EAF0FC,#FBF1DC)">' +
        '<span class="material-symbols-outlined" style="font-size:30px;color:var(--blue)">history_edu</span></span>' +
      '<div style="flex:1;min-width:240px">' +
        '<b style="font-size:0.98rem">Important Documents and Agenda</b>' +
        '<div style="font-size:0.8rem;color:var(--muted)">The important document files contain vital information and guidelines to help you make the most of your participation.</div>' +
      '</div>' +
      '<button class="btn btn-primary" onclick="openImportantDocs()">Important Documents' +
        '<span class="material-symbols-outlined" style="font-size:17px">chevron_right</span></button>' +
    '</div>';

  return '<div class="dash-hello"><div>' +
      '<h1 class="page-title">Hi ' + esc(EVENT.exhibitor) + ', let’s get started 👋</h1>' +
      '<p class="page-sub" style="margin-bottom:0">This is a quick summary of your participation. You can access every key section here.</p>' +
    '</div></div>' +
    spaceCard +
    actionsCard +
    impDocsCard +
    '<div class="section-gap"><div class="dash-section-head"><h2 class="card-title" style="margin:0">Quick Access</h2>' +
      '<span class="sub">Everything assigned to your participation, one tap away</span></div>' + grid + '</div>' +
    footerTools();
}

/* ============================================================
   VIEW · My Orders — the exhibitor's own payment history
   ============================================================ */
const MY_ORDER_TYPE = { coex_reg: 'Co-Exhibitor Registration', vehicle: 'Vehicle Pass', aircraft_reg: 'Aircraft Registration', exh_form: 'Exhibition Form', booking: 'Hall / Table Booking', space: 'Space Booking', badge_addl: 'Paid Pass' };

window.__moQ = window.__moQ || '';
window.__moType = window.__moType || '';
window.__moDate = window.__moDate || '';
window.__moPage = window.__moPage || 1;
const MO_ROWS = 10;
function moSetQ(v) { window.__moQ = v; window.__moPage = 1; render(); const el = $('moQ'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
function moSetType(v) { window.__moType = v; window.__moPage = 1; render(); }
function moSetDate(v) { window.__moDate = v; window.__moPage = 1; render(); }
function moPage(d) { window.__moPage += d; render(); }

function moParseTs(s) {
  if (!s) return null;
  const d = new Date(String(s).replace('Sept', 'Sep').replace(',', ''));
  return isNaN(d.getTime()) ? null : d;
}
function moInDatePreset(s, preset) {
  if (!preset) return true;
  const d = moParseTs(s);
  if (!d) return false;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const day = 864e5;
  if (preset === 'today') return d >= t;
  if (preset === 'yesterday') return d >= new Date(t - day) && d < t;
  if (preset === 'week') return d >= new Date(t - 6 * day);
  if (preset === 'month') return d >= new Date(t - 29 * day);
  return true;
}

/* Printable tax invoice for any paid order (same pattern as the
   aircraft invoice — opens a print-ready window). */
function downloadOrderInvoice(orderNo) {
  const o = S.orders.find((x) => x.orderNo === orderNo);
  if (!o) { toast('Invoice is available after payment.', 'error'); return; }
  const invNo = 'INV-' + o.orderNo.replace('ORD-', '');
  const amt = o.currency === 'USD' ? '$' + Number(o.amount).toLocaleString('en-US') : money(o.amount);
  const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + invNo + '</title><style>' +
    'body{font-family:Segoe UI,Arial,sans-serif;color:#212B36;margin:0;padding:40px;font-size:14px}' +
    '.top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #2F62D8;padding-bottom:16px}' +
    '.logo{font-size:26px;font-weight:800;color:#2F62D8}' +
    'h1{font-size:20px;margin:0;text-align:right}.muted{color:#6B7686;font-size:12px}' +
    '.grid{display:flex;justify-content:space-between;margin:24px 0}' +
    'table{width:100%;border-collapse:collapse;margin-top:8px}' +
    'th{background:#F1F4F9;text-align:left;padding:10px 12px;font-size:12px;text-transform:uppercase;letter-spacing:0.05em}' +
    'td{padding:10px 12px;border-bottom:1px solid #E6EAF2}' +
    '.total td{font-weight:800;font-size:16px;border-top:2px solid #212B36;border-bottom:none}' +
    '.right{text-align:right}.stamp{display:inline-block;margin-top:8px;padding:4px 14px;border:2px solid #1E8E5A;color:#1E8E5A;font-weight:800;border-radius:6px;transform:rotate(-4deg)}' +
    '.foot{margin-top:36px;font-size:11px;color:#6B7686;border-top:1px solid #E6EAF2;padding-top:12px}' +
    '.noprint{margin-top:24px}@media print{.noprint{display:none}}' +
    '</style></head><body>' +
    '<div class="top"><div><div class="logo">Aero India</div><div class="muted">' + esc(EVENT.name) + ' · ' + esc(EVENT.dates) + '</div></div>' +
    '<div><h1>TAX INVOICE</h1><div class="muted right">Invoice No: <b>' + esc(invNo) + '</b><br>Date: ' + esc(o.paidAt || '') + '</div></div></div>' +
    '<div class="grid"><div><div class="muted">BILLED TO</div><b>' + esc(EVENT.exhibitor) + '</b><br>' + esc(EVENT.exhibitorCountry) + '</div>' +
    '<div class="right"><div class="muted">ORDER</div><b>' + esc(o.orderNo) + '</b><br><span class="stamp">PAID</span></div></div>' +
    '<table><tr><th>Description</th><th class="right">Amount</th></tr>' +
    '<tr><td>' + esc(MY_ORDER_TYPE[o.type] || o.type) + ' — ' + esc(o.label) +
      (o.sub ? '<br><span class="muted">' + esc(o.sub) + '</span>' : '') + '</td>' +
      '<td class="right">' + esc(amt) + '</td></tr>' +
    '<tr class="total"><td>Total (' + (o.currency === 'USD' ? 'USD' : 'INR, incl. GST') + ')</td><td class="right">' + esc(amt) + '</td></tr></table>' +
    '<div class="foot">This is a computer-generated invoice for the payment collected on behalf of the organiser · ' + esc(EVENT.name) + ' · Payment method: ' + esc((o.mode === 'offline' ? 'OFFLINE · ' : '') + (o.method || 'Card').toUpperCase()) + (o.ref ? ' · Ref ' + esc(o.ref) : '') + '.</div>' +
    '<div class="noprint"><button onclick="window.print()" style="background:#2F62D8;color:#fff;border:none;border-radius:8px;padding:10px 22px;font-size:14px;font-weight:700;cursor:pointer">Print / Save as PDF</button></div>' +
    '</body></html>';
  const w = window.open('', '_blank');
  if (!w) { toast('Pop-up blocked — allow pop-ups to view the invoice.', 'error'); return; }
  w.document.write(html);
  w.document.close();
}

/* Proforma invoice for one stall application — generator lives in space-pricing.js */
function downloadProformaInvoice(resId) {
  const r = S.spaceBooking && S.spaceBooking.reservations.find((x) => x.id === resId);
  if (!r) { toast('Application not found.', 'error'); return; }
  sbpOpenProforma(r, { billedTo: EVENT.exhibitor, regNo: EVENT.exhibitorRegNo, country: EVENT.exhibitorCountry, eventName: EVENT.name, eventDates: EVENT.dates });
}

function viewMyOrders() {
  const paidInr = S.orders.filter((o) => o.currency !== 'USD').reduce((a, o) => a + Number(o.amount || 0), 0);
  const paidUsd = S.orders.filter((o) => o.currency === 'USD').reduce((a, o) => a + Number(o.amount || 0), 0);
  const cartTotal = S.cart.reduce((a, i) => a + Number(i.amount || 0), 0);

  /* one unified list — cart items ride on top as Pending */
  const all = S.cart.map((i) => ({
    id: '—', type: i.type, label: i.label, sub: i.sub || '', amount: i.amount,
    currency: i.currency || 'INR', method: '—', status: 'pending', date: '',
  })).concat(S.orders.slice().reverse().map((o) => ({
    id: o.orderNo, type: o.type, label: o.label, sub: o.sub || '', amount: o.amount,
    currency: o.currency || 'INR', method: (o.mode === 'offline' ? 'OFFLINE · ' : '') + (o.method || 'CARD').toUpperCase(), status: 'success', date: o.paidAt,
  })));

  const q = window.__moQ.toLowerCase();
  let list = all;
  if (q) list = list.filter((o) => (o.id + ' ' + o.label + ' ' + o.sub + ' ' + (MY_ORDER_TYPE[o.type] || '')).toLowerCase().includes(q));
  if (window.__moType) list = list.filter((o) => o.type === window.__moType);
  if (window.__moDate) list = list.filter((o) => o.status === 'pending' ? false : moInDatePreset(o.date, window.__moDate));

  const totalPages = Math.max(1, Math.ceil(list.length / MO_ROWS));
  if (window.__moPage > totalPages) window.__moPage = totalPages;
  const start = (window.__moPage - 1) * MO_ROWS;
  const pageList = list.slice(start, start + MO_ROWS);

  const typeIcon = { coex_reg: 'group_add', vehicle: 'directions_car', aircraft_reg: 'flight', exh_form: 'assignment', booking: 'meeting_room', space: 'grid_on', badge_addl: 'badge' };
  const rows = pageList.map((o) =>
    '<tr><td><span class="regno">' + esc(o.id) + '</span></td>' +
    '<td><span class="td-strong"><span class="material-symbols-outlined" style="font-size:16px;color:var(--blue);vertical-align:-3px">' + (typeIcon[o.type] || 'receipt_long') + '</span> ' +
      esc(MY_ORDER_TYPE[o.type] || o.type) + '</span>' +
      '<span class="td-sub">' + esc(o.label) + (o.sub ? ' · ' + esc(o.sub) : '') + '</span></td>' +
    '<td class="money">' + (o.currency === 'USD' ? '$' + Number(o.amount).toLocaleString('en-US') : money(o.amount)) + '</td>' +
    '<td>' + (o.status === 'success' ? esc(o.method) : '<span style="color:var(--muted)">—</span>') + '</td>' +
    '<td>' + (o.status === 'success'
      ? '<span class="pill green"><span class="material-symbols-outlined" style="font-size:12px;vertical-align:-2px">check_circle</span> Success</span>'
      : '<span class="pill amber">Pending</span>') + '</td>' +
    '<td>' + (o.date
      ? esc(o.date) + ' <button class="btn-link" title="Download Invoice" onclick="downloadOrderInvoice(\'' + esc(o.id) + '\')"><span class="material-symbols-outlined" style="font-size:17px">receipt_long</span></button>'
      : '<button class="btn-link" onclick="openCart()">Pay Now</button>') + '</td></tr>').join('') ||
    '<tr><td colspan="6" style="color:var(--muted)">' +
      (all.length ? 'No orders match your search / filter.' : 'No orders yet — payments you make from the cart will appear here.') + '</td></tr>';

  const typeOpts = '<select onchange="moSetType(this.value)" style="border:1px solid #CFD7E4;border-radius:8px;padding:8px 10px;font-family:inherit;font-size:0.84rem;cursor:pointer">' +
    '<option value="">All Types</option>' +
    Object.keys(MY_ORDER_TYPE).map((k) => '<option value="' + k + '"' + (window.__moType === k ? ' selected' : '') + '>' + MY_ORDER_TYPE[k] + '</option>').join('') +
    '</select>';

  return '<h1 class="page-title">My Orders</h1>' +
    '<p class="page-sub">All your payments — space booking, exhibition forms, passes, aircraft registration and bookings.</p>' +
    '<div class="tiles">' +
      '<div class="tile blue"><div class="t-label">Total Orders</div><div class="t-value">' + S.orders.length + '</div></div>' +
      '<div class="tile accent"><div class="t-label">Total Paid</div><div class="t-value">' + money(paidInr) +
        (paidUsd ? ' <small style="font-size:0.65em">+ $' + paidUsd.toLocaleString('en-US') + '</small>' : '') + '</div></div>' +
      '<div class="tile"><div class="t-label">Pending in Cart</div><div class="t-value">' + S.cart.length +
        (cartTotal ? '<span style="font-size:0.85rem;color:var(--muted);font-weight:600"> · ' + money(cartTotal) + '</span>' : '') + '</div></div>' +
    '</div>' +
    '<div class="card"><div class="card-head-row" style="flex-wrap:wrap;gap:10px"><h2 class="card-title">Order History</h2>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:flex-end">' +
        '<input type="text" id="moQ" value="' + esc(window.__moQ) + '" placeholder="Search orders.." oninput="moSetQ(this.value)" ' +
          'style="min-width:190px;border:1px solid #CFD7E4;border-radius:8px;padding:8px 12px;font-family:inherit;font-size:0.84rem">' +
        typeOpts +
        '<select onchange="moSetDate(this.value)" style="border:1px solid #CFD7E4;border-radius:8px;padding:8px 10px;font-family:inherit;font-size:0.84rem;cursor:pointer">' +
          [['', 'All Dates'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Last 7 Days'], ['month', 'Last 30 Days']].map(([v, l]) =>
            '<option value="' + v + '"' + (window.__moDate === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>' +
        (S.cart.length ? '<button class="btn btn-primary btn-sm" onclick="openCart()"><span class="material-symbols-outlined" style="font-size:16px">shopping_cart</span>Pay Pending (' + S.cart.length + ')</button>' : '') +
      '</div></div>' +
    '<div class="tablewrap"><table class="grid">' +
    '<tr><th>Payment Info</th><th>Type</th><th>Amount</th><th>Method</th><th>Status</th><th>Date</th></tr>' +
    rows + '</table></div>' +
    '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-top:12px;font-size:0.8rem;color:var(--muted)">' +
      '<span>Total: <b>' + list.length + '</b> · Rows ' + MO_ROWS + '</span>' +
      '<span style="display:flex;align-items:center;gap:8px">Showing <b>' + (list.length ? start + 1 : 0) + '</b> to <b>' + Math.min(start + MO_ROWS, list.length) + '</b>' +
        '<button class="btn btn-outline btn-sm" onclick="moPage(-1)"' + (window.__moPage <= 1 ? ' disabled' : '') + '><span class="material-symbols-outlined" style="font-size:16px">keyboard_arrow_left</span></button>' +
        '<button class="btn btn-outline btn-sm" onclick="moPage(1)"' + (window.__moPage >= totalPages ? ' disabled' : '') + '><span class="material-symbols-outlined" style="font-size:16px">keyboard_arrow_right</span></button>' +
      '</span></div>' +
    '</div>' +
    footerTools();
}

/* ============================================================
   Notifications — bell in the header, "Only show Unread" toggle,
   platform-style empty state. Stored in shared state so read
   status persists.
   ============================================================ */
(function migrateNotifs() {
  if (!S.notifications) {
    S.notifications = [
      { id: 'nt1', icon: 'check_circle', color: 'var(--green)', text: 'Stall inventory for Halls A–E and Chalet Line 1 is open for reservation.', time: '2 days ago', read: false },
      { id: 'nt2', icon: 'warning', color: 'var(--amber)', text: 'Exhibition forms are due by 31 Dec 2026 — 5 forms pending.', time: '3 days ago', read: false },
      { id: 'nt3', icon: 'campaign', color: 'var(--blue)', text: 'New circular released: Exhibitor Guidelines.', time: '1 week ago', read: true },
      { id: 'nt4', icon: 'flight', color: 'var(--blue)', text: 'Aircraft registration window is open for Static & Flying Display.', time: '1 week ago', read: true },
    ];
  }
  if (!S.queries) S.queries = []; // help-desk queries {tid,cat,title,desc,file,status,createdAt}
  save();
})();

window.__notifUnreadOnly = false;

function notifUnread() { return S.notifications.filter((n) => !n.read).length; }
function updateNotifBadge() {
  const el = $('notifCount');
  if (!el) return;
  const n = notifUnread();
  el.textContent = n;
  el.style.display = n ? 'flex' : 'none';
}

function openNotifications() {
  const list = window.__notifUnreadOnly ? S.notifications.filter((n) => !n.read) : S.notifications;
  const rows = list.map((n) =>
    '<div class="action-row" style="cursor:pointer;' + (n.read ? 'opacity:0.65' : '') + '" onclick="markNotifRead(\'' + n.id + '\')">' +
      '<span class="aicon" style="background:#F1F4FA;color:' + n.color + '"><span class="material-symbols-outlined">' + n.icon + '</span></span>' +
      '<div class="atext"><b style="font-weight:' + (n.read ? '500' : '700') + '">' + esc(n.text) + '</b><span>' + esc(n.time) + '</span></div>' +
      (n.read ? '' : '<span style="width:9px;height:9px;border-radius:99px;background:var(--blue);flex:none"></span>') +
    '</div>').join('');
  const empty =
    '<div class="empty" style="padding:40px 10px"><span class="material-symbols-outlined" style="font-size:56px;color:var(--blue)">notifications</span>' +
    '<h3>No Notifications yet</h3><p>' + (window.__notifUnreadOnly ? 'You have read everything — nice!' : 'Updates from the organiser will appear here.') + '</p></div>';
  openModal('Notification',
    '<div style="display:flex;justify-content:flex-end;gap:14px;margin-bottom:8px;align-items:center">' +
      '<label class="check-item' + (window.__notifUnreadOnly ? ' selected' : '') + '" style="display:inline-flex;border:none;padding:2px 6px" ' +
        'onclick="event.preventDefault();window.__notifUnreadOnly=!window.__notifUnreadOnly;openNotifications()">' +
        '<input type="checkbox"' + (window.__notifUnreadOnly ? ' checked' : '') + '>Only show Unread</label>' +
      (notifUnread() ? '<button class="btn-link" onclick="markAllNotifsRead()">Mark all read</button>' : '') +
    '</div>' +
    (rows || empty), '', true);
}
function markNotifRead(id) {
  const n = S.notifications.find((x) => x.id === id);
  if (n && !n.read) { n.read = true; save(); }
  updateNotifBadge();
  openNotifications();
}
function markAllNotifsRead() {
  S.notifications.forEach((n) => { n.read = true; });
  save(); updateNotifBadge(); openNotifications();
}

/* ============================================================
   Help Desk — "How can we assist you today?" (platform widget):
   Raise a Query (category · title · description · attachment) and
   Track Your Query by tracking number.
   ============================================================ */
const QUERY_CATS = ['General', 'Space Booking', 'Payments & Orders', 'Passes & Badges', 'Exhibition Forms', 'Technical Issue'];

function openHelpDesk() {
  const optionCard = (icon, title, sub, fn, label) =>
    '<div class="card" style="padding:16px;margin-top:12px;cursor:pointer" onclick="' + fn + '">' +
      '<b style="font-size:0.94rem">' + title + '</b>' +
      '<p style="font-size:0.8rem;color:var(--muted);margin:4px 0 10px">' + sub + '</p>' +
      '<span class="btn btn-outline btn-sm">' + icon + ' ' + label + ' <span class="material-symbols-outlined" style="font-size:15px">chevron_right</span></span>' +
    '</div>';
  openModal('👋 Welcome! How can we assist you today?',
    '<p style="margin:0;color:var(--muted);font-size:0.84rem">Here’s what you can do</p>' +
    optionCard('✋', 'Raise a Query?', 'Have a question or issue? Use our form to create a new query.', 'openRaiseQuery()', 'Raise a Query') +
    optionCard('🔎', 'Track Your Query?', 'Already submitted a query? Enter your tracking number to check its status.', 'openTrackQuery()', 'Track existing'));
}

function openRaiseQuery() {
  openModal('Select Your Query',
    '<div class="form-grid">' +
      '<div class="field full"><label>Query Category <span class="req">*</span></label><select id="qCat">' +
        QUERY_CATS.map((c) => '<option>' + c + '</option>').join('') + '</select></div>' +
      '<div class="field full"><label>Query Title <span class="req">*</span></label><input type="text" id="qTitle"><div class="error"></div></div>' +
      '<div class="field full"><label>Description <span class="req">*</span></label>' +
        '<textarea id="qDesc" rows="3" style="width:100%;border:1px solid #CFD7E4;border-radius:8px;padding:9px 12px;font-family:inherit;font-size:0.88rem"></textarea><div class="error"></div></div>' +
      '<div class="field full"><label>Attachments</label><input type="file" id="qFile" accept=".pdf,image/*"><div class="hint">Maximum 5MB file size allowed</div></div>' +
    '</div>',
    '<button class="btn btn-outline" onclick="openHelpDesk()">Back</button>' +
    '<button class="btn btn-primary" onclick="submitQuery()"><span class="material-symbols-outlined">send</span>Submit</button>', true);
}

function submitQuery() {
  clearErrs();
  const title = $('qTitle').value.trim();
  const desc = $('qDesc').value.trim();
  let ok = true;
  if (!title) { setErr('qTitle', 'Query title is required'); ok = false; }
  if (!desc) { setErr('qDesc', 'Description is required'); ok = false; }
  const f = $('qFile').files[0];
  if (f && f.size > 5 * 1024 * 1024) { toast('Attachment is larger than 5 MB.', 'error'); return; }
  if (!ok) return;
  S.seq.query = (S.seq.query || 0) + 1;
  const tid = 'QRY-2027-' + pad(S.seq.query, 4);
  S.queries.unshift({ tid: tid, cat: $('qCat').value, title: title, desc: desc, file: f ? f.name : '', status: 'Open', createdAt: nowStr() });
  save();
  openModal('Query Submitted',
    '<div style="text-align:center;padding:14px 4px">' +
      '<span class="material-symbols-outlined" style="font-size:56px;color:var(--green)">check_circle</span>' +
      '<h3 style="margin:8px 0 4px">We’ve received your query</h3>' +
      '<p style="font-size:0.84rem;color:var(--muted)">Our helpdesk team will get back to you shortly. Save your tracking number:</p>' +
      '<div class="regno" style="font-size:1.2rem;background:var(--blue-soft);color:var(--blue);padding:8px 18px;border-radius:9px;display:inline-block">' + tid + '</div>' +
    '</div>',
    '<button class="btn btn-primary" onclick="closeModal()">Done</button>');
  toast('Query ' + tid + ' raised.', 'success');
}

function openTrackQuery() {
  const recent = S.queries.slice(0, 4).map((q) =>
    '<div class="action-row" style="cursor:pointer" onclick="$(\'trkNo\').value=\'' + q.tid + '\';trackQuery()">' +
      '<span class="aicon" style="background:var(--blue-soft);color:var(--blue)"><span class="material-symbols-outlined">contact_support</span></span>' +
      '<div class="atext"><b>' + esc(q.tid) + ' · ' + esc(q.title) + '</b><span>' + esc(q.cat) + ' · ' + esc(q.createdAt) + '</span></div>' +
      '<span class="pill ' + (q.status === 'Resolved' ? 'green' : 'amber') + '">' + q.status + '</span>' +
    '</div>').join('');
  openModal('Track Your Query',
    '<div style="display:flex;gap:8px;margin-bottom:12px">' +
      '<input type="text" id="trkNo" placeholder="e.g. QRY-2027-0001" style="flex:1;border:1px solid #CFD7E4;border-radius:8px;padding:9px 12px;font-family:inherit;font-size:0.88rem">' +
      '<button class="btn btn-primary" onclick="trackQuery()">🔎 Track</button></div>' +
    '<div id="trkResult"></div>' +
    (recent ? '<div style="margin-top:10px"><b style="font-size:0.82rem;color:var(--muted)">YOUR RECENT QUERIES</b>' + recent + '</div>' : ''),
    '<button class="btn btn-outline" onclick="openHelpDesk()">Back</button>', true);
}

function trackQuery() {
  const no = $('trkNo').value.trim().toUpperCase();
  const q = S.queries.find((x) => x.tid === no);
  $('trkResult').innerHTML = q
    ? '<div class="note green" style="margin:0"><b class="title">' + esc(q.tid) + ' — ' + q.status + '</b>' +
      esc(q.title) + ' · ' + esc(q.cat) + '<br><span style="color:var(--muted)">Raised ' + esc(q.createdAt) +
      (q.file ? ' · Attachment: ' + esc(q.file) : '') + '. Our helpdesk team is reviewing your query.</span></div>'
    : '<div class="note amber" style="margin:0"><b class="title">No query found</b>Check the tracking number — e.g. QRY-2027-0001.</div>';
}

/* ============================================================
   Important Documents and Agenda — organiser-published circulars
   (in production these rows serve the PDFs uploaded in the CMS)
   ============================================================ */
const IMPORTANT_DOCS = [
  { name: 'Terms & Condition', sub: 'Participation terms for Aero India 2027' },
  { name: 'Exhibitor Manual', sub: 'Stall guidelines, timelines & venue rules' },
  { name: 'AERO INDIA — Flying Display Manual', sub: 'Flying display procedures & safety' },
  { name: 'Event Agenda & Programme', sub: 'Day-wise schedule, 8–12 Feb 2027' },
  { name: 'Exhibitor Guidelines Circular', sub: 'Latest circular from the organiser' },
];

function openImportantDocs() {
  const rows = IMPORTANT_DOCS.map((d, i) =>
    '<div class="doc-row" style="border:1px solid var(--line);border-radius:10px;padding:13px 14px;margin-bottom:10px;cursor:pointer" onclick="viewImportantDoc(' + i + ')">' +
      '<span class="icon-sq" style="background:var(--blue-soft);color:var(--blue)"><span class="material-symbols-outlined">description</span></span>' +
      '<div class="dname">' + esc(d.name) + '<small>' + esc(d.sub) + ' · PDF</small></div>' +
      '<span class="material-symbols-outlined" style="color:var(--muted)">chevron_right</span>' +
    '</div>').join('');
  openModal('Important Documents And Agenda', rows, '', true);
}

function viewImportantDoc(i) {
  toast('Opening "' + IMPORTANT_DOCS[i].name + '" — in production this serves the organiser-uploaded PDF.', 'success');
}

/* ============================================================
   Exhibitor login gate — the app opens on a login screen; the
   shell renders only for a logged-in session (demo credentials).
   ============================================================ */
const EXH_SESSION_KEY = 'evenuefy_exhibitor_session';
function exhibitorLoggedIn() {
  try { return sessionStorage.getItem(EXH_SESSION_KEY) === 'yes'; } catch (e) { return false; }
}

/* login screen: pick the domestic or the international company */
function loginCompanyFill() {
  const sel = $('lgCompany');
  if (!sel) return;
  sel.innerHTML = SB_EXHIBITORS.map((p) => '<option value="' + p.id + '"' + (p.id === EXH.id ? ' selected' : '') + '>' + esc(p.company) + ' — ' + esc(p.label) + '</option>').join('');
  loginCompanyChanged();
}
function loginCompanyChanged() {
  const p = sbExhibitorById($('lgCompany').value);
  $('lgEmail').value = p.email;
  $('lgCompanyHint').textContent = p.country + ' · Reg. no. ' + p.regNo + ' · ' + (p.origin === 'international' ? 'foreign participant rates in USD (may settle in INR)' : 'Indian participant rates in INR');
}
function exhibitorLogin(e) {
  e.preventDefault();
  clearErrs();
  const email = $('lgEmail').value.trim();
  const pwd = $('lgPassword').value;
  const id = $('lgCompany') ? $('lgCompany').value : EXH.id;
  let ok = true;
  if (!email) { setErr('lgEmail', 'Email is required'); ok = false; }
  else if (!EMAIL_RE.test(email)) { setErr('lgEmail', 'Enter a valid email address'); ok = false; }
  if (!pwd) { setErr('lgPassword', 'Password is required'); ok = false; }
  if (!ok) return false;
  try { sessionStorage.setItem(EXH_SESSION_KEY, 'yes'); localStorage.setItem(SB_EXH_SEL_KEY, id); } catch (err) { /* ignore */ }
  if (id !== EXH.id) { location.reload(); return false; } // switch portal state to the chosen company
  enterExhibitorApp();
  toast('Welcome back, ' + EVENT.exhibitor, 'success');
  return false;
}

function exhibitorLogout() {
  try { sessionStorage.removeItem(EXH_SESSION_KEY); } catch (e) { /* ignore */ }
  location.hash = '';
  $('appShell').style.display = 'none';
  $('loginScreen').style.display = 'flex';
}

function enterExhibitorApp() {
  const chip = $('chipUser'); if (chip) chip.textContent = EVENT.exhibitor + (EXH.origin === 'international' ? ' · USD' : '');
  $('loginScreen').style.display = 'none';
  $('appShell').style.display = 'flex';
  if (!location.hash) location.hash = '#/dashboard';
  render();
}

document.addEventListener('DOMContentLoaded', () => {
  if (window.EVENUEFY_PORTAL === 'coex') return; // coex.js owns the co-exhibitor login
  loginCompanyFill();
  if (exhibitorLoggedIn()) enterExhibitorApp();
  // not logged in → the login screen stays visible; the shell renders after login
});
