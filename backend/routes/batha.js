/**
 * Batha (daily allowance), the Admin / payroll side.  Everything is under /api/batha.
 *   GET/PUT /settings          photo proof, hours rules (view / payroll.config)
 *   GET  /report?from&to&site&q          summary per employee + every day (payroll.view)
 *   GET  /report/export?from&to&site&q   the same as an Excel file (payroll.view)
 *   GET  /day?employee_id&date           the punches of one day (payroll.view)
 *   GET  /punches/:id/photo              short-lived link to the photo proof (payroll.view)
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

router.use(requireAuth);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const ID_RE = /^[0-9a-zA-Z-]{1,64}$/;
const SETUP = 'Batha needs a one-time database update. Run run-in-supabase-25-batha.sql in Supabase > SQL Editor, then try again.';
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

/** Everything the report and the daily list need for a date range. */
async function build(q) {
  const from = String(q.from || ''), to = String(q.to || '');
  if (!P.validDay(from) || !P.validDay(to)) throw Object.assign(new Error('Choose the From and To dates.'), { user: true });
  if (to < from) throw Object.assign(new Error('The To date must be on or after the From date.'), { user: true });
  if ((new Date(to) - new Date(from)) / 86400000 > 400) throw Object.assign(new Error('Choose a period of at most 13 months.'), { user: true });
  const [{ data: emps, error: e1 }, days, punches] = await Promise.all([supabase.from('payroll_employees').select('id, emp_code, name, designation, site, status, batha_half, batha_full').limit(5000), B.daysBetween('*', from, to), B.punchesBetween('*', from, to)]);
  if (e1) throw e1;
  const site = String(q.site || '').trim(), text = String(q.q || '').trim().toLowerCase(), one = String(q.employee_id || '');
  const map = {}; (emps || []).forEach(e => { map[e.id] = e; });
  const pm = {}; punches.forEach(p => { const k = p.employee_id + '|' + p.batha_date; (pm[k] = pm[k] || []).push(p); });
  const rows = [], seen = {};
  const keep = e => e && (!site || (e.site || '') === site) && (!text || `${e.name} ${e.emp_code}`.toLowerCase().includes(text)) && (!one || e.id === one);
  days.forEach(d => {
    const e = map[d.employee_id]; if (!keep(e)) return; const date = String(d.batha_date).slice(0, 10), s = B.sessionOf(pm[d.employee_id + '|' + date] || []);
    const amount = d.amount !== null && d.amount !== undefined && !(Number(d.amount) === 0 && d.status !== 'none') ? Number(d.amount) : B.rateOf(e, d.status);
    seen[d.employee_id + '|' + date] = 1;
    rows.push({ employee_id: e.id, emp_code: e.emp_code, name: e.name, site: d.site || e.site || '', date, in: s.first ? s.first.punched_at : null, out: s.last ? s.last.punched_at : null, in_id: s.first ? s.first.id : null, out_id: s.last ? s.last.id : null, in_photo: !!(s.first && s.first.photo_path), out_photo: !!(s.last && s.last.photo_path), hours: Number(d.hours) || 0, status: d.status, amount: r2(amount), by_admin: d.source === 'admin', note: d.note || '' });
  });
  Object.keys(pm).forEach(k => {                 // punches that have no result yet (punched in, not out)
    if (seen[k]) return; const [eid, date] = k.split('|'), e = map[eid]; if (!keep(e)) return; const s = B.sessionOf(pm[k]);
    rows.push({ employee_id: e.id, emp_code: e.emp_code, name: e.name, site: (s.first && s.first.site) || e.site || '', date, in: s.first ? s.first.punched_at : null, out: s.last ? s.last.punched_at : null, in_id: s.first ? s.first.id : null, out_id: s.last ? s.last.id : null, in_photo: !!(s.first && s.first.photo_path), out_photo: !!(s.last && s.last.photo_path), hours: 0, status: 'open', amount: 0, by_admin: false, note: '' });
  });
  rows.sort((a, b) => (a.date === b.date ? a.emp_code.localeCompare(b.emp_code) : a.date < b.date ? 1 : -1));
  const sum = {};
  rows.forEach(r => { const x = sum[r.employee_id] = sum[r.employee_id] || { employee_id: r.employee_id, emp_code: r.emp_code, name: r.name, site: r.site, half: 0, full: 0, none: 0, open: 0, hours: 0, amount: 0, half_rate: Number(map[r.employee_id].batha_half) || 0, full_rate: Number(map[r.employee_id].batha_full) || 0 };
    if (r.status === 'half') x.half++; else if (r.status === 'full') x.full++; else if (r.status === 'open') x.open++; else x.none++; x.hours += r.hours; x.amount += r.amount; });
  const summary = Object.values(sum).map(x => ({ ...x, hours: r2(x.hours), amount: r2(x.amount) })).sort((a, b) => a.emp_code.localeCompare(b.emp_code, undefined, { numeric: true }));
  const totals = summary.reduce((t, x) => ({ half: t.half + x.half, full: t.full + x.full, hours: r2(t.hours + x.hours), amount: r2(t.amount + x.amount), employees: t.employees + 1 }), { half: 0, full: 0, hours: 0, amount: 0, employees: 0 });
  return { from, to, summary, rows, totals, sites: [...new Set((emps || []).map(e => e.site).filter(Boolean))].sort() };
}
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

module.exports = router;
