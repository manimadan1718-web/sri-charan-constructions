/**
 * Batha (daily allowance), the Admin / payroll side.  Everything is under /api/batha.
 *   GET/PUT /settings          photo proof, hours rules (view / payroll.config)
 *   GET  /report?from&to&site&q          summary per employee + every day (payroll.view)
 *   GET  /report/export?from&to&site&q   the same as an Excel file (payroll.view)
 *   GET  /day?employee_id&date           the punches of one day (payroll.view)
 *   GET  /punches/:id/photo              short-lived link to the photo proof (payroll.view)
 *   GET  /slip.pdf?from&to&employee_id|all&site&q   batha slip(s) as PDF: weekly, monthly or any period (payroll.payslips)
 *   GET  /requests?status=  ; POST /requests/:id/decide { approve, note } ; POST /requests/:id/revoke { note }   missed punch requests
 *   POST /override                       { employee_id, date, status: auto|none|half|full, note } (payroll.attendance)
 */
const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');
const { requireAuth, requirePerm } = require('../middleware/auth');
const { logActivity } = require('../utils/activity');
const { serverError } = require('../utils/http');
const { signedUrl } = require('../utils/photos');
const P = require('../utils/payroll');
const B = require('../utils/batha');
const S = require('../utils/attendanceStore');
const BS = require('../utils/bathaSlip');
const build = B.build;

