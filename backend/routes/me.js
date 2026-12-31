/**
 * The employee's own attendance app.  Everything is under /api/me.
 *   POST /login           { emp_code, password }            -> token (valid 7 days)
 *   POST /change-password { current, next }
 *   GET  /home            today: punches, status, rules the phone needs
 *   POST /punch           { kind:'in'|'out', lat, lng, accuracy, photo, device_id, client_id, client_time }
 *   GET  /dashboard?month=YYYY-MM    calendar, counts, hours of the last 7 days
 *   GET/POST /requests               my requests; send leave / regularise / permission / overtime
 *   POST /requests/:id/cancel
 *   GET  /payslips, GET /payslips/:month.pdf
 *   GET  /team/today, /team/requests, POST /team/requests/:id/decide     (only for a supervisor / admin whose login is linked to this employee)
 */
const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const supabase = require('../config/supabase');
const { JWT_SECRET } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');
const { serverError } = require('../utils/http');
const { detectImage, BUCKET, ensureBucket } = require('../utils/photos');
const P = require('../utils/payroll');
const A = require('../utils/attendance');
const B = require('../utils/batha');
const S = require('../utils/attendanceStore');

const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const SETUP = 'Attendance needs a one-time database update. Run run-in-supabase-23-attendance.sql in Supabase > SQL Editor.';
const isSetup = e => !!e && !/(violates|null value|duplicate key)/i.test(String(e.message || '')) && /(attendance_|pw_hash|must_change_pw|payroll_employees)/i.test(String(e.message || '')) && (/(schema cache|does not exist|relation|column)/i.test(String(e.message || '')) || ['PGRST200', 'PGRST204', 'PGRST205', '42P01', '42703'].includes(e.code));
const fail = (res, e, where) => (e && e.user ? bad(res, e.message) : isSetup(e) ? res.status(503).json({ error: SETUP, setup_required: true }) : serverError(res, e, where));
const pwTag = emp => (emp.pw_hash ? emp.pw_hash.slice(-8) : 'init');
const ID_RE = /^[0-9a-zA-Z-]{1,64}$/;

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many sign-in attempts. Please try again in a few minutes.' } });

router.post('/login', loginLimiter, async (req, res) => {
  try {
    const code = String((req.body && req.body.emp_code) || '').trim().toUpperCase(), password = String((req.body && req.body.password) || '');
    if (!code || !password) return bad(res, 'Enter your Employee ID and password.');
    const { data: emp, error } = await supabase.from('payroll_employees').select('*').eq('emp_code', code).maybeSingle();
    if (error) throw error;
    const wrong = () => bad(res, 'Employee ID or password is not correct.', 401);
    if (!emp || emp.status !== 'active') return wrong();
    if (emp.locked_until && new Date(emp.locked_until) > new Date()) return bad(res, `Too many wrong tries. Try again after ${Math.ceil((new Date(emp.locked_until) - Date.now()) / 60000)} minute(s), or ask the Admin to reset your password.`, 429);
    const phone = A.DAYS_PHONE(emp.phone), rules = await A.loadRules();
    let ok = false;
    if (emp.pw_hash) ok = await bcrypt.compare(password, emp.pw_hash);
    else { if (!phone) return bad(res, 'No phone number is saved for you. Ask the Admin to add it.', 403); ok = A.DAYS_PHONE(password) === phone && password.replace(/\D/g, '').length >= 10; }
    if (!ok) {
      const fails = (emp.login_fails || 0) + 1, patch = { login_fails: fails };
      if (fails >= rules.max_login_fails) { patch.locked_until = new Date(Date.now() + rules.lock_minutes * 60000).toISOString(); patch.login_fails = 0; }
      await supabase.from('payroll_employees').update(patch).eq('id', emp.id);
      await logActivity(req, { category: 'auth', action: 'login_failed', entityLabel: `Employee sign-in failed (${code})`, user: { id: emp.id, name: emp.name, role: 'employee' } });
      return wrong();
    }
    await supabase.from('payroll_employees').update({ login_fails: 0, locked_until: null, last_login_at: new Date().toISOString() }).eq('id', emp.id);
    await logActivity(req, { category: 'auth', action: 'login', entityLabel: 'Employee signed in', user: { id: emp.id, name: emp.name, role: 'employee' } });
    const token = jwt.sign({ eid: emp.id, kind: 'emp', pv: pwTag(emp) }, JWT_SECRET, { algorithm: 'HS256', expiresIn: `${rules.session_days}d` });
    res.json({ success: true, token, must_change_password: emp.must_change_pw !== false, employee: { id: emp.id, emp_code: emp.emp_code, name: emp.name } });
  } catch (e) { fail(res, e, 'POST /me/login'); }
});

/** Everything below needs the employee's token. */
async function requireEmp(req, res, next) {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return bad(res, 'Please sign in.', 401);
  let pl; try { pl = jwt.verify(h.split(' ')[1], JWT_SECRET, { algorithms: ['HS256'] }); } catch { return bad(res, 'Your session has ended. Please sign in again.', 401); }
  if (pl.kind !== 'emp' || !pl.eid) return bad(res, 'Please sign in.', 401);
  try {
    const { data: emp, error } = await supabase.from('payroll_employees').select('*').eq('id', pl.eid).maybeSingle();
    if (error) throw error;
    if (!emp || emp.status !== 'active' || pwTag(emp) !== pl.pv) return bad(res, 'Your session has ended. Please sign in again.', 401);
    req.emp = emp; req.actor = { id: emp.id, name: emp.name, role: 'employee' };
    next();
  } catch (e) { fail(res, e, 'requireEmp'); }
}
router.use(requireEmp);
const mustBeReady = (req, res, next) => (req.emp.must_change_pw !== false && !/change-password$/.test(req.path) ? bad(res, 'Please set a new password first.', 403) : next());
router.use(mustBeReady);

