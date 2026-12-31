/**
 * Batha (daily allowance): the rules the Admin sets, the day's result from the employee's batha punches,
 * and the database work shared by the employee app (/api/me/batha) and the Admin screens (/api/batha).
 */
const supabase = require('../config/supabase');
const A = require('./attendance');
const P = require('./payroll');
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;

const DEFAULT_BATHA = {
  enabled: true,            // the Batha tab is shown in the employee app
  photo_required: true,     // a photo with every batha punch
  location_required: false, // true = a batha punch is refused when the phone cannot give its location
  min_hours: 1,             // worked less than this many hours = no batha
  half_up_to_hours: 4,      // worked up to and including this many hours = half batha; more than this = full batha
  full_day_hours: 8,        // the normal working day, shown to the employee for guidance
  allow_missed_punch: true, // the employee can ask the Admin to add a forgotten batha punch
  request_days_back: 7,     // a missed punch can be asked for this many days back
};
const num = (v, lo, hi, name) => { const n = Number(v); if (v === '' || v === null || v === undefined || !Number.isFinite(n) || n < lo || n > hi) throw new Error(`${name} must be from ${lo} to ${hi}.`); return Math.round(n * 100) / 100; };
const flag = (v, name) => { if (typeof v !== 'boolean') throw new Error(`${name} must be on or off.`); return v; };
const FIELDS = [['enabled', 'flag', 'Batha'], ['photo_required', 'flag', 'Photo proof'], ['location_required', 'flag', 'Location'], ['min_hours', 'num', 'Least hours for batha', 0, 24], ['half_up_to_hours', 'num', 'Half batha up to (hours)', 0.5, 24], ['full_day_hours', 'num', 'Full working day (hours)', 1, 24], ['allow_missed_punch', 'flag', 'Missed punch requests'], ['request_days_back', 'num', 'Missed punch: days back', 1, 60]];

function parseBatha(b, base = DEFAULT_BATHA) {
  try {
    const r = { ...DEFAULT_BATHA, ...base }; b = b || {};
    for (const [k, kind, label, lo, hi] of FIELDS) { if (b[k] === undefined) continue; r[k] = kind === 'flag' ? flag(b[k], label) : num(b[k], lo, hi, label); }
    if (r.min_hours > r.half_up_to_hours) throw new Error('"Least hours for batha" cannot be more than "Half batha up to".');
    return { rules: r };
  } catch (e) { return { error: e.message }; }
}
async function loadBatha() {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', 'batha_rules').maybeSingle();
  if (error) throw error;
  return { ...DEFAULT_BATHA, ...((data && data.value) || {}) };
}
async function saveBatha(rules, user) {
  const row = { key: 'batha_rules', value: rules, updated_at: new Date().toISOString(), updated_by_name: user && user.name };
  const { data: have, error: g } = await supabase.from('app_settings').select('key').eq('key', 'batha_rules').maybeSingle();
  if (g) throw g;
  const { error } = have ? await supabase.from('app_settings').update(row).eq('key', 'batha_rules') : await supabase.from('app_settings').insert(row);
  if (error) throw error;
}

/** hours worked -> 'none' | 'half' | 'full'.  4 hours or less is half; more than 4 is full (limits come from the rules). */
function classify(hours, rules) {
  const h = Math.round((Number(hours) || 0) * 100) / 100;
  if (h <= 0 || h < rules.min_hours) return 'none';
  return h <= rules.half_up_to_hours ? 'half' : 'full';
}
const rateOf = (emp, status) => (status === 'full' ? Number(emp.batha_full) || 0 : status === 'half' ? Number(emp.batha_half) || 0 : 0);
const hasRates = emp => (Number(emp.batha_full) || 0) > 0 || (Number(emp.batha_half) || 0) > 0;

