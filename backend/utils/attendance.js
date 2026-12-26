/**
 * Employee attendance: the rules the Admin sets, the site check, the day's result from punches.
 * Pure helpers (no database) except load/saveRules.
 */
const supabase = require('../config/supabase');

const DEFAULT_RULES = {
  // Working hours
  full_day_hours: 8,        // this many hours or more = Present
  half_day_hours: 4,        // this many up to the full day = Half day; less = Absent
  late_after: '08:15',      // first punch in after this time = Late
  grace_minutes: 0,         // extra minutes allowed after "late after" before a person is marked Late
  min_minutes_before_out: 2,// punch out is refused sooner than this after punching in (stops accidental double taps)
  auto_overtime: false,     // work beyond the overtime start is added as overtime hours automatically
  overtime_after_hours: 9,  // overtime starts after this many hours in a day
  // Punching
  geofence_on: true,        // check the place of every punch
  radius_m: 150,            // allowed distance from a site (each site can have its own)
  outside_action: 'block',  // 'block' = refuse a punch outside the site, 'flag' = accept it and mark it "outside site"
  max_accuracy_m: 200,      // refuse a punch when the phone's GPS is less accurate than this (0 = do not check)
  selfie_required: true,    // a photo with every punch
  device_lock: true,        // one phone per employee
  offline_allowed: true,    // a punch made with no network is kept on the phone and sent later
  offline_max_hours: 36,    // a saved punch older than this is not accepted
  reminder_time: '19:00',   // people who punched in but not out show as "Working" after this time
  // Requests from the app
  allow_leave: true, allow_regularise: true, allow_permission: true, allow_overtime: true,
  leave_days_back: 30,      // leave can be asked for dates from this many days ago
  leave_max_days: 31,       // longest single leave request
  regularise_days_back: 14, // a missed punch can be fixed for this many days back
  permission_max_hours: 8, overtime_max_hours: 12,
  // Supervisor muster (marking the team from the app)
  allow_muster: true, muster_days_back: 2,
  // Sign-in security
  max_login_fails: 5, lock_minutes: 15, session_days: 7, min_password_length: 6,
};
const hhmm = (v, name) => { const s = String(v || '').trim(); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw new Error(`${name} must be a time like 08:15.`); return s; };
const num = (v, lo, hi, name) => { const n = Number(v); if (v === '' || v === null || !Number.isFinite(n) || n < lo || n > hi) throw new Error(`${name} must be from ${lo} to ${hi}.`); return Math.round(n * 100) / 100; };
const int = (v, lo, hi, name) => Math.round(num(v, lo, hi, name));
const flag = (v, name) => { if (typeof v !== 'boolean') throw new Error(`${name} must be on or off.`); return v; };
// [key, kind, a, b, label]
const FIELDS = [
  ['full_day_hours', 'num', 1, 24, 'Full day hours'], ['half_day_hours', 'num', 0.5, 24, 'Half day hours'], ['late_after', 'time', 0, 0, 'Late after'],
  ['grace_minutes', 'int', 0, 120, 'Grace minutes'], ['min_minutes_before_out', 'int', 0, 240, 'Minimum minutes before punch out'],
  ['auto_overtime', 'flag', 0, 0, 'Automatic overtime'], ['overtime_after_hours', 'num', 1, 24, 'Overtime starts after (hours)'],
  ['geofence_on', 'flag', 0, 0, 'Site check'], ['radius_m', 'int', 20, 5000, 'Distance from site'], ['max_accuracy_m', 'int', 0, 2000, 'Location accuracy limit'],
  ['selfie_required', 'flag', 0, 0, 'Selfie'], ['device_lock', 'flag', 0, 0, 'One phone per employee'], ['offline_allowed', 'flag', 0, 0, 'Punch without network'],
  ['offline_max_hours', 'int', 1, 72, 'Saved punch age limit'], ['reminder_time', 'time', 0, 0, 'Reminder time'],
  ['allow_leave', 'flag', 0, 0, 'Leave requests'], ['allow_regularise', 'flag', 0, 0, 'Missed punch requests'], ['allow_permission', 'flag', 0, 0, 'Permission requests'], ['allow_overtime', 'flag', 0, 0, 'Overtime requests'],
  ['leave_days_back', 'int', 0, 180, 'Leave: days back'], ['leave_max_days', 'int', 1, 90, 'Leave: longest request'], ['regularise_days_back', 'int', 1, 90, 'Missed punch: days back'],
  ['permission_max_hours', 'num', 1, 12, 'Permission: most hours'], ['overtime_max_hours', 'num', 1, 16, 'Overtime: most hours'],
  ['allow_muster', 'flag', 0, 0, 'Supervisor muster'], ['muster_days_back', 'int', 0, 7, 'Muster: days back'],
  ['max_login_fails', 'int', 3, 10, 'Wrong tries before lock'], ['lock_minutes', 'int', 1, 240, 'Lock minutes'], ['session_days', 'int', 1, 60, 'Stay signed in (days)'], ['min_password_length', 'int', 4, 20, 'Minimum password length'],
];