router.post('/change-password', async (req, res) => {
  try {
    const cur = String((req.body && req.body.current) || ''), next = String((req.body && req.body.next) || '');
    const emp = req.emp, phone = A.DAYS_PHONE(emp.phone);
    const okCur = emp.pw_hash ? await bcrypt.compare(cur, emp.pw_hash) : A.DAYS_PHONE(cur) === phone;
    if (!okCur) return bad(res, 'Your current password is not correct.');
    const minPw = (await A.loadRules()).min_password_length; if (next.length < minPw || next.length > 40) return bad(res, `The new password must be ${minPw} to 40 characters.`);
    if (/\s/.test(next)) return bad(res, 'The password cannot contain spaces.');
    if (A.DAYS_PHONE(next) === phone || next === emp.emp_code) return bad(res, 'Choose a password that is not your phone number or Employee ID.');
    const hash = await bcrypt.hash(next, 10);
    const { error } = await supabase.from('payroll_employees').update({ pw_hash: hash, must_change_pw: false, login_fails: 0 }).eq('id', emp.id);
    if (error) throw error;
    await logActivity(req, { category: 'auth', action: 'password_changed', entityLabel: 'Employee changed password', user: req.actor });
    const token = jwt.sign({ eid: emp.id, kind: 'emp', pv: hash.slice(-8) }, JWT_SECRET, { algorithm: 'HS256', expiresIn: `${(await A.loadRules()).session_days}d` });
    res.json({ success: true, token });
  } catch (e) { fail(res, e, 'POST /me/change-password'); }
});

const publicEmp = e => ({ id: e.id, emp_code: e.emp_code, name: e.name, designation: e.designation, site: e.site, phone: e.phone, joined_on: String(e.joined_on).slice(0, 10) });
async function teamScope(emp) {
  if (!emp.user_id) return null;
  const { data: u, error } = await supabase.from('users').select('id, name, role, active').eq('id', emp.user_id).maybeSingle();
  if (error) throw error;
  if (!u || u.active === false) return null;
  const all = u.role === 'admin' || u.role === 'owner' || !emp.site;
  return { user: u, all, allows: e => all || e.site === emp.site };
}

router.get('/home', async (req, res) => {
  try {
    const rules = await A.loadRules(), now = Date.now(), today = A.istParts(now).date;
    const [punches, sites, scope] = await Promise.all([S.punchesBetween(req.emp.id, today, today), S.sitesWithLocation(), teamScope(req.emp)]);
    const day = A.dayResult(punches, rules);
    res.json({ success: true, employee: publicEmp(req.emp), today, server_time: new Date(now).toISOString(),
      punches: punches.map(p => ({ id: p.id, kind: p.kind, at: p.punched_at, site: p.site, distance_m: p.distance_m, offline: p.offline })),
      state: day.open ? 'in' : day.last ? 'done' : 'out', hours: day.hours, late: day.late, status: day.status,
      rules: { selfie_required: rules.selfie_required, geofence_on: rules.geofence_on, device_lock: rules.device_lock, late_after: A.lateLimit(rules), offline_allowed: rules.offline_allowed, muster_days_back: rules.muster_days_back, allow_muster: rules.allow_muster, min_password_length: rules.min_password_length, allow: { leave: rules.allow_leave, regularise: rules.allow_regularise, permission: rules.allow_permission, overtime: rules.allow_overtime } },
      sites: sites.filter(s => s.lat !== null && s.lat !== undefined).map(s => ({ name: s.name, lat: Number(s.lat), lng: Number(s.lng), radius_m: Number(s.radius_m) || rules.radius_m })),
      team: !!scope, batha: await bathaVisible(req.emp) });
  } catch (e) { fail(res, e, 'GET /me/home'); }
});

