/* ═══════════════════════════════════════════════════════════════════
   MNS Tours — Cloudflare Worker for the NEW owner portal (v2)

   A separate worker on the SAME D1 database as the old "Car Book" app.
   It never changes the old app's data:
     • reads   app_state, ld_drivers, ld_entries  (old app)  — read-only, for import / history
     • shares  users, sessions (same logins)  and  uber_txns (Uber trips; INSERT OR IGNORE only)
     • writes  only its own table  t2_state

   Cloudflare setup (once):
     Workers & Pages → Create → Worker → name "mns-tours" → Deploy → Edit code → paste this file → Deploy
     Settings → Bindings → Add → D1 database → variable name  DB  → database  mns_enterprises

   Endpoints (Authorization: Bearer <token> from /login)
     POST /login   {mobile, password}       same mobile + PIN/password as the old app
     POST /logout
     GET  /me
     GET  /state                            owner, viewer   → {data, savedAt}  (data null = first run)
     PUT  /state   {data, savedAt, force?}   owner           → {savedAt}   409 if someone saved in between
     GET  /old                              owner, viewer   → old app data (read-only) for import / history
     GET  /driver                           any login       → only that driver's data (his installed app)
     GET  /uber                             owner, viewer   → all saved Uber rows
     POST /uber    {driverId, rows:[…]}     owner           → rows with a new Uber transaction id are added
   ═══════════════════════════════════════════════════════════════════ */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS } });
const mobile10 = m => String(m || '').replace(/\D/g, '').slice(-10);
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const randomHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const now = () => new Date().toISOString();
const isYmd = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const money = v => Math.round(Number(v) * 100) / 100 || 0;

