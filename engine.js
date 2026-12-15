/* MNS Tours — shift + rent engine for the DRIVER screen (old installed app: Tomahawk/Test/Car-Book/driver.html).
   The code inside is copied word for word from MNS-Tours/index.html (helpers + "Engine" block), so the driver
   sees exactly the owner's numbers. If you change that block in index.html, copy it here too.
   Use:  const E = MNSEngine(data, uberRows);  E.account(driverId), E.uberPending(driver), E.shLabel(slot) ...  */
window.MNSEngine = function (S, UBER) {
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
const r2 = x => Math.round(x * 100) / 100;
const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const pd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addD = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return ymd(d); };
const today = () => ymd(new Date());
const nowStr = () => { const d = new Date(); return ymd(d) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const fd = s => pd(s).toLocaleDateString('en-IN', { day:'numeric', month:'short' });
const fdl = s => pd(s).toLocaleDateString('en-IN', { weekday:'short', day:'numeric', month:'short' });
const mlabel = m => pd(m + '-01').toLocaleDateString('en-IN', { month:'long', year:'numeric' });
function inr(x, dec) { const a = Math.abs(r2(x)); const s = a.toLocaleString('en-IN', { minimumFractionDigits: dec && a % 1 ? 2 : 0, maximumFractionDigits: dec ? 2 : 0 }); return (x < -0.004 ? '−₹' : '₹') + s; }
const inr2 = x => inr(x, true);

/* ═══════════════ Engine ═══════════════ */
const SET = () => S.settings;
const drv = id => S.drivers.find(d => d.id === id);
const dname = id => id ? (drv(id) || {}).name || '—' : '—';
const first = id => String(dname(id)).split(' ')[0];
const other = id => (S.drivers.find(d => d.id !== id && d.active !== false) || {}).id;
// Normal pattern for a date (last roster line on or before it)
function rosterOn(date) { let r = null; (S.roster || []).forEach(x => { if (x.from <= date && (!r || x.from >= r.from)) r = x; }); return r; }
const SHIFTS = ['day', 'night'];
const slotKey = (date, sh) => date + '|' + sh;
/* One shift: {date, sh, key, driver (id|null), off, ov (one-off change), start, end (Uber window), due (when rent counts)} */
function slot(date, sh) {
  const key = slotKey(date, sh), o = (S.slots || {})[key], r = rosterOn(date);
  const base = r ? r[sh] : null;
  const off = !!(o && o.off), driver = off ? null : (o && o.driver) || base;
  return { date, sh, key, driver, base, off, ov: !!o, note: o && o.note || '',
    start: sh === 'day' ? date + ' 00:00' : date + ' 12:00', end: sh === 'day' ? addD(date, 1) + ' 00:00' : addD(date, 1) + ' 12:00',
    // Rent counts once the shift is OVER: day D at 8 PM, night D at 8 AM next day
    due: sh === 'day' ? date + ' 20:00' : addD(date, 1) + ' 08:00', rent: off || !driver ? 0 : num(SET().shiftRent) };
}
const started = s => s.due <= nowStr();   // = shift finished
function slotsBetween(from, to) { const out = []; for (let d = from; d <= to; d = addD(d, 1)) SHIFTS.forEach(sh => out.push(slot(d, sh))); return out; }
const shLabel = s => s.sh === 'day' ? '☀ ' + fd(s.date) + ' day' : '☾ ' + (fd(s.date).split(' ')[0] + '–' + fd(addD(s.date, 1))) + ' night';

/* Uber: rows of one driver → his shifts. Returns {bySlot:{key:{trips,pass,online,cash,toll,earned,toBank}}, until, loose:[rows outside his shifts]} */
const rowAt = r => r.date + ' ' + (String(r.time || '').slice(0, 5) || '00:00');
function dataUntil(rows) {   // latest row rounded up to the next 12 AM / 12 PM (Fleet Hub windows end there)
  const m = rows.reduce((t, r) => rowAt(r) > t ? rowAt(r) : t, '');
  if (!m) return '';
  return m.slice(11) < '12:00' ? m.slice(0, 10) + ' 12:00' : addD(m.slice(0, 10), 1) + ' 00:00';
}
const UC = {};
function uberOf(d) {
  if (!d || !d.uberId) return { bySlot: {}, until: '', loose: [] };
  const rows = UBER.filter(r => r.driverId === d.uberId && (r.kind === 'trip' || r.kind === 'pass') && r.date >= addD(SET().rulesFrom, -1));
  const ck = d.id + rows.length + JSON.stringify(S.roster) + JSON.stringify(S.slots) + SET().rulesFrom;
  if (UC[d.id] && UC[d.id].ck === ck) return UC[d.id];
  const bySlot = {}, loose = [];
  rows.forEach(r => {
    const at = rowAt(r);
    const cands = [addD(r.date, -1), r.date].flatMap(dt => SHIFTS.map(sh => slot(dt, sh)))
      .filter(s => s.driver === d.id && s.date >= SET().rulesFrom && at >= s.start && at < s.end).sort((a, b) => a.start.localeCompare(b.start));
    if (!cands.length) { if (r.date >= SET().rulesFrom) loose.push(r); return; }
    const k = cands[0].key, b = bySlot[k] = bySlot[k] || { trips: [], pass: 0, online: 0, cash: 0, toll: 0, earned: 0 };
    if (r.kind === 'pass') b.pass += num(r.pass);
    else { b.trips.push(r); b.online += num(r.paid); b.cash += num(r.cash); b.toll += num(r.toll); b.earned += num(r.paid) + num(r.cash) - num(r.toll); }
  });
  Object.values(bySlot).forEach(b => { ['pass', 'online', 'cash', 'toll', 'earned'].forEach(k => b[k] = r2(b[k])); b.toBank = r2(b.online - b.pass); });
  return (UC[d.id] = { ck, bySlot, until: dataUntil(UBER.filter(r => r.driverId === d.uberId && (r.kind === 'trip' || r.kind === 'pass'))), loose });
}

/* A driver's account: every line that changes what he owes, oldest first.
   line: {date, at, type:'old'|'shift'|'pay', label, debit (+ he owes more), credit (− owes less), ...}
   Shift line debit = rent; credit = Uber money that reached the owner (Uber driver, covered shifts only). */
function account(id) {
  const d = drv(id), U = uberOf(d), lines = [];
  (S.history || []).filter(h => h.driverId === id).forEach(h => lines.push({ date: h.date, at: h.date + ' 00:00', type: 'old', h,
    label: h.label || h.kind, debit: h.kind === 'charge' ? num(h.amount) : 0, credit: h.kind !== 'charge' ? num(h.amount) : 0 }));
  const to = today();
  slotsBetween(SET().rulesFrom, addD(to, 1)).filter(s => s.driver === id && started(s)).forEach(s => {
    const u = U.bySlot[s.key], uberHere = !!d.uberId && s.date >= SET().uberToOwnerFrom;
    // noUber = owner confirmed the Uber report for this shift was empty (no Uber rides, e.g. personal ride) → full rent counts
    const noUber = uberHere && (SET().noUber || {})[s.key] === id;
    const covered = uberHere && (noUber || (!!U.until && s.end <= U.until));
    lines.push({ date: s.date, at: s.due, type: 'shift', s, u, uberHere, covered, noUber, waiting: uberHere && !covered,
      // Uber driver: the shift counts only once the Uber report covering it is uploaded
      label: shLabel(s), debit: uberHere && !covered ? 0 : s.rent, pendingRent: uberHere && !covered ? s.rent : 0, credit: covered && u ? u.toBank : 0 });
  });
  (S.payments || []).filter(p => p.driverId === id).forEach(p => lines.push({ date: p.date, at: p.date + ' 23:59', type: 'pay', p,
    label: 'Paid' + (p.mode ? ' · ' + p.mode : ''), debit: 0, credit: num(p.amount) }));
  lines.sort((a, b) => a.at.localeCompare(b.at));
  let bal = 0; lines.forEach(l => { l.net = r2(l.debit - l.credit); bal = r2(bal + l.net); l.bal = bal; });
  // Status of each shift: money paid (and Uber money above the rent) clears the OLDEST unpaid amounts first
  const queue = []; let spare = 0;   // spare = money paid ahead (advance), used by the next amounts due
  lines.forEach(l => {
    if (l.net > 0.004) { const t = Math.min(spare, l.net); spare = r2(spare - t); l.left = r2(l.net - t); if (l.left > 0.004) queue.push(l); }
    else if (l.net < -0.004) { let pay = -l.net; while (pay > 0.004 && queue.length) { const q = queue[0], t = Math.min(pay, q.left); q.left = r2(q.left - t); pay = r2(pay - t); if (q.left < 0.005) queue.shift(); } spare = r2(spare + pay); }
  });
  lines.filter(l => l.type === 'shift').forEach(l => {
    l.status = l.net < -0.004 ? 'extra' : l.net <= 0.004 ? (l.debit ? 'paid' : 'zero') : l.left < 0.005 ? 'paid' : l.left < l.net - 0.004 ? 'part' : 'due';
    if (l.waiting) l.status = 'wait';
  });
  return { d, lines, bal, U };
}
const balWords = (id, b) => b > 0.5 ? first(id) + ' owes you' : b < -0.5 ? 'You owe ' + first(id) : first(id) + ' · all clear';

/* ── Money totals (all time, old + new) ── */
const isEmi = e => e.category === 'EMI';
function uberPayoutsToOwner(from, to) {
  const ids = S.drivers.filter(d => d.uberId).map(d => d.uberId);
  return r2(sum(UBER.filter(r => r.kind === 'payout' && ids.includes(r.driverId) && r.date >= SET().uberToOwnerFrom && (!from || r.date >= from) && (!to || r.date <= to)), r => num(r.payout)));
}
/* Uber money still with Uber for one driver (not yet paid to the owner's bank).
   Uber's week runs Monday 4 AM → next Monday 4 AM and is paid out after it ends. So the latest payout in the
   uploaded reports pays everything before the Monday on/before its date; trips/Drive Pass after that are pending.
   Returns { pending, last:{date,amount}|null, next (date of next expected payout) } */
const mondayOf = s => addD(s, -((pd(s).getDay() + 6) % 7));
function uberPending(d) {
  if (!d || !d.uberId) return null;
  const from = SET().uberToOwnerFrom;
  const pays = UBER.filter(r => r.kind === 'payout' && r.driverId === d.uberId && num(r.payout) > 0).sort((a, b) => rowAt(a).localeCompare(rowAt(b)));
  const lp = pays[pays.length - 1];
  const last = lp ? { date: lp.date, amount: r2(sum(pays.filter(p => p.date === lp.date), p => num(p.payout))) } : null;
  // Paid through = start of the Uber week in which the last payout came (never before Uber money started coming to the owner)
  const cut = (last && mondayOf(last.date) + ' 04:00' > from + ' 00:00') ? mondayOf(last.date) + ' 04:00' : from + ' 00:00';
  const rows = UBER.filter(r => r.driverId === d.uberId && (r.kind === 'trip' || r.kind === 'pass') && rowAt(r) >= cut);
  const pending = r2(sum(rows, r => r.kind === 'pass' ? -num(r.pass) : num(r.paid)));   // online − Drive Pass, same as "Online → you"
  const t = today(), next = pd(t).getDay() === 1 ? t : addD(mondayOf(t), 7);
  return { pending, last, next, cut };
}
  return { S, SET, drv, first, rosterOn, account, uberPending, uberOf, shLabel, balWords, fd, fdl, mlabel, inr, inr2, esc, num, r2, sum, today, addD, pd, ymd };
};