const DATAURL = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;
async function savePunchPhoto(dataUrl) {
  const m = DATAURL.exec(String(dataUrl || '')); if (!m) throw S.userErr('The photo could not be read. Please take it again.');
  const buf = Buffer.from(m[1], 'base64'); if (buf.length > 600 * 1024) throw S.userErr('The photo is too large. Please take it again.');
  const kind = detectImage(buf); if (!kind) throw S.userErr('That file is not a photo.');
  const d = new Date(), path = `punch/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}.${kind.ext}`;
  const send = () => supabase.storage.from(BUCKET).upload(path, buf, { contentType: kind.type, cacheControl: '3600', upsert: false });
  let { error } = await send();
  if (error && /bucket/i.test(String(error.message || ''))) { if (await ensureBucket()) ({ error } = await send()); }
  if (error) throw error;
  return path;
}
router.post('/punch', async (req, res) => {
  try {
    const b = req.body || {}, emp = req.emp, rules = await A.loadRules();
    const kind = b.kind; if (kind !== 'in' && kind !== 'out') return bad(res, 'Choose punch in or punch out.');
    const device = String(b.device_id || '').slice(0, 64); if (!/^[0-9a-zA-Z-]{8,64}$/.test(device)) return bad(res, 'This phone could not be identified. Please reload the page.');
    const clientId = b.client_id ? String(b.client_id).slice(0, 64) : null; if (clientId && !ID_RE.test(clientId)) return bad(res, 'Invalid request.');
    if (clientId) { const { data: dup } = await supabase.from('attendance_punches').select('id, kind, punched_at').eq('client_id', clientId).maybeSingle(); if (dup) return res.json({ success: true, duplicate: true, kind: dup.kind, at: dup.punched_at }); }
    // when: the phone's clock is trusted only for a punch that was waiting for the network (and never in the future or older than 36 hours)
    let when = Date.now(), offline = false;
    if (b.client_time) { const t = Date.parse(b.client_time); if (rules.offline_allowed && Number.isFinite(t) && t < Date.now() - 120000 && t > Date.now() - rules.offline_max_hours * 3600000) { when = t; offline = true; } }
    const date = A.istParts(when).date;
    if (rules.device_lock) {
      if (emp.device_id && emp.device_id !== device) return bad(res, 'This is not your registered phone. Ask the Admin to allow your new phone.', 403);
      if (!emp.device_id) { const { error } = await supabase.from('payroll_employees').update({ device_id: device }).eq('id', emp.id); if (error) throw error; }
    }
    const lat = Number(b.lat), lng = Number(b.lng), hasLoc = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && b.lat !== null && b.lat !== '';
    let site = '', dist = null, flagNote = '';
    const acc = Number(b.accuracy); if (hasLoc && rules.max_accuracy_m > 0 && Number.isFinite(acc) && acc > rules.max_accuracy_m) return bad(res, `Your location is not accurate enough (about ${Math.round(acc)} m). Move to open sky, wait a few seconds and try again.`);
    const sites = await S.sitesWithLocation(), near = hasLoc ? A.nearestSite(sites, lat, lng, rules) : null;
    if (rules.geofence_on) {
      if (!hasLoc) return bad(res, 'Your location is needed to punch. Turn on location for this website and try again.');
      if (near) { if (near.distance > near.allow) { if (rules.outside_action !== 'flag') return bad(res, `You are ${near.distance} m from ${near.name}. You can punch only within ${near.allow} m of a site.`, 403); flagNote = `Outside site: ${near.distance} m from ${near.name}`; } site = near.name; dist = near.distance; }
    } else if (near) { site = near.name; dist = near.distance; }
    if (!site) site = emp.site || '';
    const existing = await S.punchesBetween(emp.id, date, date), day = A.dayResult(existing, rules);
    if (kind === 'in' && day.first) return bad(res, 'You have already punched in today.', 409);
    if (kind === 'out' && !day.first) return bad(res, 'Punch in first.', 409);
    if (kind === 'out' && rules.min_minutes_before_out > 0 && when - new Date(day.first.punched_at).getTime() < rules.min_minutes_before_out * 60000) return bad(res, `Wait at least ${rules.min_minutes_before_out} minute(s) after punching in before you punch out.`, 409);
    let photo = null;
    if (rules.selfie_required && !b.photo) return bad(res, 'Please take a selfie to punch.');
    if (b.photo) photo = await savePunchPhoto(b.photo);
    const row = { employee_id: emp.id, att_date: date, kind, punched_at: new Date(when).toISOString(), site, lat: hasLoc ? lat : null, lng: hasLoc ? lng : null, accuracy_m: Number.isFinite(Number(b.accuracy)) ? Math.round(Number(b.accuracy)) : null, distance_m: dist, photo_path: photo, device_id: device, offline, client_id: clientId, note: flagNote || '' };
    const { error } = await supabase.from('attendance_punches').insert(row);
    if (error) { if (error.code === '23505') return res.json({ success: true, duplicate: true }); throw error; }
    const sync = await S.syncDay(emp, date, rules);
    await logActivity(req, { category: 'payroll', action: kind === 'in' ? 'punch_in' : 'punch_out', entityType: 'attendance', entityLabel: `${emp.emp_code} punched ${kind}${site ? ' at ' + site : ''}${offline ? ' (sent later)' : ''}`, user: req.actor });
    res.json({ success: true, kind, at: row.punched_at, site, distance_m: dist, status: sync.result.status, hours: sync.result.hours, late: sync.result.late });
  } catch (e) { fail(res, e, 'POST /me/punch'); }
});