router.use(requireAuth);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const ID_RE = /^[0-9a-zA-Z-]{1,64}$/;
const SETUP = 'Batha needs a one-time database update. Run run-in-supabase-25-batha.sql (and run-in-supabase-26-batha-requests.sql) in Supabase > SQL Editor, then try again.';
const isSetup = e => !!e && /(batha_)/i.test(String(e.message || '')) && (/(schema cache|does not exist|relation|column)/i.test(String(e.message || '')) || ['PGRST200', 'PGRST204', 'PGRST205', '42P01', '42703'].includes(e.code));
const fail = (res, e, where) => (e && e.user ? bad(res, e.message) : isSetup(e) ? res.status(503).json({ error: SETUP, setup_required: true }) : serverError(res, e, where));
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const dmy = d => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
const ist = iso => { if (!iso) return ''; const d = new Date(new Date(iso).getTime() + 19800000); let h = d.getUTCHours(); const m = String(d.getUTCMinutes()).padStart(2, '0'), ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${String(h).padStart(2, '0')}:${m} ${ap}`; };
const WORD = { none: 'No batha', half: 'Half', full: 'Full' };

router.get('/settings', requirePerm('payroll.view'), async (req, res) => { try { res.json({ success: true, rules: await B.loadBatha() }); } catch (e) { fail(res, e, 'GET /batha/settings'); } });
router.put('/settings', requirePerm('payroll.config'), async (req, res) => {
  try {
    const old = await B.loadBatha(), p = B.parseBatha(req.body, old); if (p.error) return bad(res, p.error);
    await B.saveBatha(p.rules, req.user);
    const ch = Object.keys(p.rules).filter(k => String(old[k]) !== String(p.rules[k])).map(k => `${k}: ${old[k]} -> ${p.rules[k]}`);
    await logActivity(req, { category: 'payroll', action: 'batha_settings_changed', entityType: 'batha', entityLabel: ch.length ? ch.join(', ').slice(0, 200) : 'Batha settings saved', user: req.user });
    res.json({ success: true, rules: p.rules });
  } catch (e) { fail(res, e, 'PUT /batha/settings'); }
});

router.get('/report', requirePerm('payroll.view'), async (req, res) => { try { res.json({ success: true, ...(await build(req.query)) }); } catch (e) { fail(res, e, 'GET /batha/report'); } });

router.get('/report/export', requirePerm('payroll.view'), async (req, res) => {
  try {
    const d = await build(req.query), rules = await B.loadBatha(), ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook(); wb.creator = 'Sri Charan Constructions'; wb.created = new Date();
    const INK = 'FF1B2433', ORANGE = 'FFB45309', PAPER = 'FFF7F8FA', LINE = 'FFD0D5DD', thin = { style: 'thin', color: { argb: LINE } }, BORDER = { top: thin, bottom: thin, left: thin, right: thin };
    const font = (o = {}) => ({ name: 'Calibri', size: 10.5, color: { argb: INK }, ...o });
    const sheet = (name, widths, title, headers, rowsOut, totalRow, numCols) => {
      const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 5 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
      widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; }); const L = widths.length;
      ws.mergeCells(1, 1, 1, L); ws.getCell(1, 1).value = 'SRI CHARAN CONSTRUCTIONS \u2014 ' + title; ws.getCell(1, 1).font = { name: 'Calibri', size: 16, bold: true, color: { argb: ORANGE } }; ws.getRow(1).height = 26;
      ws.mergeCells(2, 1, 2, L); ws.getCell(2, 1).value = `Period: ${dmy(d.from)} to ${dmy(d.to)}  \u00b7  ${req.query.site ? 'Site: ' + req.query.site : 'All sites'}  \u00b7  ${d.totals.employees} employee${d.totals.employees === 1 ? '' : 's'}  \u00b7  Total batha \u20b9${d.totals.amount.toLocaleString('en-IN')}`; ws.getCell(2, 1).font = font({ size: 10 });
      ws.mergeCells(3, 1, 3, L); ws.getCell(3, 1).value = `Rule: under ${rules.min_hours} h = no batha  \u00b7  ${rules.min_hours} to ${rules.half_up_to_hours} h = half batha  \u00b7  more than ${rules.half_up_to_hours} h = full batha  \u00b7  generated ${ist(new Date().toISOString())} IST by ${req.user && req.user.name || ''}`; ws.getCell(3, 1).font = font({ size: 10, color: { argb: 'FF5B6678' } });
      const hr = ws.getRow(5); headers.forEach((t, i) => { const c = hr.getCell(i + 1); c.value = t; c.font = font({ bold: true, color: { argb: 'FFFFFFFF' } }); c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: INK } }; c.alignment = { vertical: 'middle', horizontal: numCols.includes(i) ? 'right' : 'left', indent: 1, wrapText: true }; c.border = BORDER; }); hr.height = 26;
      rowsOut.forEach((vals, ri) => { const row = ws.getRow(6 + ri); vals.forEach((v, k) => { const c = row.getCell(k + 1); c.value = v; c.border = BORDER; c.font = font(); c.alignment = { vertical: 'middle', horizontal: numCols.includes(k) ? 'right' : 'left', indent: 1 }; if (typeof v === 'number') c.numFmt = k === numCols[numCols.length - 1] || String(headers[k]).includes('\u20b9') ? '#,##0.00' : '0.##'; if (ri % 2) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PAPER } }; }); row.height = 20; });
      if (totalRow) { const row = ws.getRow(6 + rowsOut.length); totalRow.forEach((v, k) => { const c = row.getCell(k + 1); c.value = v; c.font = font({ bold: true, size: 11 }); c.border = { ...BORDER, top: { style: 'medium', color: { argb: ORANGE } } }; c.alignment = { vertical: 'middle', horizontal: numCols.includes(k) ? 'right' : 'left', indent: 1 }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF1E0' } }; if (typeof v === 'number') c.numFmt = String(headers[k]).includes('\u20b9') ? '#,##0.00' : '0.##'; }); row.height = 24; }
    };
    sheet('Batha summary', [10, 28, 18, 12, 12, 12, 12, 14, 14, 16], 'Batha Report', ['ID', 'Name', 'Site', 'Half days', 'Full days', 'Hours', 'Half rate \u20b9', 'Full rate \u20b9', 'Open days', 'Batha amount \u20b9'],
      d.summary.map(x => [x.emp_code, x.name, x.site, x.half, x.full, x.hours, x.half_rate, x.full_rate, x.open, x.amount]), ['TOTAL', '', '', d.totals.half, d.totals.full, d.totals.hours, '', '', '', d.totals.amount], [3, 4, 5, 6, 7, 8, 9]);
    sheet('Daily detail', [12, 10, 28, 18, 12, 12, 10, 12, 14, 30], 'Batha \u2014 Day by Day', ['Date', 'ID', 'Name', 'Site', 'Punch in', 'Punch out', 'Hours', 'Batha', 'Amount \u20b9', 'Note'],
      d.rows.slice().sort((a, b) => (a.date === b.date ? a.emp_code.localeCompare(b.emp_code) : a.date < b.date ? -1 : 1)).map(r => [dmy(r.date), r.emp_code, r.name, r.site, ist(r.in), ist(r.out), r.hours, r.status === 'open' ? 'Not punched out' : WORD[r.status] || r.status, r.amount, (r.by_admin ? 'Set by Admin. ' : '') + r.note]), ['TOTAL', '', '', '', '', '', d.totals.hours, '', d.totals.amount, ''], [6, 8]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="SCC-Batha-${d.from}-to-${d.to}.xlsx"`);
    res.send(buf);
  } catch (e) { fail(res, e, 'GET /batha/report/export'); }
});

