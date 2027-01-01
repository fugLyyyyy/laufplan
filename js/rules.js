// Feste, nachvollziehbare Regeln. evaluate() schlägt nur vor, applyProposal() ändert nach Zustimmung.
import { LADDER, ROUTES, addDays, dayDiff } from './plan.js';

const clone = (x) => structuredClone(x);
export const paceText = (s) => { const r = Math.round(s); return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`; };
const byDate = (a, b) => a.date.localeCompare(b.date) || a.start - b.start;
const isRun = (r) => r.counts !== false;

export function tooHard(run, settings) {
  return run.feel === 'hart' || (run.a.easy.hr !== null && run.a.easy.hr > settings.easyHr[1]);
}

export function learnedPace(runs) {
  const good = runs.filter((r) => isRun(r) && r.a.flat.m >= 600).sort(byDate).slice(-6);
  if (good.length < 3) return { count: good.length, pace: null };
  const m = good.reduce((n, r) => n + r.a.flat.m, 0);
  const sec = good.reduce((n, r) => n + r.a.flat.sec, 0);
  return { count: good.length, pace: sec / m * 1000 };
}

const nextSunday = (plan, today, after = '') => plan.find((s) => s.day === 'so' && s.status === 'open' && s.date >= today && s.date > after);
const change = (s, to) => ({ id: s.id, from: { route: s.route, soll: s.soll, fast: s.fast }, to });
const solo = (route) => Math.round(ROUTES[route].km);

export function evaluate(state, today) {
  const { plan, settings } = state;
  const decided = new Set(state.decisions.map((d) => d.id));
  const runs = state.runs.filter(isRun).sort(byDate);
  const last = runs.at(-1);
  const out = [];
  const add = (p) => { if (!decided.has(p.id)) out.push(p); };

  // 1. Schmerzen gehen vor
  const hurt = runs.filter((r) => r.pain !== 'keine').at(-1);
  if (hurt && dayDiff(hurt.date, today) <= 7) {
    const until = addDays(hurt.date, 3);
    const s = plan.find((x) => x.id === hurt.sessionId)
      ?? plan.filter((x) => x.date <= hurt.date).at(-1);
    if (s) add({ id: `pain-${hurt.id}`, kind: 'pain', title: '3 Tage Pause, dann Woche wiederholen', until, week: s.week, repeat: s.repeat,
      reason: `Du hast nach dem Lauf Schmerzen gemeldet. Die restlichen Läufe dieser Woche fallen weg. Woche ${s.week} kommt noch einmal, alles danach rückt eine Woche nach hinten.` });
    if (out.length) return out;
  }
  const alarm = runs.some((r) => r.alarm && dayDiff(r.date, today) <= 14);

  // 2. Ausgefallene Sonntage: Distanzen rücken nach
  const missed = plan.filter((s) => s.day === 'so' && s.status === 'open' && s.date < today);
  const future = plan.filter((s) => s.day === 'so' && s.status === 'open' && s.date >= today && !s.relief);
  if (missed.length) {
    const queue = [...missed.filter((s) => !s.relief), ...future];
    const changes = future.map((s, i) => [s, queue[i]])
      .filter(([s, q]) => s.route !== q.route || s.fast !== q.fast)
      .map(([s, q]) => change(s, { route: q.route, soll: q.soll, fast: q.fast }));
    if (changes.length) add({ id: `missed-${missed.at(-1).id}`, kind: 'missed', title: 'Sonntagsläufe rücken nach hinten', missed: missed.map((s) => s.id), changes,
      reason: `${missed.length > 1 ? 'Ausgefallene Sonntagsläufe' : 'Ausgefallener Sonntagslauf'}: ${missed.map((s) => s.route).join(', ')}. Statt zu springen, machst du bei der verpassten Distanz weiter. Wenn du gelaufen bist, importiere zuerst den Lauf.` });
    if (out.length) return out;
  }

  const sun = last && nextSunday(plan, today, last.date);
  if (sun) {
    // 3. Zwei lockere Läufe nacheinander zu hart
    const usedUntil = state.decisions.filter((d) => d.kind === 'hard').map((d) => d.runDate).sort().at(-1) ?? '';
    const two = runs.filter((r) => r.date > usedUntil).slice(-2);
    const idx = LADDER.indexOf(sun.route);
    const hard = two.length === 2 && two.every((r) => tooHard(r, settings)) && dayDiff(last.date, today) <= 7;
    if (hard && (idx > 0 || sun.fast)) {
      const route = LADDER[Math.max(0, idx - 1)];
      add({ id: `hard-${last.id}`, kind: 'hard', runDate: last.date, title: `Sonntag ${route} statt ${sun.route}${sun.fast ? ', alles locker' : ''}`,
        changes: [change(sun, { route, soll: solo(route), fast: 0 })],
        reason: `Deine letzten zwei lockeren Läufe waren zu anstrengend: Puls über ${settings.easyHr[1]} oder Gefühl „hart“.` });
    } else if (last.legs && sun.fast && dayDiff(last.date, today) <= 7) {
      // 4. Schwere Beine
      add({ id: `legs-${last.id}`, kind: 'legs', title: 'Sonntag ohne zügige Kilometer', changes: [change(sun, { route: sun.route, soll: sun.soll, fast: 0 })],
        reason: 'Du hast schwere Beine gemeldet. Die Distanz bleibt, das Tempo ist durchgehend locker.' });
    }
    // 5. Zwei gute Wochen direkt davor
    const firsts = [...new Set(plan.map((s) => `${s.week}/${s.repeat}`))];
    const at = firsts.indexOf(`${sun.week}/${sun.repeat}`);
    const prev = firsts.slice(Math.max(0, at - 2), at);
    const core = plan.filter((s) => prev.includes(`${s.week}/${s.repeat}`) && s.day !== 'mo');
    const from = core[0]?.date;
    const span = runs.filter((r) => from && r.date >= addDays(from, -2));
    const grown = state.decisions.some((d) => d.kind === 'good' && d.accepted && from && d.date >= from);
    const good = prev.length === 2 && core.every((s) => s.status === 'done') && !alarm && !grown
      && span.every((r) => !tooHard(r, settings) && !r.legs && r.pain === 'keine' && !r.alarm && r.a.easy.hr !== null);
    const up = LADDER[idx + 1];
    if (!hard && good && !sun.relief && up && ROUTES[up].hm <= sun.maxHm) {
      add({ id: `good-${sun.id}`, kind: 'good', title: `Sonntag ${up} statt ${sun.route}`, changes: [change(sun, { route: up, soll: solo(up), fast: sun.fast })],
        reason: `Zwei Wochen lang war alles locker und beschwerdefrei. Die Runde bleibt im Höhenlimit von ${sun.maxHm} Hm.` });
    }
  }

  // 6. Eigene lockere Pace
  const l = learnedPace(runs);
  const mid = (settings.easyPace[0] + settings.easyPace[1]) / 2;
  if (l.pace && Math.abs(l.pace - mid) >= 10) {
    const c = Math.round(l.pace / 5) * 5;
    const easyPace = [c - 15, c + 15];
    if (easyPace[0] !== settings.easyPace[0]) add({ id: `pace-${last.id}`, kind: 'pace', title: `Lockere Pace ${paceText(easyPace[0])}–${paceText(easyPace[1])}`, easyPace,
      reason: `Auf flachen Abschnitten mit ${settings.easyHr[0]}–${settings.easyHr[1]} Puls läufst du im Schnitt ${paceText(l.pace)} min/km (aus ${l.count} Läufen).` });
  }
  return out;
}

export function applyProposal(state, p, accepted, today) {
  const next = clone(state);
  next.undo = { plan: clone(state.plan), settings: clone(state.settings), decisions: clone(state.decisions) };
  next.decisions.push({ id: p.id, kind: p.kind, title: p.title, reason: p.reason, accepted, date: today, ...(p.runDate && { runDate: p.runDate }) });
  if (accepted && p.kind === 'missed') for (const s of next.plan) if (p.missed.includes(s.id)) s.status = 'skipped';
  if (!accepted) return next;
  for (const c of p.changes ?? []) {
    const s = next.plan.find((x) => x.id === c.id);
    if (s?.status === 'open') Object.assign(s, c.to);
  }
  if (p.easyPace) next.settings.easyPace = p.easyPace;
  if (p.kind === 'pain') repeatWeek(next, p);
  return next;
}

function repeatWeek(state, { week, repeat, until }) {
  const same = state.plan.filter((s) => s.week === week && s.repeat === repeat);
  const end = same.at(-1).date;
  for (const s of state.plan) if (s.date > end) s.date = addDays(s.date, 7);
  const rep = Math.max(...state.plan.filter((s) => s.week === week).map((s) => s.repeat)) + 1;
  const copy = same.map((s) => ({ ...s, id: `w${week}r${rep}-${s.day}`, repeat: rep, date: addDays(s.date, 7), runId: null, status: 'open' }));
  for (const s of copy) if (s.date <= until) s.status = 'skipped';
  for (const s of same) if (s.status === 'open') s.status = 'skipped';
  state.plan = [...state.plan, ...copy].sort(byDate);
}
