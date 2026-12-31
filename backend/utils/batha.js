/**
 * Batha (daily allowance): the rules the Admin sets, the day's result from the employee's batha punches,
 * and the database work shared by the employee app (/api/me/batha) and the Admin screens (/api/batha).
 */
const supabase = require('../config/supabase');
const A = require('./attendance');

const DEFAULT_BATHA = {
  enabled: true,            // the Batha tab is shown in the employee app
  photo_required: true,     // a photo with every batha punch
  location_required: false, // true = a batha punch is refused when the phone cannot give its location
  min_hours: 1,             // worked less than this many hours = no batha
  half_up_to_hours: 4,      // worked up to and including this many hours = half batha; more than this = full batha
  full_day_hours: 8,        // the normal working day, shown to the employee for guidance
};
const num = (v, lo, hi, name) => { const n = Number(v); if (v === '' || v === null || v === undefined || !Number.isFinite(n) || n < lo || n > hi) throw new Error(`${name} must be from ${lo} to ${hi}.`); return Math.round(n * 100) / 100; };
const flag = (v, name) => { if (typeof v !== 'boolean') throw new Error(`${name} must be on or off.`); return v; };
const FIELDS = [['enabled', 'flag', 'Batha'], ['photo_required', 'flag', 'Photo proof'], ['location_required', 'flag', 'Location'], ['min_hours', 'num', 'Least hours for batha', 0, 24], ['half_up_to_hours', 'num', 'Half batha up to (hours)', 0.5, 24], ['full_day_hours', 'num', 'Full working day (hours)', 1, 24]];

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

module.exports = { DEFAULT_BATHA, parseBatha, loadBatha, saveBatha, classify, rateOf, hasRates, sessionOf, punchesBetween, daysBetween, syncDay, istParts: A.istParts };
