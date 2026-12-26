/**
 * Site cost sheet (Home screen): for each site, in a period -
 *   records (hours, diesel, loads), material received (purchases), payments (payable / paid / balance)
 *   and labour (man-days and an ESTIMATED cost = days worked x daily rate).
 * Labour: a supervisor's muster or the person's own punches say WHERE a day was worked; a day marked by the Admin in the
 * monthly grid (no place) goes to the person's own site, or "(no site)". Paid leave is not site work and is left out.
 *   GET /api/overview/sites?from=YYYY-MM-DD&to=YYYY-MM-DD
 */
const express = require('express');
const supabase = require('../config/supabase');
const { requireAuth, requirePerm, hasPerm } = require('../middleware/auth');
const { serverError } = require('../utils/http');
const { fetchAll } = require('../utils/db');
const { summaryFor } = require('../utils/summary');
const P = require('../utils/payroll');
const A = require('../utils/attendance');
const S = require('../utils/attendanceStore');

const router = express.Router();
router.use(requireAuth);
const NO_SITE = '(no site)';
const key = s => String(s == null ? '' : s).trim().toLowerCase();
const num = v => Number(v) || 0;
const r2 = n => Math.round(n * 100) / 100;

async function optional(fn, fallback) { try { return await fn(); } catch (e) { return fallback; } }   // a table that is not set up yet must not break the page

router.get('/sites', requirePerm('summary.view', 'payments.view', 'payroll.view'), async (req, res) => {
  try {
    const from = String(req.query.from || ''), to = String(req.query.to || '');
    if (!P.validDay(from) || !P.validDay(to) || from > to) return res.status(400).json({ error: 'Choose a valid period.' });
    if ((new Date(to) - new Date(from)) / 86400000 > 400) return res.status(400).json({ error: 'Choose a period of up to 13 months.' });
    const canRec = hasPerm(req, 'summary.view'), canPay = hasPerm(req, 'payments.view'), canLab = hasPerm(req, 'payroll.view');
    const sites = new Map();
    const row = name => { const k = key(name); if (!sites.has(k)) sites.set(k, { site: String(name || '').trim() || NO_SITE, records: 0, hours: '0', diesel: 0, loads: 0, purchases: 0, tonnes: 0, payable: 0, paid: 0, man_days: 0, labour_cost: 0 }); return sites.get(k); };

    if (canRec) {
      const s = await summaryFor({ from, to });
      (s.sites || []).forEach(x => { const r = row(x.site === NO_SITE ? '' : x.site); r.records = x.entries; r.hours = String(x.hours); r.diesel = num(x.diesel); r.loads = x.loads; });
      const { data: pu, error } = await fetchAll(() => supabase.from('purchases').select('site, net_weight, purchase_date').gte('purchase_date', from).lte('purchase_date', to).order('purchase_date', { ascending: true }));
      if (error) { if (!/purchases/i.test(error.message || '')) throw error; }
      (pu || []).forEach(p => { const r = row(p.site); r.purchases += 1; r.tonnes += num(p.net_weight); });
    }
    if (canPay) {
      const { data: pl, error } = await fetchAll(() => supabase.from('payment_lines').select('site, payable, paid, pay_date').gte('pay_date', from).lte('pay_date', to).order('pay_date', { ascending: true }));
      if (error) throw error;
      (pl || []).forEach(p => { const r = row(p.site); r.payable += num(p.payable); r.paid += num(p.paid); });
    }
    let labourNote = '';
    if (canLab) {
      const [emps, revs, cfg, rules] = await Promise.all([
        fetchAll(() => supabase.from('payroll_employees').select('*').order('emp_code', { ascending: true })).then(r => { if (r.error) throw r.error; return r.data || []; }),
        optional(async () => { const { data, error } = await supabase.from('payroll_revisions').select('*').limit(5000); if (error) throw error; const by = {}; (data || []).forEach(x => { (by[x.employee_id] = by[x.employee_id] || []).push({ ...x, effective_from: String(x.effective_from).slice(0, 10) }); }); return by; }, {}),
        S.payrollConfig(), A.loadRules()]);
      const empBy = {}; emps.forEach(e => { empBy[e.id] = e; });
      const att = await fetchAll(() => supabase.from('payroll_attendance').select('employee_id, att_date, status').gte('att_date', from).lte('att_date', to).order('att_date', { ascending: true }));
      if (att.error) throw att.error;
      const muster = await optional(async () => { const r = await fetchAll(() => supabase.from('attendance_muster').select('employee_id, att_date, site, status').gte('att_date', from).lte('att_date', to).order('att_date', { ascending: true })); if (r.error) throw r.error; return r.data || []; }, null);
      const punches = await optional(async () => { const r = await fetchAll(() => supabase.from('attendance_punches').select('employee_id, att_date, kind, punched_at, site').gte('att_date', from).lte('att_date', to).order('punched_at', { ascending: true })); if (r.error) throw r.error; return r.data || []; }, null);
      if (muster === null && punches === null) labourNote = 'Site-wise attendance is not set up yet (run the attendance SQL).';
      const where = {};                                                       // 'empId|date' -> site that day was worked at
      (muster || []).forEach(m => { where[`${m.employee_id}|${String(m.att_date).slice(0, 10)}`] = m.site; });
      const byDay = {}; (punches || []).forEach(p => { const k = `${p.employee_id}|${String(p.att_date).slice(0, 10)}`; (byDay[k] = byDay[k] || []).push(p); });
      Object.entries(byDay).forEach(([k, ps]) => { if (where[k] === undefined) { const d = A.dayResult(ps, rules); where[k] = (d.first && d.first.site) || ''; } });
      (att.data || []).forEach(a => {
        const value = a.status === 'P' ? 1 : a.status === 'H' ? 0.5 : 0; if (!value) return;
        const e = empBy[a.employee_id]; if (!e) return;
        const date = String(a.att_date).slice(0, 10), k = `${a.employee_id}|${date}`;
        const at = where[k] !== undefined && where[k] !== '' ? where[k] : (e.site || '');
        const basis = cfg.salary_days === 'fixed' ? Number(cfg.fixed_days) || 26 : P.daysInMonth(date.slice(0, 7));
        const rate = P.rateAt(e, revs[e.id], date).ctc / basis, r = row(at);
        r.man_days += value; r.labour_cost += value * rate;
      });
    }
    const list = [...sites.values()].map(r => ({ ...r, diesel: r2(r.diesel), tonnes: r2(r.tonnes), payable: r2(r.payable), paid: r2(r.paid), balance: r2(r.payable - r.paid), man_days: r2(r.man_days), labour_cost: Math.round(r.labour_cost) }))
      .sort((a, b) => (a.site === NO_SITE ? 1 : b.site === NO_SITE ? -1 : a.site.localeCompare(b.site)));
    const sum = f => r2(list.reduce((t, r) => t + r[f], 0));
    res.json({ success: true, from, to, can: { records: canRec, payments: canPay, labour: canLab }, labour_note: labourNote, sites: list,
      totals: { records: sum('records'), diesel: sum('diesel'), loads: sum('loads'), purchases: sum('purchases'), tonnes: sum('tonnes'), payable: sum('payable'), paid: sum('paid'), balance: sum('balance'), man_days: sum('man_days'), labour_cost: Math.round(list.reduce((t, r) => t + r.labour_cost, 0)) } });
  } catch (e) { serverError(res, e, 'GET /overview/sites'); }
});

module.exports = router;