/** One batha session = the first 'in' and the last 'out' that follows it. */
function sessionOf(punches) {
  const s = punches.slice().sort((a, b) => new Date(a.punched_at) - new Date(b.punched_at));
  const first = s.find(p => p.kind === 'in') || null;
  const last = first ? s.filter(p => p.kind === 'out' && new Date(p.punched_at) > new Date(first.punched_at)).pop() || null : null;
  const hours = first && last ? Math.round(((new Date(last.punched_at) - new Date(first.punched_at)) / 3600000) * 100) / 100 : 0;
  return { first, last, hours, open: !!first && !last };
}

async function punchesBetween(empId, from, to) {
  let q = supabase.from('batha_punches').select('*'); if (empId !== '*') q = q.eq('employee_id', empId);
  const { data, error } = await q.gte('batha_date', from).lte('batha_date', to).order('punched_at', { ascending: true }).limit(empId === '*' ? 8000 : 2000);
  if (error) throw error;
  return data || [];
}
async function daysBetween(empId, from, to) {
  let q = supabase.from('batha_days').select('*'); if (empId !== '*') q = q.eq('employee_id', empId);
  const { data, error } = await q.gte('batha_date', from).lte('batha_date', to).order('batha_date', { ascending: true }).limit(20000);
  if (error) throw error;
  return data || [];
}
/** Work out the day from its punches and save it, unless the Admin has set that day by hand. */
async function syncDay(emp, date, rules) {
  const { data: have, error: g } = await supabase.from('batha_days').select('*').eq('employee_id', emp.id).eq('batha_date', date).maybeSingle();
  if (g) throw g;
  if (have && have.source === 'admin') return { kept: true, row: have };
  const s = sessionOf(await punchesBetween(emp.id, date, date));
  if (!s.first || !s.last) return { open: !!s.first, row: null };
  const status = classify(s.hours, rules), amount = rateOf(emp, status);
  const row = { employee_id: emp.id, batha_date: date, hours: s.hours, status, amount, site: s.first.site || '', source: 'auto', note: '', updated_by: null, updated_at: new Date().toISOString() };
  const { error } = await supabase.from('batha_days').upsert(row, { onConflict: 'employee_id,batha_date' });
  if (error) throw error;
  return { row };
}


