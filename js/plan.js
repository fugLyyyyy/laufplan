// Plan, Routen und Datumshelfer. Daten stammen aus dem PDF-Laufplan.
export const ROUTES = {
  R03: { km: 3.00, hm: 30 }, A: { km: 3.20, hm: 35 }, R04: { km: 3.94, hm: 50 }, R04F: { km: 3.96, hm: 40 },
  R05: { km: 4.86, hm: 55 }, R05F: { km: 4.89, hm: 45 }, R06: { km: 6.13, hm: 65 }, R07: { km: 6.94, hm: 65 },
  R08: { km: 8.17, hm: 100 }, R09: { km: 8.97, hm: 100 }, R10: { km: 9.99, hm: 120 }, R11: { km: 10.88, hm: 150 },
  R12: { km: 11.97, hm: 185 }, R15: { km: 14.49, hm: 180 },
};
export const LADDER = ['R03', 'R04', 'R05F', 'R06', 'R07', 'R08', 'R09', 'R10', 'R11', 'R12'];

const WEEKS = [ // [Mo, Soll], [Mi, Soll], [So, Soll, zügige km], max. Hm
  [['R03', 3], ['R04', 4], ['R05F', 5, 0], 50],
  [['R03', 3], ['R05F', 5], ['R06', 6, 0], 75],
  [['R03', 3], ['R05F', 5], ['R08', 8, 0], 100],
  [['R03', 3], ['R04', 4], ['R05F', 6, 0], 60],
  [['R04', 4], ['R05F', 6], ['R09', 9, 2], 100],
  [['R04', 4], ['R05F', 6], ['R10', 10, 2], 125],
  [['R05F', 5], ['R07', 7], ['R11', 11, 3], 150],
  [['R05F', 5], ['R07', 7], ['R12', 12, 3], 200],
];

export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
export function localIso(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function createPlan(start = '2027-01-04') {
  return WEEKS.flatMap(([mo, mi, so, maxHm], i) => {
    const monday = addDays(start, i * 7);
    const s = (day, off, [route, soll, fast = 0], limit) => ({
      id: `w${i + 1}-${day}`, week: i + 1, repeat: 0, day, date: addDays(monday, off), route, soll, fast,
      maxHm: limit, relief: i === 3, status: 'open', runId: null,
    });
    return [s('mo', 0, mo, null), s('mi', 2, mi, 50), s('so', 6, so, maxHm)];
  });
}

export const DEFAULTS = { easyPace: [350, 380], fastPace: [305, 315], easyHr: [120, 140], fastHr: [146, 160], zones: [120, 134, 146, 161] };

// Passenden Termin suchen: gleicher Tag, sonst höchstens 2 Tage daneben
export function matchSession(plan, date, km) {
  return plan.filter((s) => s.status !== 'done' && Math.abs(dayDiff(s.date, date)) <= 2)
    .sort((a, b) => Math.abs(dayDiff(a.date, date)) - Math.abs(dayDiff(b.date, date))
      || Math.abs(ROUTES[a.route].km - km) - Math.abs(ROUTES[b.route].km - km))[0] ?? null;
}
export function guessRoute(km, planned) {
  const off = (r) => Math.abs(ROUTES[r].km - km) / ROUTES[r].km;
  if (planned && off(planned) <= 0.08) return planned;
  const best = Object.keys(ROUTES).sort((a, b) => off(a) - off(b))[0];
  return off(best) <= 0.05 ? best : null;
}
