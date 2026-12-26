/**
 * Attendance, the Admin / payroll side.  Everything is under /api/attendance.
 *   GET  /live?date=         who has punched today (payroll.view)
 *   GET  /punches/:id/photo  short-lived link to the selfie (payroll.view)
 *   GET/PUT /rules           hours rules, site check, selfie ... (view / payroll.config)
 *   GET/PUT /sites           where each site is (view / payroll.config)
 *   GET  /requests?status=   requests from employees (payroll.view);  POST /requests/:id/decide (payroll.attendance)
 *   GET  /logins             sign-in state of every employee + the users that can be linked (payroll.employees)
 *   POST /employees/:id/reset-password | reset-device | link  (payroll.employees)
 */
const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');
const { requireAuth, requirePerm } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');
const { serverError } = require('../utils/http');
const { signedUrl } = require('../utils/photos');
const P = require('../utils/payroll');
const A = require('../utils/attendance');
const S = require('../utils/attendanceStore');

router.use(requireAuth);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const ID_RE = /^[0-9a-zA-Z-]{1,64}$/;
const SETUP = 'Attendance needs a one-time database update. Run run-in-supabase-23-attendance.sql in Supabase > SQL Editor, then try again.';
const isSetup = e => !!e && /(attendance_|pw_hash|device_id|lat|radius_m|user_id)/i.test(String(e.message || '')) && (/(schema cache|does not exist|relation|column)/i.test(String(e.message || '')) || ['PGRST200', 'PGRST204', 'PGRST205', '42P01', '42703'].includes(e.code));
const fail = (res, e, where) => (e && e.user ? bad(res, e.message) : isSetup(e) ? res.status(503).json({ error: SETUP, setup_required: true }) : serverError(res, e, where));

router.get('/live', requirePerm('payroll.view'), async (req, res) => {
  try {
    const date = String(req.query.date || A.istParts(Date.now()).date); if (!P.validDay(date)) return bad(res, 'Choose a valid date.');
    const rules = await A.loadRules();
    const { data: emps, error } = await supabase.from('payroll_employees').select('id, emp_code, name, site, designation, joined_on, left_on, status').order('emp_code', { ascending: true }).limit(3000);
    if (error) throw error;
    const active = (emps || []).filter(e => String(e.joined_on).slice(0, 10) <= date && (!e.left_on || String(e.left_on).slice(0, 10) >= date));
    const { data: ps, error: e2 } = await supabase.from('attendance_punches').select('*').eq('att_date', date).order('punched_at', { ascending: true }).limit(8000);
    if (e2) throw e2;
    const by = {}; (ps || []).forEach(p => { (by[p.employee_id] = by[p.employee_id] || []).push(p); });
    const { data: att } = await supabase.from('payroll_attendance').select('employee_id, status').eq('att_date', date).limit(5000);
    const marked = {}; (att || []).forEach(a => { marked[a.employee_id] = a.status; });
    const { count } = await supabase.from('attendance_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending');
    const rows = active.map(e => { const r = A.dayResult(by[e.id] || [], rules), pin = r.first, pout = r.last;
      return { id: e.id, emp_code: e.emp_code, name: e.name, site: (pin && pin.site) || e.site || '', in: pin ? pin.punched_at : null, out: pout ? pout.punched_at : null, in_id: pin ? pin.id : null, out_id: pout ? pout.id : null, in_photo: !!(pin && pin.photo_path), out_photo: !!(pout && pout.photo_path), in_distance: pin ? pin.distance_m : null, offline: (by[e.id] || []).some(p => p.offline), hours: r.hours, late: r.late, state: !r.first ? 'none' : r.last ? 'out' : 'in', marked: marked[e.id] || null, lat: pin ? pin.lat : null, lng: pin ? pin.lng : null }; });
    res.json({ success: true, date, rows, counts: { total: rows.length, in: rows.filter(r => r.state === 'in').length, out: rows.filter(r => r.state === 'out').length, none: rows.filter(r => r.state === 'none').length, late: rows.filter(r => r.late).length, pending: count || 0 } });
  } catch (e) { fail(res, e, 'GET /attendance/live'); }
});
router.get('/punches/:id/photo', requirePerm('payroll.view'), async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return bad(res, 'Not found.', 404);
    const { data, error } = await supabase.from('attendance_punches').select('photo_path').eq('id', req.params.id).maybeSingle();
    if (error) throw error;
    if (!data || !data.photo_path) return bad(res, 'There is no photo for this punch.', 404);
    const url = await signedUrl(data.photo_path, 300); if (!url) return bad(res, 'The photo could not be opened.', 404);
    res.json({ success: true, url });
  } catch (e) { fail(res, e, 'GET /attendance/photo'); }
});

