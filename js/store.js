import { createPlan, DEFAULTS, ROUTES } from './plan.js';
const KEY = 'laufplan-v1';
export const fresh = () => ({ version: 1, plan: createPlan(), settings: structuredClone(DEFAULTS), runs: [], decisions: [], undo: null, backupAt: null });

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const isDate = (x) => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x);
const pair = (x, n = 2) => Array.isArray(x) && x.length === n && x.every(isNum);

export function validate(s) {
  const ok = s?.version === 1 && Array.isArray(s.plan) && Array.isArray(s.runs) && Array.isArray(s.decisions)
    && s.plan.length > 0 && s.plan.every((p) => isDate(p.date) && ROUTES[p.route] && ['mo', 'mi', 'so'].includes(p.day) && /^w\d+(r\d+)?-(mo|mi|so)$/.test(p.id)
      && isNum(p.week) && isNum(p.repeat) && isNum(p.fast) && isNum(p.soll) && ['open', 'done', 'skipped'].includes(p.status))
    && s.runs.every((r) => /^r\d+$/.test(r.id) && isDate(r.date) && isNum(r.start) && isNum(r.a?.dist) && isNum(r.a.time) && isNum(r.a.pace)
      && r.a.hist && r.a.easy && r.a.flat && Array.isArray(r.a.splits) && Array.isArray(r.a.series))
    && pair(s.settings?.easyPace) && pair(s.settings.fastPace) && pair(s.settings.easyHr) && pair(s.settings.fastHr) && pair(s.settings.zones, 4);
  if (!ok) throw new Error('Das ist kein gültiges Laufplan-Backup.');
  return s;
}
export function load() {
  const raw = localStorage.getItem(KEY);
  return raw ? validate(JSON.parse(raw)) : fresh();
}
export const save = (s) => localStorage.setItem(KEY, JSON.stringify(s));
export const rawData = () => localStorage.getItem(KEY);