/* ── Batha (daily allowance): punch in / out with a photo, paid half or full by the hours worked ── */
const BATHA_SETUP = 'Batha needs a one-time database update. Run run-in-supabase-25-batha.sql (and run-in-supabase-26-batha-requests.sql) in Supabase > SQL Editor, then try again.';
const isBathaSetup = e => !!e && /(batha_)/i.test(String(e.message || '')) && (/(schema cache|does not exist|relation|column)/i.test(String(e.message || '')) || ['PGRST200', 'PGRST204', 'PGRST205', '42P01', '42703'].includes(e.code));
const failB = (res, e, where) => (e && e.user ? bad(res, e.message) : isBathaSetup(e) ? res.status(503).json({ error: BATHA_SETUP, setup_required: true }) : serverError(res, e, where));
async function bathaVisible(emp) {
  try { const r = await B.loadBatha(); return !!r.enabled && B.hasRates(emp); } catch { return false; }
}
const OPEN_MAX_MS = 20 * 3600000;
router.get('/batha', async (req, res) => {
  try {
    const emp = req.emp, rules = await B.loadBatha(), now = Date.now(), today = A.istParts(now).date, yday = A.istParts(now - 86400000).date;
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.month || '')) ? String(req.query.month) : today.slice(0, 7);
    let from = P.dayOf(month, 1), to = P.dayOf(month, P.daysInMonth(month));
    const qf = String(req.query.from || ''), qt = String(req.query.to || '');      // a week (or any short period) instead of a month
    if (P.validDay(qf) && P.validDay(qt) && qt >= qf && B.addDays(qf, 62) >= qt) { from = qf; to = qt; }
    const [recent, mp, md] = await Promise.all([B.punchesBetween(emp.id, yday, today), B.punchesBetween(emp.id, from, to), B.daysBetween(emp.id, from, to)]);
    const by = {}; recent.forEach(p => { (by[p.batha_date] = by[p.batha_date] || []).push(p); });
    let open = null; [yday, today].forEach(d => { const s = B.sessionOf(by[d] || []); if (s.open && now - new Date(s.first.punched_at).getTime() < OPEN_MAX_MS) open = { date: d, since: s.first.punched_at }; });
    const ts = B.sessionOf(by[today] || []), td = md.find(x => String(x.batha_date).slice(0, 10) === today) || null;
    const pm = {}; mp.forEach(p => { (pm[p.batha_date] = pm[p.batha_date] || []).push(p); });
    const days = md.map(x => { const d = String(x.batha_date).slice(0, 10), s = B.sessionOf(pm[d] || []); return { date: d, hours: Number(x.hours) || 0, status: x.status, amount: Number(x.amount) || 0, in: s.first ? s.first.punched_at : null, out: s.last ? s.last.punched_at : null, site: x.site || '', by_admin: x.source === 'admin' }; }).sort((a, b) => (a.date < b.date ? 1 : -1));
    const tot = { half: 0, full: 0, hours: 0, amount: 0 }; days.forEach(d => { if (d.status === 'half') tot.half++; if (d.status === 'full') tot.full++; tot.hours += d.hours; tot.amount += d.amount; });
    tot.hours = Math.round(tot.hours * 100) / 100; tot.amount = Math.round(tot.amount * 100) / 100;
    res.json({ success: true, today, server_time: new Date(now).toISOString(), month,
      rules: { enabled: rules.enabled, photo_required: rules.photo_required, location_required: rules.location_required, min_hours: rules.min_hours, half_up_to_hours: rules.half_up_to_hours, full_day_hours: rules.full_day_hours, allow_missed_punch: rules.allow_missed_punch, request_days_back: rules.request_days_back },
      rates: { half: Number(emp.batha_half) || 0, full: Number(emp.batha_full) || 0 },
      range: { from, to }, state: open ? 'in' : ts.last ? 'done' : 'out', open, in_at: ts.first ? ts.first.punched_at : (open ? open.since : null), out_at: ts.last ? ts.last.punched_at : null,
      today_day: td ? { hours: Number(td.hours) || 0, status: td.status, amount: Number(td.amount) || 0 } : null, days, totals: tot });
  } catch (e) { failB(res, e, 'GET /me/batha'); }
});
router.post('/batha/punch', async (req, res) => {
  try {
    const b = req.body || {}, emp = req.emp, rules = await B.loadBatha(), att = await A.loadRules();
    if (!rules.enabled) return bad(res, 'Batha is switched off. Please ask the Admin.', 403);
    if (!B.hasRates(emp)) return bad(res, 'No batha amount has been set for you yet. Please ask the Admin.', 403);
    const kind = b.kind; if (kind !== 'in' && kind !== 'out') return bad(res, 'Choose punch in or punch out.');
    const device = String(b.device_id || '').slice(0, 64); if (!/^[0-9a-zA-Z-]{8,64}$/.test(device)) return bad(res, 'This phone could not be identified. Please reload the page.');
    const clientId = b.client_id ? String(b.client_id).slice(0, 64) : null; if (clientId && !ID_RE.test(clientId)) return bad(res, 'Invalid request.');
    if (clientId) { const { data: dup } = await supabase.from('batha_punches').select('id, kind, punched_at').eq('client_id', clientId).maybeSingle(); if (dup) return res.json({ success: true, duplicate: true, kind: dup.kind, at: dup.punched_at }); }
    if (att.device_lock && emp.device_id && emp.device_id !== device) return bad(res, 'This is not your registered phone. Ask the Admin to allow your new phone.', 403);
    const lat = Number(b.lat), lng = Number(b.lng), hasLoc = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && b.lat !== null && b.lat !== '';
    if (rules.location_required && !hasLoc) return bad(res, 'Your location is needed for batha. Turn on location for this website and try again.');
    if (rules.photo_required && !b.photo) return bad(res, 'Please take a photo as proof for batha.');
    const now = Date.now(), today = A.istParts(now).date, yday = A.istParts(now - 86400000).date;
    const recent = await B.punchesBetween(emp.id, yday, today), by = {}; recent.forEach(p => { (by[p.batha_date] = by[p.batha_date] || []).push(p); });
    let date = today, first = null;
    if (kind === 'in') {
      const t = B.sessionOf(by[today] || []);
      if (t.first && !t.last) return bad(res, 'You have already punched in for batha. Punch out when you finish.', 409);
      if (t.first && t.last) return bad(res, 'You have already completed batha for today.', 409);
      const y = B.sessionOf(by[yday] || []); if (y.open && now - new Date(y.first.punched_at).getTime() < OPEN_MAX_MS) return bad(res, 'You have not punched out of your last batha. Punch out first.', 409);
    } else {
      const cands = [yday, today].map(d => ({ d, s: B.sessionOf(by[d] || []) })).filter(x => x.s.open && now - new Date(x.s.first.punched_at).getTime() < OPEN_MAX_MS);
      if (!cands.length) return bad(res, 'Punch in for batha first.', 409);
      const c = cands[cands.length - 1]; date = c.d; first = c.s.first;
      if (now - new Date(first.punched_at).getTime() < 2 * 60000) return bad(res, 'Wait a minute or two after punching in before you punch out.', 409);
    }
    let photo = null; if (b.photo) photo = await savePunchPhoto(b.photo);
    let site = emp.site || ''; if (hasLoc) { const near = A.nearestSite(await S.sitesWithLocation(), lat, lng, att); if (near && near.distance <= near.allow) site = near.name; }
    const row = { employee_id: emp.id, batha_date: date, kind, punched_at: new Date(now).toISOString(), site, lat: hasLoc ? lat : null, lng: hasLoc ? lng : null, accuracy_m: Number.isFinite(Number(b.accuracy)) ? Math.round(Number(b.accuracy)) : null, photo_path: photo, device_id: device, client_id: clientId, note: '' };
    const { error } = await supabase.from('batha_punches').insert(row);
    if (error) { if (error.code === '23505') return res.json({ success: true, duplicate: true }); throw error; }
    const sync = kind === 'out' ? await B.syncDay(emp, date, rules) : { row: null };
    await logActivity(req, { category: 'payroll', action: kind === 'in' ? 'batha_in' : 'batha_out', entityType: 'batha', entityLabel: `${emp.emp_code} batha ${kind}${site ? ' at ' + site : ''}`, user: req.actor });
    res.json({ success: true, kind, at: row.punched_at, site, date, hours: sync.row ? Number(sync.row.hours) : null, status: sync.row ? sync.row.status : null, amount: sync.row ? Number(sync.row.amount) : null });
  } catch (e) { failB(res, e, 'POST /me/batha/punch'); }
});

