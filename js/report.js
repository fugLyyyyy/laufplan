import { ROUTES } from './plan.js';
import { paceText } from './rules.js';
const km = (x) => x.toFixed(2).replace('.', ',');

export function feedback(run, session, settings) {
  const { a } = run;
  const out = [];
  if (run.counts === false) return ['Diese Aufzeichnung zählt nicht für deinen Plan.'];
  const route = run.route ?? session?.route;
  if (session && route) {
    const diff = a.dist / 1000 - ROUTES[route].km;
    out.push(Math.abs(diff) <= 0.3 ? `Distanz passt: ${km(a.dist / 1000)} km auf ${route}.`
      : `Du bist ${km(Math.abs(diff))} km ${diff > 0 ? 'mehr' : 'weniger'} gelaufen als die Runde ${route} lang ist.`);
  }
  const [lo, hi] = settings.easyHr;
  const hr = a.easy.hr;
  const part = a.fast ? 'Im lockeren Teil' : 'Im Schnitt';
  if (hr === null) out.push('Die Datei enthält keinen Puls. Gewertet wird nur dein Gefühl.');
  else if (hr > hi) out.push(`${part} lag dein Puls bei ${Math.round(hr)}, über deinem lockeren Bereich (${lo}–${hi}). Lauf das nächste Mal langsamer.`);
  else if (hr < lo) out.push(`${part} lag dein Puls bei ${Math.round(hr)}. Das war sehr locker.`);
  else out.push(`${part} lag dein Puls bei ${Math.round(hr)}. Das war richtig locker.`);
  if (a.easy.pace && hr !== null && hr <= hi && a.easy.pace < settings.easyPace[0] - 5) out.push(`Die Pace ${paceText(a.easy.pace)} war schneller als geplant. Bei diesem Puls ist das in Ordnung.`);
  if (a.fast) {
    const ok = a.fast.hr === null || a.fast.hr <= settings.fastHr[1];
    out.push(`Zügige Kilometer: ${paceText(a.fast.pace)} min/km${a.fast.hr === null ? '' : ` bei Puls ${Math.round(a.fast.hr)}`}. ${ok ? `Ziel war ${paceText(settings.fastPace[0])}–${paceText(settings.fastPace[1])}.` : `Das war über ${settings.fastHr[1]}, also zu hart.`}`);
  }
  if (session?.maxHm && a.ascent !== null && a.ascent > session.maxHm * 1.15) out.push(`${a.ascent} Höhenmeter liegen über dem Limit von ${session.maxHm}.`);
  return out;
}