router.get('/day', requirePerm('payroll.view'), async (req, res) => {
  try {
    const id = String(req.query.employee_id || ''), date = String(req.query.date || ''); if (!ID_RE.test(id) || !P.validDay(date)) return bad(res, 'Choose an employee and a date.');
    const [punches, days] = await Promise.all([B.punchesBetween(id, date, date), B.daysBetween(id, date, date)]);
    res.json({ success: true, punches: punches.map(p => ({ id: p.id, kind: p.kind, at: p.punched_at, site: p.site || '', lat: p.lat, lng: p.lng, accuracy_m: p.accuracy_m, photo: !!p.photo_path })), day: days[0] || null });
  } catch (e) { fail(res, e, 'GET /batha/day'); }
});
router.get('/punches/:id/photo', requirePerm('payroll.view'), async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return bad(res, 'Not found.', 404);
    const { data, error } = await supabase.from('batha_punches').select('photo_path').eq('id', req.params.id).maybeSingle(); if (error) throw error;
    if (!data || !data.photo_path) return bad(res, 'There is no photo for this punch.', 404);
    const url = await signedUrl(data.photo_path, 300); if (!url) return bad(res, 'The photo could not be opened.', 404);
    res.json({ success: true, url });
  } catch (e) { fail(res, e, 'GET /batha/photo'); }
});

router.post('/override', requirePerm('payroll.attendance'), async (req, res) => {
  try {
    const b = req.body || {}, eid = String(b.employee_id || ''), date = String(b.date || ''), status = String(b.status || ''), note = String(b.note || '').trim().slice(0, 200);
    if (!ID_RE.test(eid) || !P.validDay(date)) return bad(res, 'Choose an employee and a date.');
    if (!['auto', 'none', 'half', 'full'].includes(status)) return bad(res, 'Choose No batha, Half, Full or Automatic.');
    if (status !== 'auto' && note.length < 3) return bad(res, 'Write a short reason (at least 3 letters).');
    const { data: emp, error } = await supabase.from('payroll_employees').select('*').eq('id', eid).maybeSingle(); if (error) throw error; if (!emp) return bad(res, 'Employee not found.', 404);
    const rules = await B.loadBatha(), who = (req.user && req.user.name) || 'Admin';
    if (status === 'auto') {
      const { error: de } = await supabase.from('batha_days').delete().eq('employee_id', eid).eq('batha_date', date); if (de) throw de;
      const sync = await B.syncDay(emp, date, rules);
      await logActivity(req, { category: 'payroll', action: 'batha_auto', entityType: 'batha', entityLabel: `${emp.emp_code} ${date} back to automatic`, user: req.user });
      return res.json({ success: true, day: sync.row });
    }
    const punches = await B.punchesBetween(eid, date, date), s = B.sessionOf(punches);
    const { data: have } = await supabase.from('batha_days').select('hours').eq('employee_id', eid).eq('batha_date', date).maybeSingle();
    const row = { employee_id: eid, batha_date: date, hours: s.hours || (have ? Number(have.hours) : 0) || 0, status, amount: B.rateOf(emp, status), site: (s.first && s.first.site) || emp.site || '', source: 'admin', note, updated_by: who, updated_at: new Date().toISOString() };
    const { error: ue } = await supabase.from('batha_days').upsert(row, { onConflict: 'employee_id,batha_date' }); if (ue) throw ue;
    await logActivity(req, { category: 'payroll', action: 'batha_set', entityType: 'batha', entityLabel: `${emp.emp_code} ${date}: ${WORD[status]} (${note})`.slice(0, 200), user: req.user });
    res.json({ success: true, day: row });
  } catch (e) { fail(res, e, 'POST /batha/override'); }
});

router.get('/slip.pdf', requirePerm('payroll.payslips'), async (req, res) => {
  try {
    const q = { from: req.query.from, to: req.query.to, site: req.query.site, q: req.query.q }, one = String(req.query.employee_id || 'all');
    if (one !== 'all') { if (!ID_RE.test(one)) return bad(res, 'Choose an employee.'); q.employee_id = one; }
    const slips = await B.slipsFor(q); if (!slips.length) return bad(res, 'There is no batha in that period, so there is nothing to print.', 404);
    const cfg = await S.payrollConfig(), pdf = await BS.build(slips, cfg.company_name || 'Sri Charan Constructions');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${one === 'all' ? 'Batha-Slips' : 'Batha-' + slips[0].emp_code}-${q.from}-to-${q.to}.pdf"`);
    res.send(pdf);
  } catch (e) { fail(res, e, 'GET /batha/slip.pdf'); }
});