function parseRules(b, base = DEFAULT_RULES) {
  try {
    const r = { ...DEFAULT_RULES, ...base }; b = b || {};
    for (const [k, kind, lo, hi, label] of FIELDS) {
      if (b[k] === undefined) continue;
      r[k] = kind === 'num' ? num(b[k], lo, hi, label) : kind === 'int' ? int(b[k], lo, hi, label) : kind === 'time' ? hhmm(b[k], label) : flag(b[k], label);
    }
    if (b.outside_action !== undefined) { if (b.outside_action !== 'block' && b.outside_action !== 'flag') throw new Error('Choose what happens to a punch outside the site.'); r.outside_action = b.outside_action; }
    if (r.half_day_hours >= r.full_day_hours) throw new Error('Half day hours must be less than full day hours.');
    if (r.auto_overtime && r.overtime_after_hours < r.full_day_hours) throw new Error('Overtime should start at or after the full day hours.');
    return { rules: r };
  } catch (e) { return { error: e.message }; }
}
async function loadRules() {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', 'attendance_rules').maybeSingle();
  if (error) throw error;
  return { ...DEFAULT_RULES, ...((data && data.value) || {}) };
}
async function saveRules(rules, user) {
  const row = { key: 'attendance_rules', value: rules, updated_at: new Date().toISOString(), updated_by_name: user && user.name };
  const { data: have, error: g } = await supabase.from('app_settings').select('key').eq('key', 'attendance_rules').maybeSingle();
  if (g) throw g;
  const { error } = have ? await supabase.from('app_settings').update(row).eq('key', 'attendance_rules') : await supabase.from('app_settings').insert(row);
  if (error) throw error;
}

/** Metres between two points on the earth. */
function distanceM(lat1, lng1, lat2, lng2) {
  const R = 6371000, rad = x => x * Math.PI / 180;
  const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(a))));
}
/** The nearest site that has a location. sites = [{ name, lat, lng, radius_m }]. */
function nearestSite(sites, lat, lng, rules) {
  let best = null;
  for (const s of sites) {
    if (s.lat === null || s.lat === undefined || s.lng === null || s.lng === undefined) continue;
    const d = distanceM(Number(s.lat), Number(s.lng), lat, lng), allow = Number(s.radius_m) || rules.radius_m;
    if (!best || d < best.distance) best = { name: s.name, distance: d, allow };
  }
  return best;      // null when no site has a location yet
}

const istParts = ms => { const d = new Date(ms + 5.5 * 3600000); return { date: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16) }; };
/** The latest first punch that is still on time (late-after time plus grace). */
function lateLimit(rules) { const [h, m] = String(rules.late_after).split(':').map(Number), t = Math.min(23 * 60 + 59, h * 60 + m + (Number(rules.grace_minutes) || 0)); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; }
/** Result of a day from its punches (each { kind, punched_at }). */
function dayResult(punches, rules) {
  const ins = punches.filter(p => p.kind === 'in').sort((a, b) => new Date(a.punched_at) - new Date(b.punched_at));
  const outs = punches.filter(p => p.kind === 'out').sort((a, b) => new Date(a.punched_at) - new Date(b.punched_at));
  const first = ins[0] || null, last = outs[outs.length - 1] || null;
  const hours = first && last ? Math.max(0, (new Date(last.punched_at) - new Date(first.punched_at)) / 3600000) : 0;
  const late = first ? istParts(new Date(first.punched_at).getTime()).time > lateLimit(rules) : false;
  let status = null;
  if (first && last) status = hours >= rules.full_day_hours ? 'P' : hours >= rules.half_day_hours ? 'H' : 'A';
  return { first, last, hours: Math.round(hours * 100) / 100, late, status, open: !!first && !last };
}

const DAYS_PHONE = p => String(p || '').replace(/\D/g, '').slice(-10);

module.exports = { lateLimit, DEFAULT_RULES, parseRules, loadRules, saveRules, distanceM, nearestSite, dayResult, istParts, DAYS_PHONE };