router.get('/batha/slip.pdf', async (req, res) => {
  try {
    const from = String(req.query.from || ''), to = String(req.query.to || '');
    if (!P.validDay(from) || !P.validDay(to) || to < from || B.addDays(from, 62) < to) return bad(res, 'Choose a week or a month.');
    const slips = await B.slipsFor({ from, to, employee_id: req.emp.id }); if (!slips.length) return bad(res, 'There is no batha in that period yet.', 404);
    const cfg = await S.payrollConfig(), pdf = await require('../utils/bathaSlip').build(slips, cfg.company_name || 'Sri Charan Constructions');
    res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="Batha-${req.emp.emp_code}-${from}-to-${to}.pdf"`); res.send(pdf);
  } catch (e) { failB(res, e, 'GET /me/batha/slip.pdf'); }
});
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
router.get('/batha/requests', async (req, res) => {
  try {
    const { data, error } = await supabase.from('batha_requests').select('*').eq('employee_id', req.emp.id).order('created_at', { ascending: false }).limit(40); if (error) throw error;
    res.json({ success: true, data: (data || []).map(r => ({ id: r.id, status: r.status, date: String(r.batha_date).slice(0, 10), in_time: r.in_time, out_time: r.out_time, reason: r.reason, decision_note: r.decision_note || '', decided_by: r.decided_by || '' })) });
  } catch (e) { failB(res, e, 'GET /me/batha/requests'); }
});
router.post('/batha/requests', async (req, res) => {
  try {
    const b = req.body || {}, rules = await B.loadBatha(), emp = req.emp, today = A.istParts(Date.now()).date, nowTime = A.istParts(Date.now()).time;
    if (!rules.enabled || !B.hasRates(emp)) return bad(res, 'Batha is not available for you.', 403);
    if (!rules.allow_missed_punch) return bad(res, 'Missed punch requests are switched off. Please ask the Admin.', 403);
    const date = String(b.date || ''), inT = String(b.in_time || ''), outT = String(b.out_time || ''), reason = String(b.reason || '').trim().slice(0, 200);
    if (!P.validDay(date) || date > today) return bad(res, 'Choose a date that is today or earlier.');
    if (date < B.addDays(today, -rules.request_days_back)) return bad(res, `You can ask for a missed punch up to ${rules.request_days_back} days back.`);
    if (!HHMM.test(inT) || !HHMM.test(outT)) return bad(res, 'Enter the in time and the out time.');
    if (date === today && (inT > nowTime || (outT > inT && outT > nowTime))) return bad(res, 'The time cannot be later than the time now.');
    if (inT === outT) return bad(res, 'The in time and out time cannot be the same.');
    if (reason.length < 3) return bad(res, 'Write a short reason (at least 3 letters).');
    const { data: live, error: le } = await supabase.from('batha_requests').select('id, status').eq('employee_id', emp.id).eq('batha_date', date).in('status', ['pending', 'approved']).limit(1); if (le) throw le;
    if (live && live.length) return bad(res, live[0].status === 'pending' ? 'You already have a request for that date waiting for the Admin. Withdraw it first to send a new one.' : 'A request for that date was already approved. Ask the Admin to cancel it first.', 409);
    const s = B.sessionOf(await B.punchesBetween(emp.id, date, date)); if (s.first && s.last) return bad(res, 'That day already has a complete batha punch.', 409);
    const { data, error } = await supabase.from('batha_requests').insert({ employee_id: emp.id, batha_date: date, in_time: inT, out_time: outT, reason, status: 'pending', decision_note: '' }).select().single(); if (error) throw error;
    await logActivity(req, { category: 'payroll', action: 'batha_request', entityType: 'batha', entityLabel: `${emp.emp_code} missed batha punch ${date} ${inT}-${outT}`, user: req.actor });
    res.json({ success: true, id: data.id });
  } catch (e) { failB(res, e, 'POST /me/batha/requests'); }
});
router.post('/batha/requests/:id/cancel', async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return bad(res, 'Request not found.', 404);
    const { data: r, error } = await supabase.from('batha_requests').select('id, status').eq('id', req.params.id).eq('employee_id', req.emp.id).maybeSingle(); if (error) throw error;
    if (!r) return bad(res, 'Request not found.', 404); if (r.status !== 'pending') return bad(res, 'Only a request that is waiting can be withdrawn.', 409);
    const { error: ue } = await supabase.from('batha_requests').update({ status: 'cancelled', decided_by: 'Employee', decided_at: new Date().toISOString() }).eq('id', r.id); if (ue) throw ue;
    res.json({ success: true });
  } catch (e) { failB(res, e, 'POST /me/batha/requests/cancel'); }
});

router.get('/dashboard', async (req, res) => {
  try {
    const month = String(req.query.month || P.todayIST().slice(0, 7)); if (!P.validMonth(month)) return bad(res, 'Choose a valid month.');
    const [cfg, rules] = await Promise.all([S.payrollConfig(), A.loadRules()]), from = P.dayOf(month, 1), to = P.dayOf(month, P.daysInMonth(month));
    const [{ data: att, error }, punches] = await Promise.all([supabase.from('payroll_attendance').select('att_date, status, ot_hours').eq('employee_id', req.emp.id).gte('att_date', from).lte('att_date', to), S.punchesBetween(req.emp.id, from, to)]);
    if (error) throw error;
    const days = {}, counts = { present: 0, absent: 0, half: 0, leave: 0, late: 0, ot_hours: 0 };
    (att || []).forEach(r => { const d = String(r.att_date).slice(0, 10); days[d] = r.status; if (r.status === 'P') counts.present++; else if (r.status === 'A') counts.absent++; else if (r.status === 'H') counts.half++; else if (r.status === 'L') counts.leave++; counts.ot_hours += Number(r.ot_hours) || 0; });
    const by = {}; punches.forEach(p => { (by[p.att_date] = by[p.att_date] || []).push(p); });
    const hours = {}; Object.keys(by).forEach(d => { const r = A.dayResult(by[d], rules); hours[d] = r.hours; if (r.late) counts.late++; });
    const last7 = []; for (let i = 6; i >= 0; i--) { const d = A.istParts(Date.now() - i * 86400000).date; last7.push({ date: d, hours: hours[d] !== undefined ? hours[d] : null }); }
    const wantLast7 = last7.some(x => x.date.slice(0, 7) !== month) ? await (async () => { const f = last7[0].date, t = last7[6].date, ps = await S.punchesBetween(req.emp.id, f, t), g = {}; ps.forEach(p => { (g[p.att_date] = g[p.att_date] || []).push(p); }); return last7.map(x => ({ date: x.date, hours: g[x.date] ? A.dayResult(g[x.date], rules).hours : null })); })() : last7;
    res.json({ success: true, month, days, counts, last7: wantLast7, weekly_off: cfg.weekly_off, holidays: (cfg.holidays || []).filter(h => h.date.slice(0, 7) === month).map(h => ({ date: h.date, name: h.name })), joined_on: String(req.emp.joined_on).slice(0, 10), today: P.todayIST() });
  } catch (e) { fail(res, e, 'GET /me/dashboard'); }
});

/* One day in detail: every punch with its time and place. */
router.get('/day', async (req, res) => {
  try {
    const date = String(req.query.date || ''); if (!P.validDay(date)) return bad(res, 'Choose a valid date.');
    const [rules, punches] = await Promise.all([A.loadRules(), S.punchesBetween(req.emp.id, date, date)]), r = A.dayResult(punches, rules);
    const { data: att } = await supabase.from('payroll_attendance').select('status, ot_hours, note').eq('employee_id', req.emp.id).eq('att_date', date).maybeSingle();
    res.json({ success: true, date, status: att ? att.status : null, note: att ? att.note || '' : '', ot_hours: att ? Number(att.ot_hours) || 0 : 0, hours: r.hours, late: r.late, punches: punches.map(p => ({ kind: p.kind, at: p.punched_at, site: p.site || '', lat: p.lat === undefined ? null : p.lat, lng: p.lng === undefined ? null : p.lng, accuracy_m: p.accuracy_m === undefined ? null : p.accuracy_m, distance_m: p.distance_m === undefined ? null : p.distance_m, offline: !!p.offline, note: p.note || '' })) });
  } catch (e) { fail(res, e, 'GET /me/day'); }
});

/* ── requests ── */
const KINDS = ['leave', 'regularise', 'permission', 'overtime'];
router.get('/requests', async (req, res) => {
  try {
    const { data, error } = await supabase.from('attendance_requests').select('*').eq('employee_id', req.emp.id).order('created_at', { ascending: false }).limit(60);
    if (error) throw error;
    res.json({ success: true, data: (data || []).map(r => ({ ...r, date_from: String(r.date_from).slice(0, 10), date_to: String(r.date_to).slice(0, 10) })) });
  } catch (e) { fail(res, e, 'GET /me/requests'); }
});
router.post('/requests', async (req, res) => {
  try {
    const b = req.body || {}, kind = b.kind, today = P.todayIST();
    if (!KINDS.includes(kind)) return bad(res, 'Choose the kind of request.');
    const date_from = String(b.date_from || ''), date_to = String(b.date_to || b.date_from || '');
    if (!P.validDay(date_from) || !P.validDay(date_to)) return bad(res, 'Choose a valid date.');
    if (date_to < date_from) return bad(res, 'The last date cannot be before the first date.');
    const reason = P.clean(b.reason, 200); if (reason.length < 3) return bad(res, 'Write a short reason.');
    const rules = await A.loadRules(); if (!rules['allow_' + kind]) return bad(res, 'This kind of request is switched off. Please speak to the Admin.', 403);
    const row = { employee_id: req.emp.id, kind, date_from, date_to, reason, status: 'pending' };
    const ago = n => A.istParts(Date.now() - n * 86400000).date;
    if (kind === 'leave') { if ((new Date(date_to) - new Date(date_from)) / 86400000 + 1 > rules.leave_max_days) return bad(res, `A leave request can cover up to ${rules.leave_max_days} days.`); if (date_from < ago(rules.leave_days_back)) return bad(res, `Leave can be asked for dates from the last ${rules.leave_days_back} days onward.`); }
    else row.date_to = date_from;
    if (kind === 'regularise') {
      if (date_from > today) return bad(res, 'You can only fix a day that has passed.'); if (date_from < ago(rules.regularise_days_back)) return bad(res, `You can fix a missed punch from the last ${rules.regularise_days_back} days only.`);
      const t = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')); if (!t(b.in_time) || !t(b.out_time)) return bad(res, 'Enter the in time and out time (for example 08:00 and 17:30).');
      if (b.out_time <= b.in_time) return bad(res, 'The out time must be after the in time.');
      if (date_from === today && b.out_time > A.istParts(Date.now()).time) return bad(res, 'The out time cannot be later than the time now.');
      row.in_time = b.in_time; row.out_time = b.out_time;
    }
    if (kind === 'permission' || kind === 'overtime') {
      const h = Number(b.hours); const max = kind === 'overtime' ? rules.overtime_max_hours : rules.permission_max_hours; if (!Number.isFinite(h) || h < 0.5 || h > max) return bad(res, `Hours must be from 0.5 to ${max}.`);
      row.hours = h; if (date_from < ago(rules.regularise_days_back)) return bad(res, `Choose a date from the last ${rules.regularise_days_back} days or later.`);
    }
    // one live request per kind and day: a waiting or approved one must be withdrawn / cancelled by the Admin first
    const { data: open, error: eo } = await supabase.from('attendance_requests').select('id, status, date_from, date_to').eq('employee_id', req.emp.id).eq('kind', kind).in('status', ['pending', 'approved']).lte('date_from', row.date_to).gte('date_to', row.date_from).limit(1);
    if (eo) throw eo;
    if (open && open.length) return bad(res, open[0].status === 'approved' ? 'This request for that day is already approved. Ask the Admin to cancel the approval if you need to apply again.' : 'You already have a waiting request for that day. Withdraw it first if you want to send a new one.', 409);
    const { data, error } = await supabase.from('attendance_requests').insert(row).select().single();
    if (error) throw error;
    await logActivity(req, { category: 'payroll', action: 'request_sent', entityType: 'attendance', entityLabel: `${req.emp.emp_code} asked for ${kind} (${row.date_from})`, user: req.actor });
    res.json({ success: true, data });
  } catch (e) { fail(res, e, 'POST /me/requests'); }
});
router.post('/requests/:id/cancel', async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return bad(res, 'Request not found.', 404);
    const { data, error } = await supabase.from('attendance_requests').update({ status: 'cancelled' }).eq('id', req.params.id).eq('employee_id', req.emp.id).eq('status', 'pending').select('id');
    if (error) throw error; if (!data || !data.length) return bad(res, 'Only a waiting request can be withdrawn.', 409);
    res.json({ success: true });
  } catch (e) { fail(res, e, 'POST /me/requests/cancel'); }
});

/* ── pay slips ── */
router.get('/payslips', async (req, res) => {
  try {
    const { data, error } = await supabase.from('payroll_months').select('month, status').in('status', ['finalised', 'paid']).order('month', { ascending: false }).limit(24);
    if (error) throw error;
    const { data: lines } = await supabase.from('payroll_lines').select('month').eq('employee_id', req.emp.id);
    const has = new Set((lines || []).map(l => l.month));
    res.json({ success: true, months: (data || []).filter(m => has.has(m.month)).map(m => ({ month: m.month, label: P.monthName(m.month) })) });
  } catch (e) { fail(res, e, 'GET /me/payslips'); }
});
router.get('/payslips/:month.pdf', async (req, res) => {
  try {
    const month = String(req.params.month); if (!P.validMonth(month)) return bad(res, 'Choose a valid month.');
    const pr = await require('./payroll').payrollOf(month);
    if (!(pr.month.status === 'finalised' || pr.month.status === 'paid')) return bad(res, 'The pay slip is ready after the payroll is finalised.', 409);
    const lines = pr.lines.filter(l => l.employee_id === req.emp.id); if (!lines.length) return bad(res, 'Pay slip not found.', 404);
    const pdf = await require('../utils/payslipPdf').build(lines, month, pr.cfg);
    await logActivity(req, { category: 'payroll', action: 'payslip_generated', entityType: 'payroll', entityLabel: `${req.emp.emp_code} downloaded the ${P.monthName(month)} pay slip`, user: req.actor });
    res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="PaySlip-${req.emp.emp_code}-${month}.pdf"`); res.send(pdf);
  } catch (e) { fail(res, e, 'GET /me/payslip pdf'); }
});