/** Everything the report and the daily list need for a date range. */
async function build(q) {
  const from = String(q.from || ''), to = String(q.to || '');
  if (!P.validDay(from) || !P.validDay(to)) throw Object.assign(new Error('Choose the From and To dates.'), { user: true });
  if (to < from) throw Object.assign(new Error('The To date must be on or after the From date.'), { user: true });
  if ((new Date(to) - new Date(from)) / 86400000 > 400) throw Object.assign(new Error('Choose a period of at most 13 months.'), { user: true });
  const [{ data: emps, error: e1 }, days, punches] = await Promise.all([supabase.from('payroll_employees').select('id, emp_code, name, designation, site, status, batha_half, batha_full').limit(5000), daysBetween('*', from, to), punchesBetween('*', from, to)]);
  if (e1) throw e1;
  const site = String(q.site || '').trim(), text = String(q.q || '').trim().toLowerCase(), one = String(q.employee_id || '');
  const map = {}; (emps || []).forEach(e => { map[e.id] = e; });
  const pm = {}; punches.forEach(p => { const k = p.employee_id + '|' + p.batha_date; (pm[k] = pm[k] || []).push(p); });
  const rows = [], seen = {};
  const keep = e => e && (!site || (e.site || '') === site) && (!text || `${e.name} ${e.emp_code}`.toLowerCase().includes(text)) && (!one || e.id === one);
  days.forEach(d => {
    const e = map[d.employee_id]; if (!keep(e)) return; const date = String(d.batha_date).slice(0, 10), s = sessionOf(pm[d.employee_id + '|' + date] || []);
    const amount = d.amount !== null && d.amount !== undefined && !(Number(d.amount) === 0 && d.status !== 'none') ? Number(d.amount) : rateOf(e, d.status);
    seen[d.employee_id + '|' + date] = 1;
    rows.push({ employee_id: e.id, emp_code: e.emp_code, name: e.name, site: d.site || e.site || '', date, in: s.first ? s.first.punched_at : null, out: s.last ? s.last.punched_at : null, in_id: s.first ? s.first.id : null, out_id: s.last ? s.last.id : null, in_photo: !!(s.first && s.first.photo_path), out_photo: !!(s.last && s.last.photo_path), hours: Number(d.hours) || 0, status: d.status, amount: r2(amount), by_admin: d.source === 'admin', note: d.note || '' });
  });
  Object.keys(pm).forEach(k => {                 // punches that have no result yet (punched in, not out)
    if (seen[k]) return; const [eid, date] = k.split('|'), e = map[eid]; if (!keep(e)) return; const s = sessionOf(pm[k]);
    rows.push({ employee_id: e.id, emp_code: e.emp_code, name: e.name, site: (s.first && s.first.site) || e.site || '', date, in: s.first ? s.first.punched_at : null, out: s.last ? s.last.punched_at : null, in_id: s.first ? s.first.id : null, out_id: s.last ? s.last.id : null, in_photo: !!(s.first && s.first.photo_path), out_photo: !!(s.last && s.last.photo_path), hours: 0, status: 'open', amount: 0, by_admin: false, note: '' });
  });
  rows.sort((a, b) => (a.date === b.date ? a.emp_code.localeCompare(b.emp_code) : a.date < b.date ? 1 : -1));
  const sum = {};
  rows.forEach(r => { const x = sum[r.employee_id] = sum[r.employee_id] || { employee_id: r.employee_id, emp_code: r.emp_code, name: r.name, designation: map[r.employee_id].designation || '', site: r.site, half: 0, full: 0, none: 0, open: 0, hours: 0, amount: 0, half_rate: Number(map[r.employee_id].batha_half) || 0, full_rate: Number(map[r.employee_id].batha_full) || 0 };
    if (r.status === 'half') x.half++; else if (r.status === 'full') x.full++; else if (r.status === 'open') x.open++; else x.none++; x.hours += r.hours; x.amount += r.amount; });
  const summary = Object.values(sum).map(x => ({ ...x, hours: r2(x.hours), amount: r2(x.amount) })).sort((a, b) => a.emp_code.localeCompare(b.emp_code, undefined, { numeric: true }));
  const totals = summary.reduce((t, x) => ({ half: t.half + x.half, full: t.full + x.full, hours: r2(t.hours + x.hours), amount: r2(t.amount + x.amount), employees: t.employees + 1 }), { half: 0, full: 0, hours: 0, amount: 0, employees: 0 });
  return { from, to, summary, rows, totals, sites: [...new Set((emps || []).map(e => e.site).filter(Boolean))].sort() };
}

/* ── dates: weeks run Monday to Sunday ── */
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const mondayOf = d => addDays(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7));
function weeksIn(from, to) { const out = []; let s = from; while (s <= to) { const sun = addDays(mondayOf(s), 6), e = sun < to ? sun : to; out.push({ from: s, to: e }); s = addDays(e, 1); } return out; }
const lastDayOf = month => P.dayOf(month, P.daysInMonth(month));
function periodKind(from, to) { if (from === mondayOf(from) && to === addDays(from, 6)) return 'Weekly'; if (from.slice(8) === '01' && to === lastDayOf(from.slice(0, 7))) return 'Monthly'; return 'Period'; }
const istAt = (date, time) => new Date(`${date}T${time}:00+05:30`).toISOString();