async function hashPassword(password, salt) {   // same as the old worker, so the same PINs work
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, key, 256);
  return hex(bits);
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (!env.DB) return json({ error: 'D1 binding "DB" is missing (Settings → Bindings → D1 → DB)' }, 500);
    const DB = env.DB;
    await DB.prepare('CREATE TABLE IF NOT EXISTS t2_state (id INTEGER PRIMARY KEY, data TEXT NOT NULL, saved_at TEXT NOT NULL)').run();

    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const body = ['POST', 'PUT'].includes(req.method) ? await req.json().catch(() => ({})) : {};
    const err = (msg, status) => json({ error: msg }, status);

    const bearer = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const me = bearer ? await DB.prepare(
      "SELECT u.mobile, u.name, COALESCE(u.role, 'owner') AS role FROM sessions s JOIN users u ON u.mobile = s.mobile WHERE s.token = ?1")
      .bind(bearer).first() : null;
    const isOwner = me && me.role === 'owner', canView = me && (me.role === 'owner' || me.role === 'viewer');

    try {
      if (path === '/') return json({ ok: true, app: 'MNS Tours (v2)' });

      if (path === '/login' && req.method === 'POST') {
        const m = mobile10(body.mobile), pw = String(body.password || '').trim();
        if (m.length !== 10 || !pw) return err('Enter your 10-digit mobile number and PIN', 400);
        const user = await DB.prepare('SELECT * FROM users WHERE mobile = ?1').bind(m).first();
        if (!user) return err('Wrong mobile number or PIN', 401);
        if (user.lock_until && user.lock_until > now()) return err('Too many wrong attempts. Try again in 15 minutes.', 429);
        if (await hashPassword(pw, user.salt) !== user.hash) {
          const fails = (user.fails || 0) + 1, lock = fails >= 5 ? new Date(Date.now() + 15 * 60000).toISOString() : null;
          await DB.prepare('UPDATE users SET fails = ?1, lock_until = ?2 WHERE mobile = ?3').bind(lock ? 0 : fails, lock, m).run();
          return err(lock ? 'Too many wrong attempts. Try again in 15 minutes.' : 'Wrong mobile number or PIN', 401);
        }
        await DB.prepare('UPDATE users SET fails = 0, lock_until = NULL WHERE mobile = ?1').bind(m).run();
        const token = randomHex(32);
        await DB.prepare('INSERT INTO sessions (token, mobile, created_at) VALUES (?1, ?2, ?3)').bind(token, m, now()).run();
        return json({ token, name: user.name, mobile: m, role: user.role || 'owner' });
      }
      if (path === '/logout' && req.method === 'POST') {
        if (bearer) await DB.prepare('DELETE FROM sessions WHERE token = ?1').bind(bearer).run();
        return json({ ok: true });
      }
      if (!me) return err('Please log in', 401);
      if (path === '/me') return json(me);

      /* Driver's own screen (the old installed app, driver.html, reads this with the same login).
         Only HIS part of the data: his record, the shift pattern, his payments + old lines, his Uber rows.
         Expenses, loan, partners and the other driver's money are never sent.
         Owner/viewer can preview a driver with ?id=<driverId>. */
      if (path === '/driver' && req.method === 'GET') {
        const r = await DB.prepare('SELECT data, saved_at FROM t2_state WHERE id = 1').first();
        if (!r) return err('Not set up yet', 404);
        const S = JSON.parse(r.data), ds = S.drivers || [];
        const d = canView && url.searchParams.get('id') ? ds.find(x => x.id === url.searchParams.get('id'))
          : ds.find(x => x.active !== false && mobile10(x.phone) === me.mobile && me.mobile.length === 10);
        if (!d) return err('No driver with this mobile number in the new app', 404);
        const mine = a => (a || []).filter(x => x.driverId === d.id);
        const data = {
          settings: S.settings, roster: S.roster || [], slots: S.slots || {},
          drivers: ds.map(x => x.id === d.id ? { id: d.id, name: d.name, phone: d.phone, uberId: d.uberId || '', active: d.active }
                                             : { id: x.id, name: String(x.name || '').split(' ')[0], active: x.active }),   // others: first name only (shift labels)
          payments: mine(S.payments), history: mine(S.history),
        };
        const uber = d.uberId ? ((await DB.prepare('SELECT id, driver_id AS driverId, date, time, kind, trip_id AS tripId, descr AS "desc", paid, earnings, fare, tip, toll, cash, pass, payout ' +
          'FROM uber_txns WHERE driver_id = ?1 ORDER BY date, time').bind(d.uberId).all()).results || []) : [];
        return json({ driverId: d.id, data, uber, savedAt: r.saved_at });
      }
      if (!canView) return err('This app is for the owner. Use your own screen in the old app.', 403);

      if (path === '/state' && req.method === 'GET') {
        const r = await DB.prepare('SELECT data, saved_at FROM t2_state WHERE id = 1').first();
        return json(r ? { data: JSON.parse(r.data), savedAt: r.saved_at } : { data: null, savedAt: null });
      }
      if (path === '/state' && req.method === 'PUT') {
        if (!isOwner) return err('View-only login', 403);
        if (!body.data || typeof body.data !== 'object') return err('No data', 400);
        const r = await DB.prepare('SELECT saved_at FROM t2_state WHERE id = 1').first();
        if (r && !body.force && body.savedAt !== r.saved_at) return json({ error: 'Changed on another device', savedAt: r.saved_at }, 409);
        const t = now();
        await DB.prepare('INSERT INTO t2_state (id, data, saved_at) VALUES (1, ?1, ?2) ON CONFLICT(id) DO UPDATE SET data = ?1, saved_at = ?2')
          .bind(JSON.stringify(body.data), t).run();
        return json({ ok: true, savedAt: t });
      }

      if (path === '/old' && req.method === 'GET') {   // read-only copy of the old app's data
        const st = await DB.prepare('SELECT data, saved_at FROM app_state WHERE id = 1').first();
        const all = async sql => ((await DB.prepare(sql).all()).results || []);
        return json({
          state: st ? JSON.parse(st.data) : null, savedAt: st ? st.saved_at : null,
          ldDrivers: await all('SELECT id, name, mobile, rent, start_date AS startDate, end_date AS endDate, manager_mobile AS managerMobile, shifts FROM ld_drivers'),
          ldEntries: await all('SELECT id, driver_id AS driverId, date, kind, platform, amount, note, created_by AS createdBy, created_at AS createdAt FROM ld_entries WHERE deleted = 0 ORDER BY date, created_at'),
        });
      }

      if (path === '/uber' && req.method === 'GET') {
        const rows = (await DB.prepare('SELECT id, driver_id AS driverId, date, time, kind, trip_id AS tripId, descr AS "desc", paid, earnings, fare, tip, toll, cash, pass, payout ' +
          'FROM uber_txns ORDER BY date, time').all()).results || [];
        return json({ rows });
      }
      if (path === '/uber' && req.method === 'POST') {
        if (!isOwner) return err('View-only login', 403);
        const rows = Array.isArray(body.rows) ? body.rows.slice(0, 3000) : [], drv = String(body.driverId || '').slice(0, 40);
        if (!drv) return err('Pick the driver', 400);
        const K = ['trip', 'pass', 'payout', 'other'], t = now(), by = me.name || me.mobile;
        const ok = rows.filter(r => r && /^[\w-]{8,64}$/.test(String(r.id || '')) && isYmd(r.date) && K.includes(r.kind));
        const stmts = ok.map(r => DB.prepare('INSERT OR IGNORE INTO uber_txns (id, driver_id, date, time, kind, trip_id, descr, paid, earnings, fare, tip, toll, cash, pass, payout, uploaded_by, created_at) ' +
            'VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)')
          .bind(String(r.id), drv, r.date, String(r.time || '').slice(0, 5), r.kind, String(r.tripId || '').slice(0, 64) || null, String(r.desc || '').slice(0, 120),
                money(r.paid), money(r.earnings), money(r.fare), money(r.tip), money(r.toll), money(r.cash), money(r.pass), money(r.payout), by, t));
        const before = (await DB.prepare('SELECT COUNT(*) AS n FROM uber_txns').first()).n;
        for (let i = 0; i < stmts.length; i += 50) await DB.batch(stmts.slice(i, i + 50));
        const after = (await DB.prepare('SELECT COUNT(*) AS n FROM uber_txns').first()).n;
        return json({ ok: true, added: after - before, skipped: ok.length - (after - before) });
      }
      return err('Not found', 404);
    } catch (e) {
      return err('Server error: ' + (e && e.message || e), 500);
    }
  },
};