/* ── team (a supervisor / admin whose login is linked to this employee) ── */
async function needTeam(req, res) { const s = await teamScope(req.emp); if (!s) { bad(res, 'This is only for supervisors.', 403); return null; } return s; }
router.get('/team/today', async (req, res) => {
  try {
    const s = await needTeam(req, res); if (!s) return;
    const rules = await A.loadRules(), today = A.istParts(Date.now()).date;
    const { data: emps, error } = await supabase.from('payroll_employees').select('id, emp_code, name, site, designation, status').eq('status', 'active').limit(2000);
    if (error) throw error;
    const mine = (emps || []).filter(s.allows);
    const { data: ps, error: e2 } = await supabase.from('attendance_punches').select('employee_id, kind, punched_at, site').eq('att_date', today).limit(5000);
    if (e2) throw e2;
    const by = {}; (ps || []).forEach(p => { (by[p.employee_id] = by[p.employee_id] || []).push(p); });
    const rows = mine.map(e => { const r = A.dayResult(by[e.id] || [], rules); return { emp_code: e.emp_code, name: e.name, site: e.site, in: r.first ? r.first.punched_at : null, out: r.last ? r.last.punched_at : null, late: r.late, state: !r.first ? 'none' : r.last ? 'out' : 'in' }; });
    const { count } = await supabase.from('attendance_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending');
    res.json({ success: true, scope: s.all ? 'all' : req.emp.site, rows, counts: { total: rows.length, present: rows.filter(r => r.state !== 'none').length, none: rows.filter(r => r.state === 'none').length, late: rows.filter(r => r.late).length }, pending: count || 0 });
  } catch (e) { fail(res, e, 'GET /me/team/today'); }
});
/* ── Site muster: a linked supervisor / admin marks who worked on which site ── */
const MUSTER = { P: 'Present', H: 'Half day', A: 'Absent' };
async function musterGate(req, res) {
  const s = await needTeam(req, res); if (!s) return null;
  const rules = await A.loadRules(); if (!rules.allow_muster) { bad(res, 'The site muster is switched off.', 403); return null; }
  const date = String(req.query.date || (req.body && req.body.date) || A.istParts(Date.now()).date), today = A.istParts(Date.now()).date;
  if (!P.validDay(date)) { bad(res, 'Choose a valid date.'); return null; }
  if (date > today) { bad(res, 'You cannot mark a day that has not come yet.'); return null; }
  if (date < A.istParts(Date.now() - rules.muster_days_back * 86400000).date) { bad(res, `You can mark today and the last ${rules.muster_days_back} day(s) only.`); return null; }
  return { s, rules, date };
}
router.get('/muster', async (req, res) => {
  try {
    const g = await musterGate(req, res); if (!g) return;
    const { s, date } = g;
    const [{ data: emps, error }, { data: att }, { data: must }, punches, sites] = await Promise.all([
      supabase.from('payroll_employees').select('id, emp_code, name, designation, site, status, joined_on, left_on').eq('status', 'active').order('emp_code', { ascending: true }).limit(3000),
      supabase.from('payroll_attendance').select('employee_id, status, ot_hours, marked_by_name').eq('att_date', date).limit(5000),
      supabase.from('attendance_muster').select('employee_id, site, status, ot_hours').eq('att_date', date).limit(5000),
      S.punchesBetween('*', date, date).catch(() => []), S.sitesWithLocation()]);
    if (error) throw error;
    const attBy = {}; (att || []).forEach(a => { attBy[a.employee_id] = a; });
    const musBy = {}; (must || []).forEach(m => { musBy[m.employee_id] = m; });
    const own = new Set((punches || []).map(p => p.employee_id));
    const rows = (emps || []).filter(e => e.id !== req.emp.id && s.allows(e) && String(e.joined_on).slice(0, 10) <= date && (!e.left_on || String(e.left_on).slice(0, 10) >= date)).map(e => {
      const a = attBy[e.id], m = musBy[e.id], mine = a && (String(a.marked_by_name || '').startsWith('Muster') || a.marked_by_name === S.SELF_MARK);
      return { id: e.id, emp_code: e.emp_code, name: e.name, designation: e.designation || '', site: e.site || '', status: m ? m.status : (a && !mine ? a.status : null), ot_hours: m ? Number(m.ot_hours) || 0 : (a ? Number(a.ot_hours) || 0 : 0), muster_site: m ? m.site : '',
        locked: !!a && !mine && !m ? 'Marked by the Admin' : own.has(e.id) ? 'Punched from own phone' : '' };
    });
    res.json({ success: true, date, scope: s.all ? 'all' : req.emp.site, sites: (sites || []).map(x => x.name).filter(Boolean).sort(), default_site: req.emp.site || '', employees: rows });
  } catch (e) { fail(res, e, 'GET /me/muster'); }
});
router.post('/muster', async (req, res) => {
  try {
    const g = await musterGate(req, res); if (!g) return;
    const { s, date } = g, b = req.body || {};
    const site = P.clean(b.site, 100); if (!site) return bad(res, 'Choose the site.');
    const sites = await S.sitesWithLocation(); if (!sites.some(x => String(x.name).toLowerCase() === site.toLowerCase())) return bad(res, 'Choose one of the sites in the list.');
    const marks = Array.isArray(b.marks) ? b.marks.slice(0, 500) : []; if (!marks.length) return bad(res, 'Mark at least one person.');
    if (await S.monthLocked(date.slice(0, 7))) return bad(res, `Attendance for ${P.monthName(date.slice(0, 7))} is locked. Ask the Admin.`, 409);
    const ids = marks.map(m => String(m.employee_id || '')).filter(x => ID_RE.test(x));
    const { data: emps, error } = await supabase.from('payroll_employees').select('id, emp_code, name, site, status, joined_on, left_on').in('id', ids).limit(600); if (error) throw error;
    const empBy = {}; (emps || []).forEach(e => { empBy[e.id] = e; });
    const [{ data: att }, { data: must }, punches] = await Promise.all([
      supabase.from('payroll_attendance').select('employee_id, status, marked_by_name').eq('att_date', date).in('employee_id', ids).limit(1000),
      supabase.from('attendance_muster').select('employee_id').eq('att_date', date).in('employee_id', ids).limit(1000), S.punchesBetween('*', date, date).catch(() => [])]);
    const attBy = {}; (att || []).forEach(a => { attBy[a.employee_id] = a; }); const hasMust = new Set((must || []).map(m => m.employee_id)), own = new Set((punches || []).map(p => p.employee_id));
    let photo = null; if (b.photo) photo = await savePunchPhoto(b.photo);
    const actor = `Muster: ${s.user.name}`, done = [], skipped = [];
    for (const m of marks) {
      const e = empBy[String(m.employee_id)], st = m.status === '' || m.status === null ? '' : String(m.status);
      if (!e || e.id === req.emp.id || e.status !== 'active' || !s.allows(e) || String(e.joined_on).slice(0, 10) > date || (e.left_on && String(e.left_on).slice(0, 10) < date)) { skipped.push({ name: e ? e.name : '?', why: 'Not in your team' }); continue; }
      if (st !== '' && !MUSTER[st]) { skipped.push({ name: e.name, why: 'Unknown mark' }); continue; }
      if (own.has(e.id)) { skipped.push({ name: e.name, why: 'Punched from own phone' }); continue; }
      const a = attBy[e.id], mine = hasMust.has(e.id) || (a && (String(a.marked_by_name || '').startsWith('Muster') || a.marked_by_name === S.SELF_MARK));
      if (a && !mine) { skipped.push({ name: e.name, why: 'Marked by the Admin' }); continue; }
      if (st === '') {
        await supabase.from('attendance_muster').delete().eq('employee_id', e.id).eq('att_date', date);
        if (a && mine) await supabase.from('payroll_attendance').delete().eq('employee_id', e.id).eq('att_date', date);
        done.push({ name: e.name, status: '' }); continue;
      }
      const ot = st === 'A' ? 0 : Math.max(0, Math.min(12, Number(m.ot_hours) || 0));
      await S.setAttendance(e.id, date, { status: st, ot_hours: ot, note: `Muster at ${site}` }, actor);
      const row = { employee_id: e.id, att_date: date, site, status: st, ot_hours: ot, marked_by: s.user.name, marked_by_id: String(s.user.id), photo_path: photo, updated_at: new Date().toISOString() };
      const { error: e2 } = await supabase.from('attendance_muster').upsert(row, { onConflict: 'employee_id,att_date' }); if (e2) throw e2;
      done.push({ name: e.name, status: st });
    }
    await logActivity(req, { category: 'payroll', action: 'muster', entityType: 'attendance', entityLabel: `${s.user.name} marked ${done.length} at ${site} for ${date}`, user: req.actor });
    res.json({ success: true, saved: done.length, skipped });
  } catch (e) { fail(res, e, 'POST /me/muster'); }
});
router.get('/team/requests', async (req, res) => {
  try {
    const s = await needTeam(req, res); if (!s) return;
    const { data, error } = await supabase.from('attendance_requests').select('*, payroll_employees(id, emp_code, name, site)').eq('status', 'pending').order('created_at', { ascending: true }).limit(200);
    if (error) throw error;
    res.json({ success: true, data: (data || []).filter(r => r.payroll_employees && s.allows(r.payroll_employees) && r.employee_id !== req.emp.id).map(r => ({ id: r.id, kind: r.kind, date_from: String(r.date_from).slice(0, 10), date_to: String(r.date_to).slice(0, 10), hours: r.hours, in_time: r.in_time, out_time: r.out_time, reason: r.reason, name: r.payroll_employees.name, emp_code: r.payroll_employees.emp_code })) });
  } catch (e) { fail(res, e, 'GET /me/team/requests'); }
});
router.post('/team/requests/:id/decide', async (req, res) => {
  try {
    const s = await needTeam(req, res); if (!s) return;
    if (!ID_RE.test(req.params.id)) return bad(res, 'Request not found.', 404);
    const approve = !!(req.body && req.body.approve);
    const r = await S.decideRequest(req.params.id, approve, req.body && req.body.note, `${req.emp.name} (supervisor)`, e => s.allows(e) && e.id !== req.emp.id);
    await logActivity(req, { category: 'payroll', action: approve ? 'request_approved' : 'request_rejected', entityType: 'attendance', entityLabel: `${r.employee.emp_code} ${r.request.kind} ${String(r.request.date_from).slice(0, 10)}`, user: { id: s.user.id, name: s.user.name, role: s.user.role } });
    res.json({ success: true, effect: r.effect });
  } catch (e) { fail(res, e, 'POST /me/team/decide'); }
});

module.exports = router;