/* ── missed punch requests ── */
router.get('/requests', requirePerm('payroll.view'), async (req, res) => {
  try {
    const status = String(req.query.status || 'pending');
    let q = supabase.from('batha_requests').select('*, payroll_employees(emp_code, name, site)').order('created_at', { ascending: false }).limit(300);
    if (['pending', 'approved', 'rejected', 'cancelled'].includes(status)) q = q.eq('status', status);
    const { data, error } = await q; if (error) throw error;
    const { count } = await supabase.from('batha_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending');
    res.json({ success: true, pending: count || 0, data: (data || []).map(r => ({ id: r.id, status: r.status, date: String(r.batha_date).slice(0, 10), in_time: r.in_time, out_time: r.out_time, reason: r.reason, decided_by: r.decided_by, decision_note: r.decision_note || '', created_at: r.created_at, emp_code: r.payroll_employees ? r.payroll_employees.emp_code : '', name: r.payroll_employees ? r.payroll_employees.name : '', site: r.payroll_employees ? r.payroll_employees.site || '' : '' })) });
  } catch (e) { fail(res, e, 'GET /batha/requests'); }
});
async function loadReq(req, res, wantStatus) {
  if (!ID_RE.test(req.params.id)) { bad(res, 'Request not found.', 404); return null; }
  const { data: r, error } = await supabase.from('batha_requests').select('*').eq('id', req.params.id).maybeSingle(); if (error) throw error;
  if (!r) { bad(res, 'Request not found.', 404); return null; }
  if (r.status !== wantStatus) { bad(res, wantStatus === 'pending' ? 'This request was already decided.' : 'Only an approved request can be cancelled.', 409); return null; }
  const { data: emp, error: e2 } = await supabase.from('payroll_employees').select('*').eq('id', r.employee_id).maybeSingle(); if (e2) throw e2;
  return { r, emp };
}
router.post('/requests/:id/decide', requirePerm('payroll.attendance'), async (req, res) => {
  try {
    const x = await loadReq(req, res, 'pending'); if (!x) return;
    const approve = !!(req.body && req.body.approve), note = String((req.body && req.body.note) || '').trim().slice(0, 200), who = (req.user && req.user.name) || 'Admin';
    if (!approve && note.length < 3) return bad(res, 'Write a short reason for refusing (at least 3 letters).');
    let effect = '';
    if (approve) effect = await B.applyRequest(x.r, x.emp, await B.loadBatha());
    const { error } = await supabase.from('batha_requests').update({ status: approve ? 'approved' : 'rejected', decided_by: who, decided_at: new Date().toISOString(), decision_note: note }).eq('id', x.r.id); if (error) throw error;
    await logActivity(req, { category: 'payroll', action: approve ? 'batha_request_approved' : 'batha_request_refused', entityType: 'batha', entityLabel: `${x.emp.emp_code} ${String(x.r.batha_date).slice(0, 10)} ${x.r.in_time}-${x.r.out_time}`, user: req.user });
    res.json({ success: true, effect });
  } catch (e) { fail(res, e, 'POST /batha/requests/decide'); }
});
router.post('/requests/:id/revoke', requirePerm('payroll.attendance'), async (req, res) => {
  try {
    const x = await loadReq(req, res, 'approved'); if (!x) return;
    const note = String((req.body && req.body.note) || '').trim().slice(0, 200); if (note.length < 3) return bad(res, 'Write a short reason (at least 3 letters).');
    const effect = await B.revokeRequest(x.r, x.emp, await B.loadBatha());
    const { error } = await supabase.from('batha_requests').update({ status: 'cancelled', decided_by: (req.user && req.user.name) || 'Admin', decided_at: new Date().toISOString(), decision_note: note }).eq('id', x.r.id); if (error) throw error;
    await logActivity(req, { category: 'payroll', action: 'batha_request_cancelled', entityType: 'batha', entityLabel: `${x.emp.emp_code} ${String(x.r.batha_date).slice(0, 10)}: ${note}`.slice(0, 200), user: req.user });
    res.json({ success: true, effect });
  } catch (e) { fail(res, e, 'POST /batha/requests/revoke'); }
});

module.exports = router;