router.get('/rules', requirePerm('payroll.view'), async (req, res) => { try { res.json({ success: true, rules: await A.loadRules() }); } catch (e) { fail(res, e, 'GET /attendance/rules'); } });
router.put('/rules', requirePerm('payroll.config'), async (req, res) => {
  try {
    const p = A.parseRules(req.body, await A.loadRules()); if (p.error) return bad(res, p.error);
    await A.saveRules(p.rules, req.user);
    await logActivity(req, { category: 'payroll', action: 'payroll_config', entityType: 'payroll', entityLabel: 'Attendance rules' });
    res.json({ success: true, rules: p.rules });
  } catch (e) { fail(res, e, 'PUT /attendance/rules'); }
});

router.get('/sites', requirePerm('payroll.view'), async (req, res) => {
  try {
    const { data, error } = await supabase.from('sites').select('*').order('name', { ascending: true }).limit(500); if (error) throw error;
    res.json({ success: true, sites: (data || []).map(s => ({ id: s.id, name: s.name, lat: s.lat === undefined ? null : s.lat, lng: s.lng === undefined ? null : s.lng, radius_m: s.radius_m === undefined ? null : s.radius_m })) });
  } catch (e) { fail(res, e, 'GET /attendance/sites'); }
});
router.put('/sites/:id', requirePerm('payroll.config'), async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return bad(res, 'Site not found.', 404);
    const b = req.body || {}, clear = b.lat === null || b.lat === '';
    let patch;
    if (clear) patch = { lat: null, lng: null, radius_m: null };
    else {
      const lat = Number(b.lat), lng = Number(b.lng);
      if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) return bad(res, 'Enter a valid latitude and longitude.');
      let r = null; if (b.radius_m !== undefined && b.radius_m !== null && b.radius_m !== '') { r = Math.round(Number(b.radius_m)); if (!Number.isFinite(r) || r < 20 || r > 5000) return bad(res, 'The distance must be from 20 to 5000 metres.'); }
      patch = { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, radius_m: r };
    }
    const { data, error } = await supabase.from('sites').update(patch).eq('id', req.params.id).select('name');
    if (error) throw error; if (!data || !data.length) return bad(res, 'Site not found.', 404);
    await logActivity(req, { category: 'payroll', action: 'payroll_config', entityType: 'payroll', entityLabel: `Site location: ${data[0].name}${clear ? ' (cleared)' : ''}` });
    res.json({ success: true });
  } catch (e) { fail(res, e, 'PUT /attendance/sites'); }
});

router.get('/requests', requirePerm('payroll.view'), async (req, res) => {
  try {
    const st = ['pending', 'approved', 'rejected', 'cancelled'].includes(req.query.status) ? req.query.status : 'pending';
    const { data, error } = await supabase.from('attendance_requests').select('*, payroll_employees(emp_code, name, site)').eq('status', st).order('created_at', { ascending: st === 'pending' }).limit(200);
    if (error) throw error;
    res.json({ success: true, data: (data || []).map(r => ({ id: r.id, kind: r.kind, status: r.status, date_from: String(r.date_from).slice(0, 10), date_to: String(r.date_to).slice(0, 10), hours: r.hours, in_time: r.in_time, out_time: r.out_time, reason: r.reason, decided_by: r.decided_by, decision_note: r.decision_note, created_at: r.created_at, name: r.payroll_employees && r.payroll_employees.name, emp_code: r.payroll_employees && r.payroll_employees.emp_code, site: r.payroll_employees && r.payroll_employees.site })) });
  } catch (e) { fail(res, e, 'GET /attendance/requests'); }
});
router.post('/requests/:id/decide', requirePerm('payroll.attendance'), async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return bad(res, 'Request not found.', 404);
    const approve = !!(req.body && req.body.approve), note = req.body && req.body.note;
    if (!approve && !String(note || '').trim()) return bad(res, 'Write a short reason for refusing.');
    const r = await S.decideRequest(req.params.id, approve, note, req.user.name);
    await logActivity(req, { category: 'payroll', action: approve ? 'request_approved' : 'request_rejected', entityType: 'payroll', entityLabel: `${r.employee.emp_code} ${r.request.kind} ${String(r.request.date_from).slice(0, 10)}` });
    res.json({ success: true, effect: r.effect });
  } catch (e) { fail(res, e, 'POST /attendance/requests/decide'); }
});