/** Slips for a period: one per employee who has batha in it. q = { from, to, employee_id?, site?, q? } */
async function slipsFor(q) {
  const d = await build(q), by = {};
  d.rows.forEach(r => { (by[r.employee_id] = by[r.employee_id] || []).push(r); });
  const kind = periodKind(d.from, d.to), slips = [];
  d.summary.forEach(s => {
    const rows = (by[s.employee_id] || []).slice().sort((a, b) => (a.date < b.date ? -1 : 1));
    if (!rows.some(r => r.status === 'half' || r.status === 'full')) return;
    const weeks = weeksIn(d.from, d.to).map(w => { const x = { ...w, half: 0, full: 0, hours: 0, amount: 0 }; rows.filter(r => r.date >= w.from && r.date <= w.to).forEach(r => { if (r.status === 'half') x.half++; if (r.status === 'full') x.full++; x.hours += r.hours; x.amount += r.amount; }); x.hours = r2(x.hours); x.amount = r2(x.amount); return x; });
    slips.push({ emp_code: s.emp_code, name: s.name, designation: s.designation, site: s.site, from: d.from, to: d.to, kind, days: rows, weeks, half: s.half, full: s.full, hours: s.hours, amount: s.amount, half_rate: s.half_rate, full_rate: s.full_rate });
  });
  return slips;
}

/* ── missed batha punch: the employee asks, the Admin approves ── */
const userErr = msg => Object.assign(new Error(msg), { user: true });
const REQ_TAG = id => `Regularised ${id}`;
/** Adds the missing punch(es) for an approved request. Returns a short sentence about what was done. */
async function applyRequest(r, emp, rules) {
  const date = String(r.batha_date).slice(0, 10), existing = await punchesBetween(emp.id, date, date), s = sessionOf(existing);
  if (s.first && s.last) throw userErr('That day already has a complete batha punch. Nothing to add.');
  const inAt = istAt(date, r.in_time); let outAt = istAt(date, r.out_time); if (outAt <= inAt) outAt = new Date(new Date(outAt).getTime() + 86400000).toISOString();
  if (new Date(outAt) <= new Date(inAt) || new Date(outAt) - new Date(inAt) > 20 * 3600000) throw userErr('The out time must be after the in time, and within 20 hours.');
  const mk = (kind, at) => ({ employee_id: emp.id, batha_date: date, kind, punched_at: at, site: emp.site || '', lat: null, lng: null, accuracy_m: null, photo_path: null, device_id: null, client_id: null, note: REQ_TAG(r.id) });
  const rows = []; if (!s.first) rows.push(mk('in', inAt)); else if (new Date(outAt) <= new Date(s.first.punched_at)) throw userErr('The out time is before the punch in already made that day.'); rows.push(mk('out', outAt));
  const { error } = await supabase.from('batha_punches').insert(rows); if (error) throw error;
  const sync = await syncDay(emp, date, rules);
  return sync.kept ? 'The day was set by the Admin, so it was left as it is.' : sync.row ? `Batha for that day: ${sync.row.status === 'none' ? 'no batha' : sync.row.status} (${sync.row.hours} h).` : 'The punches were added.';
}
/** Takes back an approved request: removes the punches it added and works the day out again. */
async function revokeRequest(r, emp, rules) {
  const date = String(r.batha_date).slice(0, 10);
  const { error } = await supabase.from('batha_punches').delete().eq('employee_id', emp.id).eq('batha_date', date).eq('note', REQ_TAG(r.id)); if (error) throw error;
  const { data: day } = await supabase.from('batha_days').select('source').eq('employee_id', emp.id).eq('batha_date', date).maybeSingle();
  if (day && day.source === 'auto') { const { error: e2 } = await supabase.from('batha_days').delete().eq('employee_id', emp.id).eq('batha_date', date); if (e2) throw e2; await syncDay(emp, date, rules); return 'The punches were removed and the day was worked out again.'; }
  return day ? 'The punches were removed. The day was set by the Admin, so check it.' : 'The punches were removed.';
}

module.exports = { applyRequest, revokeRequest, userErr, build, slipsFor, addDays, mondayOf, weeksIn, periodKind, lastDayOf, istAt, DEFAULT_BATHA, parseBatha, loadBatha, saveBatha, classify, rateOf, hasRates, sessionOf, punchesBetween, daysBetween, syncDay, istParts: A.istParts };
