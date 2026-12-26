/**
 * Employee attendance: the rules the Admin sets, the site check, the day's result from punches.
 * Pure helpers (no database) except load/saveRules.
 */
const supabase = require('../config/supabase');

const DEFAULT_RULES = {
  full_day_hours: 8,        // this many hours or more = Present
  half_day_hours: 4,        // this many up to the full day = Half day; less = Absent
  late_after: '08:15',      // punch in after this time = Late
  radius_m: 150,            // a punch must be within this distance of a site (each site can have its own)
  geofence_on: true,        // check the place of every punch
  selfie_required: true,    // a photo with every punch
  device_lock: true,        // one phone per employee
  reminder_time: '19:00',   // people who punched in but not out are reminded after this time
};
const hhmm = (v, name) => { const s = String(v || '').trim(); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw new Error(`${name} must be a time like 08:15.`); return s; };
const num = (v, lo, hi, name) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${name} must be from ${lo} to ${hi}.`); return Math.round(n * 100) / 100; };
const flag = (v, name) => { if (typeof v !== 'boolean') throw new Error(`${name} must be on or off.`); return v; };

function parseRules(b, base = DEFAULT_RULES) {
  try {
    const r = { ...DEFAULT_RULES, ...base }; b = b || {};
    if (b.full_day_hours !== undefined) r.full_day_hours = num(b.full_day_hours, 1, 24, 'Full day hours');
    if (b.half_day_hours !== undefined) r.half_day_hours = num(b.half_day_hours, 0.5, 24, 'Half day hours');
    if (b.late_after !== undefined) r.late_after = hhmm(b.late_after, 'Late after');
    if (b.radius_m !== undefined) r.radius_m = Math.round(num(b.radius_m, 20, 5000, 'Distance from site'));
    if (b.geofence_on !== undefined) r.geofence_on = flag(b.geofence_on, 'Site check');
    if (b.selfie_required !== undefined) r.selfie_required = flag(b.selfie_required, 'Selfie');
    if (b.device_lock !== undefined) r.device_lock = flag(b.device_lock, 'One phone per employee');
    if (b.reminder_time !== undefined) r.reminder_time = hhmm(b.reminder_time, 'Reminder time');
    if (r.half_day_hours >= r.full_day_hours) throw new Error('Half day hours must be less than full day hours.');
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
/** Result of a day from its punches (each { kind, punched_at }). */
function dayResult(punches, rules) {
  const ins = punches.filter(p => p.kind === 'in').sort((a, b) => new Date(a.punched_at) - new Date(b.punched_at));
  const outs = punches.filter(p => p.kind === 'out').sort((a, b) => new Date(a.punched_at) - new Date(b.punched_at));
  const first = ins[0] || null, last = outs[outs.length - 1] || null;
  const hours = first && last ? Math.max(0, (new Date(last.punched_at) - new Date(first.punched_at)) / 3600000) : 0;
  const late = first ? istParts(new Date(first.punched_at).getTime()).time > rules.late_after : false;
  let status = null;
  if (first && last) status = hours >= rules.full_day_hours ? 'P' : hours >= rules.half_day_hours ? 'H' : 'A';
  return { first, last, hours: Math.round(hours * 100) / 100, late, status, open: !!first && !last };
}

const DAYS_PHONE = p => String(p || '').replace(/\D/g, '').slice(-10);

module.exports = { DEFAULT_RULES, parseRules, loadRules, saveRules, distanceM, nearestSite, dayResult, istParts, DAYS_PHONE };