router.post('/requests/:id/revoke', requirePerm('payroll.attendance'), async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return bad(res, 'Request not found.', 404);
    const note = String((req.body && req.body.note) || '').trim(); if (note.length < 3) return bad(res, 'Write a short reason for cancelling.');
    const r = await S.revokeRequest(req.params.id, note, req.user.name);
    await logActivity(req, { category: 'payroll', action: 'request_cancelled', entityType: 'payroll', entityLabel: `${r.employee.emp_code} ${r.request.kind} ${String(r.request.date_from).slice(0, 10)} approval cancelled` });
    res.json({ success: true, effect: r.effect });
  } catch (e) { fail(res, e, 'POST /attendance/requests/revoke'); }
});
/* One employee's punches on a day, with places (for the map). */
router.get('/day', requirePerm('payroll.view'), async (req, res) => {
  try {
    const date = String(req.query.date || ''), id = String(req.query.employee_id || ''); if (!P.validDay(date) || !ID_RE.test(id)) return bad(res, 'Choose an employee and a date.');
    const { data: emp, error } = await supabase.from('payroll_employees').select('id, emp_code, name, site').eq('id', id).maybeSingle(); if (error) throw error; if (!emp) return bad(res, 'Employee not found.', 404);
    const ps = await S.punchesBetween(id, date, date), rules = await A.loadRules(), r = A.dayResult(ps, rules);
    res.json({ success: true, employee: emp, date, hours: r.hours, late: r.late, punches: ps.map(p => ({ id: p.id, kind: p.kind, at: p.punched_at, site: p.site || '', lat: p.lat === undefined ? null : p.lat, lng: p.lng === undefined ? null : p.lng, accuracy_m: p.accuracy_m === undefined ? null : p.accuracy_m, distance_m: p.distance_m === undefined ? null : p.distance_m, offline: !!p.offline, photo: !!p.photo_path, note: p.note || '' })) });
  } catch (e) { fail(res, e, 'GET /attendance/day'); }
});
router.get('/logins', requirePerm('payroll.employees'), async (req, res) => {
  try {
    const [{ data: emps, error }, { data: users, error: e2 }] = await Promise.all([
      supabase.from('payroll_employees').select('id, emp_code, name, phone, status, pw_hash, must_change_pw, locked_until, device_id, last_login_at, user_id').order('emp_code', { ascending: true }).limit(3000),
      supabase.from('users').select('id, name, role, active').eq('active', true).limit(500)]);
    if (error) throw error; if (e2) throw e2;
    res.json({ success: true, users: (users || []).map(u => ({ id: u.id, name: u.name, role: u.role })), data: (emps || []).map(e => ({ id: e.id, emp_code: e.emp_code, name: e.name, has_phone: !!A.DAYS_PHONE(e.phone), status: e.status, password_set: !!e.pw_hash && e.must_change_pw === false, locked: !!(e.locked_until && new Date(e.locked_until) > new Date()), phone_bound: !!e.device_id, last_login_at: e.last_login_at, user_id: e.user_id })) });
  } catch (e) { fail(res, e, 'GET /attendance/logins'); }
});
async function oneEmp(req, res) {
  if (!ID_RE.test(req.params.id)) { bad(res, 'Employee not found.', 404); return null; }
  const { data, error } = await supabase.from('payroll_employees').select('id, emp_code, name').eq('id', req.params.id).maybeSingle();
  if (error) throw error; if (!data) { bad(res, 'Employee not found.', 404); return null; } return data;
}
router.post('/employees/:id/reset-password', requirePerm('payroll.employees'), async (req, res) => {
  try {
    const e = await oneEmp(req, res); if (!e) return;
    const { error } = await supabase.from('payroll_employees').update({ pw_hash: null, must_change_pw: true, login_fails: 0, locked_until: null }).eq('id', e.id); if (error) throw error;
    await logActivity(req, { category: 'payroll', action: 'employee_updated', entityType: 'payroll', entityLabel: `${e.emp_code} ${e.name}: password reset to the phone number` });
    res.json({ success: true });
  } catch (e) { fail(res, e, 'POST reset-password'); }
});
router.post('/employees/:id/reset-device', requirePerm('payroll.employees'), async (req, res) => {
  try {
    const e = await oneEmp(req, res); if (!e) return;
    const { error } = await supabase.from('payroll_employees').update({ device_id: null }).eq('id', e.id); if (error) throw error;
    await logActivity(req, { category: 'payroll', action: 'employee_updated', entityType: 'payroll', entityLabel: `${e.emp_code} ${e.name}: phone released (the next phone they punch from becomes theirs)` });
    res.json({ success: true });
  } catch (e) { fail(res, e, 'POST reset-device'); }
});
router.post('/employees/:id/link', requirePerm('payroll.employees'), async (req, res) => {
  try {
    const e = await oneEmp(req, res); if (!e) return;
    const uid = req.body && req.body.user_id ? String(req.body.user_id) : null;
    if (uid) { if (!ID_RE.test(uid)) return bad(res, 'Choose a user.'); const { data: u } = await supabase.from('users').select('id').eq('id', uid).maybeSingle(); if (!u) return bad(res, 'User not found.'); }
    const { error } = await supabase.from('payroll_employees').update({ user_id: uid }).eq('id', e.id); if (error) throw error;
    await logActivity(req, { category: 'payroll', action: 'employee_updated', entityType: 'payroll', entityLabel: `${e.emp_code} ${e.name}: ${uid ? 'linked to a supervisor / admin login' : 'login link removed'}` });
    res.json({ success: true });
  } catch (e) { fail(res, e, 'POST link'); }
});

module.exports = router;
