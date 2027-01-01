(function(){'use strict';
if(!Array.prototype.at)Object.defineProperty(Array.prototype,'at',{value:function(i){return this[i<0?this.length+i:i];},configurable:true,writable:true});
if(!Array.prototype.findLast)Object.defineProperty(Array.prototype,'findLast',{value:function(fn){for(var i=this.length-1;i>=0;i--)if(fn(this[i],i,this))return this[i];},configurable:true,writable:true});
if(!window.structuredClone)window.structuredClone=function(obj){return JSON.parse(JSON.stringify(obj));};
const modules=Object.create(null);
modules['plan']=(function(){
// Plan, Routen und Datumshelfer. Daten stammen aus dem PDF-Laufplan.
const ROUTES = {
  R03: { km: 3.00, hm: 30 }, A: { km: 3.20, hm: 35 }, R04: { km: 3.94, hm: 50 }, R04F: { km: 3.96, hm: 40 },
  R05: { km: 4.86, hm: 55 }, R05F: { km: 4.89, hm: 45 }, R06: { km: 6.13, hm: 65 }, R07: { km: 6.94, hm: 65 },
  R08: { km: 8.17, hm: 100 }, R09: { km: 8.97, hm: 100 }, R10: { km: 9.99, hm: 120 }, R11: { km: 10.88, hm: 150 },
  R12: { km: 11.97, hm: 185 }, R15: { km: 14.49, hm: 180 },
};
const LADDER = ['R03', 'R04', 'R05F', 'R06', 'R07', 'R08', 'R09', 'R10', 'R11', 'R12'];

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

function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
function localIso(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function createPlan(start = '2027-01-04') {
  return WEEKS.flatMap(([mo, mi, so, maxHm], i) => {
    const monday = addDays(start, i * 7);
    const s = (day, off, [route, soll, fast = 0], limit) => ({
      id: `w${i + 1}-${day}`, week: i + 1, repeat: 0, day, date: addDays(monday, off), route, soll, fast,
      maxHm: limit, relief: i === 3, status: 'open', runId: null,
    });
    return [s('mo', 0, mo, null), s('mi', 2, mi, 50), s('so', 6, so, maxHm)];
  });
}

const DEFAULTS = { easyPace: [350, 380], fastPace: [305, 315], easyHr: [120, 140], fastHr: [146, 160], zones: [120, 134, 146, 161] };

// Passenden Termin suchen: gleicher Tag, sonst höchstens 2 Tage daneben
function matchSession(plan, date, km) {
  return plan.filter((s) => s.status !== 'done' && Math.abs(dayDiff(s.date, date)) <= 2)
    .sort((a, b) => Math.abs(dayDiff(a.date, date)) - Math.abs(dayDiff(b.date, date))
      || Math.abs(ROUTES[a.route].km - km) - Math.abs(ROUTES[b.route].km - km))[0] ?? null;
}
function guessRoute(km, planned) {
  const off = (r) => Math.abs(ROUTES[r].km - km) / ROUTES[r].km;
  if (planned && off(planned) <= 0.08) return planned;
  const best = Object.keys(ROUTES).sort((a, b) => off(a) - off(b))[0];
  return off(best) <= 0.05 ? best : null;
}

return {ROUTES,LADDER,addDays,dayDiff,localIso,createPlan,DEFAULTS,matchSession,guessRoute};
})();
modules['parse']=(function(){
// Liest FIT, GPX und TCX. Ergebnis: {start, sport, records:[{t,dist,hr,alt,lat,lon}], pauses, totals}
const FIT_EPOCH = 631065600;
const SIZES = { 0: 1, 1: 1, 2: 1, 3: 2, 4: 2, 5: 4, 6: 4, 7: 1, 8: 4, 9: 8, 10: 1, 11: 2, 12: 4, 13: 1, 14: 8, 15: 8, 16: 8 };
const INVALID = { 0: 0xff, 1: 0x7f, 2: 0xff, 3: 0x7fff, 4: 0xffff, 5: 0x7fffffff, 6: 0xffffffff, 10: 0, 11: 0, 12: 0, 13: 0xff };

function readValue(v, p, size, base, le) {
  const b = base & 0x1f;
  if (b === 7 || SIZES[b] !== size) return undefined; // Texte und Listen brauchen wir nicht
  let x;
  switch (b) {
    case 1: x = v.getInt8(p); break;
    case 3: x = v.getInt16(p, le); break;
    case 4: case 11: x = v.getUint16(p, le); break;
    case 5: x = v.getInt32(p, le); break;
    case 6: case 12: x = v.getUint32(p, le); break;
    case 8: x = v.getFloat32(p, le); return Number.isFinite(x) ? x : undefined;
    case 9: x = v.getFloat64(p, le); return Number.isFinite(x) ? x : undefined;
    case 14: case 15: case 16: return undefined;
    default: x = v.getUint8(p);
  }
  return x === INVALID[b] ? undefined : x;
}

function parseFit(buffer) {
  const v = new DataView(buffer);
  const bad = () => new Error('Die FIT-Datei ist beschädigt oder unvollständig.');
  if (v.byteLength < 14) throw bad();
  const head = v.getUint8(0);
  if (String.fromCharCode(...[8, 9, 10, 11].map((i) => v.getUint8(i))) !== '.FIT') throw new Error('Das ist keine FIT-Datei.');
  const end = head + v.getUint32(4, true);
  if (end > v.byteLength) throw bad();
  const defs = {};
  const msgs = [];
  let p = head;
  let lastTs = 0;
  try {
    while (p < end) {
      const h = v.getUint8(p++);
      let local = h & 0x0f;
      let ts;
      if (h & 0x80) {
        local = (h >> 5) & 3;
        const off = h & 0x1f;
        ts = lastTs - (lastTs % 32) + off + (off < lastTs % 32 ? 32 : 0);
        lastTs = ts;
      } else if (h & 0x40) {
        const le = v.getUint8(p + 1) === 0;
        const num = v.getUint16(p + 2, le);
        const n = v.getUint8(p + 4);
        p += 5;
        const fields = [];
        for (let i = 0; i < n; i++, p += 3) fields.push([v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2)]);
        let dev = 0;
        if (h & 0x20) {
          const d = v.getUint8(p++);
          for (let i = 0; i < d; i++, p += 3) dev += v.getUint8(p + 1);
        }
        defs[local] = { le, num, fields, dev };
        continue;
      }
      const def = defs[local];
      if (!def) throw bad();
      const f = {};
      for (const [id, size, base] of def.fields) {
        const x = readValue(v, p, size, base, def.le);
        if (x !== undefined) f[id] = x;
        p += size;
      }
      p += def.dev;
      if (p > end) throw bad();
      if (f[253] !== undefined) lastTs = f[253];
      else if (ts !== undefined) f[253] = ts;
      msgs.push({ num: def.num, f });
    }
  } catch { throw bad(); }

  const records = [];
  const pauses = [];
  const sessions = [];
  let stop = null;
  for (const { num, f } of msgs) {
    const t = f[253] === undefined ? undefined : f[253] + FIT_EPOCH;
    if (num === 20 && t !== undefined) {
      const rawAlt = f[78] ?? f[2];
      const r = { t };
      if (f[3] > 0) r.hr = f[3];
      if (f[5] !== undefined) r.dist = f[5] / 100;
      if (rawAlt !== undefined) r.alt = rawAlt / 5 - 500;
      if (f[0] !== undefined && f[1] !== undefined) {
        r.lat = f[0] * 180 / 2 ** 31;
        r.lon = f[1] * 180 / 2 ** 31;
      }
      records.push(r);
    } else if (num === 21 && f[0] === 0 && t !== undefined) {
      if (f[1] === 1 || f[1] === 4) stop ??= t;
      else if (f[1] === 0 && stop !== null) { pauses.push([stop, t]); stop = null; }
    } else if (num === 18) sessions.push(f);
  }
  const totals = {};
  if (sessions.length === 1) {
    const s = sessions[0];
    if (s[8]) totals.time = s[8] / 1000;
    if (s[9]) totals.dist = s[9] / 100;
    if (s[16]) totals.hrAvg = s[16];
    if (s[17]) totals.hrMax = s[17];
    if (s[22] !== undefined) totals.ascent = s[22];
  }
  const code = sessions[0]?.[5];
  return finish(records, pauses, totals, code === undefined ? 'unknown' : code === 1 ? 'running' : 'other');
}

const tag = (s, name) => s.match(new RegExp(`<(?:[\\w.-]+:)?${name}\\b[^>]*>\\s*([^<]*?)\\s*</`, 'i'))?.[1];
const num = (s) => (s === undefined || s === '' || !Number.isFinite(Number(s)) ? undefined : Number(s));

function textPoint(time, o) {
  const ms = Date.parse(time);
  if (!Number.isFinite(ms)) return null;
  const r = { t: ms / 1000 };
  for (const k in o) if (o[k] !== undefined) r[k] = o[k];
  return r;
}

const sportOf = (s) => (!s ? 'unknown' : /run|lauf/i.test(s) ? 'running' : 'other');

function parseGpx(text) {
  const recs = [];
  const pauses = [];
  const segs = text.match(/<trkseg\b[\s\S]*?<\/trkseg>/gi) ?? [];
  let prevEnd = null;
  for (const seg of segs) {
    const pts = [];
    for (const m of seg.matchAll(/<trkpt\b([^>]*)>([\s\S]*?)<\/trkpt>/gi)) {
      const at = (n) => num(m[1].match(new RegExp(`\\b${n}=["']([^"']+)`))?.[1]);
      const r = textPoint(tag(m[2], 'time'), { lat: at('lat'), lon: at('lon'), alt: num(tag(m[2], 'ele')), hr: num(tag(m[2], 'hr')) });
      if (r) pts.push(r);
    }
    if (!pts.length) continue;
    if (prevEnd !== null && pts[0].t > prevEnd) pauses.push([prevEnd, pts[0].t]);
    prevEnd = pts.at(-1).t;
    recs.push(...pts);
  }
  if (!recs.length) throw new Error('Diese GPX-Datei enthält nur eine Strecke, aber keinen aufgezeichneten Lauf.');
  return finish(recs, pauses, {}, sportOf(tag(text, 'type')));
}

function parseTcx(text) {
  const recs = [];
  for (const m of text.matchAll(/<Trackpoint\b[^>]*>([\s\S]*?)<\/Trackpoint>/gi)) {
    const s = m[1];
    const hr = s.match(/<HeartRateBpm\b[^>]*>([\s\S]*?)<\/HeartRateBpm>/i)?.[1];
    const r = textPoint(tag(s, 'Time'), {
      lat: num(tag(s, 'LatitudeDegrees')), lon: num(tag(s, 'LongitudeDegrees')),
      alt: num(tag(s, 'AltitudeMeters')), dist: num(tag(s, 'DistanceMeters')), hr: hr && num(tag(hr, 'Value')),
    });
    if (r) recs.push(r);
  }
  return finish(recs, [], {}, sportOf(text.match(/<Activity\b[^>]*Sport=["']([^"']+)/i)?.[1]));
}

function haversine(a, b) {
  const q = Math.PI / 180;
  const x = Math.sin((b.lat - a.lat) * q / 2) ** 2
    + Math.cos(a.lat * q) * Math.cos(b.lat * q) * Math.sin((b.lon - a.lon) * q / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(x)));
}

function finish(raw, pauses, totals, sport) {
  raw.sort((a, b) => a.t - b.t);
  const records = [];
  for (const r of raw) {
    const last = records.at(-1);
    if (last && last.t === r.t) Object.assign(last, r);
    else records.push(r);
  }
  const hasDist = records.some((r) => r.dist > 0);
  let d = 0;
  let lastPos = null;
  for (const r of records) {
    if (hasDist) d = Math.max(d, r.dist ?? d);
    else if (r.lat !== undefined && r.lon !== undefined) {
      if (lastPos) d += haversine(lastPos, r);
      lastPos = r;
    }
    r.dist = d;
  }
  if (records.length < 2 || d < 100) throw new Error('In der Datei steckt kein auswertbarer Lauf (zu wenig Strecke oder Messpunkte).');
  return { start: records[0].t, sport, records, pauses, totals };
}

function parseFile(name, buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length > 11 && String.fromCharCode(...bytes.slice(8, 12)) === '.FIT') return parseFit(buffer);
  const text = new TextDecoder().decode(buffer);
  if (/<TrainingCenterDatabase/i.test(text)) return parseTcx(text);
  if (/<gpx\b/i.test(text)) return parseGpx(text);
  throw new Error(`„${name}“ ist keine FIT-, TCX- oder GPX-Datei.`);
}

return {parseFit,parseGpx,parseTcx,parseFile};
})();
modules['analyse']=(function(){
// Macht aus Messpunkten eine kompakte Auswertung ohne GPS-Koordinaten.
function steps(run) {
  const out = [];
  const rs = run.records;
  for (let i = 1; i < rs.length; i++) {
    const a = rs[i - 1];
    const b = rs[i];
    let dt = b.t - a.t;
    const dd = b.dist - a.dist;
    for (const [x, y] of run.pauses) dt -= Math.max(0, Math.min(b.t, y) - Math.max(a.t, x));
    if (dt > 10 && dd / dt < 0.5) dt = 0; // Lücke ohne Bewegung = Pause
    out.push({ d0: a.dist, d1: b.dist, dt: Math.max(0, dt), hr: b.hr ?? a.hr, a0: a.alt, a1: b.alt });
  }
  return out;
}

// Zeit, Puls und Höhe eines Streckenabschnitts; Schritte werden an den Grenzen anteilig geteilt.
function section(st, from, to) {
  let sec = 0; let m = 0; let hrSum = 0; let hrSec = 0;
  for (const s of st) {
    const len = s.d1 - s.d0;
    let part;
    if (len > 0) part = Math.max(0, Math.min(s.d1, to) - Math.max(s.d0, from)) / len;
    else part = s.d0 >= from && s.d0 < to ? 1 : 0;
    if (!part) continue;
    sec += s.dt * part;
    m += len * part;
    if (s.hr) { hrSum += s.hr * s.dt * part; hrSec += s.dt * part; }
  }
  return { sec, m, hr: hrSec ? hrSum / hrSec : null, pace: m > 0 ? sec / m * 1000 : null };
}

function altAt(rs, d) {
  let prev = null;
  for (const r of rs) {
    if (r.alt === undefined) continue;
    if (r.dist >= d) {
      if (!prev || r.dist === prev.dist) return r.alt;
      return prev.alt + (r.alt - prev.alt) * (d - prev.dist) / (r.dist - prev.dist);
    }
    prev = r;
  }
  return prev?.alt ?? null;
}

function ascent(rs, threshold = 3) {
  let ref = null; let up = 0;
  for (const { alt } of rs) {
    if (alt === undefined) continue;
    if (ref === null || alt < ref) ref = alt;
    else if (alt - ref >= threshold) { up += alt - ref; ref = alt; }
  }
  return ref === null ? null : Math.round(up);
}

function analyse(run, { fastKm = 0, hrEasy = [120, 140] } = {}) {
  const st = steps(run);
  const end = run.records.at(-1).dist;
  const all = section(st, 0, end + 1);
  const dist = run.totals.dist ?? end;
  const time = run.totals.time ?? all.sec;
  const hist = {};
  for (const s of st) if (s.hr && s.dt) hist[Math.round(s.hr)] = (hist[Math.round(s.hr)] ?? 0) + s.dt;
  for (const k in hist) hist[k] = Math.round(hist[k] * 10) / 10;

  const splits = [];
  for (let from = 0; from < end; from += 1000) {
    const to = Math.min(end, from + 1000);
    if (to - from < 50) break;
    const x = section(st, from, to === end ? end + 1 : to);
    const a = altAt(run.records, from);
    const b = altAt(run.records, to);
    splits.push({ m: Math.round(x.m), sec: Math.round(x.sec), pace: x.pace, hr: x.hr, climb: a === null ? null : Math.round(b - a) });
  }

  const fastFrom = fastKm > 0 && end > fastKm * 1000 + 500 ? end - fastKm * 1000 : end + 1;
  const pick = (x) => ({ pace: x.pace, hr: x.hr });
  const easy = pick(section(st, 0, fastFrom));
  const fast = fastFrom < end ? pick(section(st, fastFrom, end + 1)) : null;

  // Flache 200-m-Stücke im lockeren Pulsbereich, ohne den ersten Kilometer
  const flat = { m: 0, sec: 0 };
  for (let from = 1000; from + 200 <= Math.min(end, fastFrom); from += 200) {
    const a = altAt(run.records, from);
    const b = altAt(run.records, from + 200);
    if (a === null || Math.abs(b - a) > 5) continue;
    const x = section(st, from, from + 200);
    if (x.hr >= hrEasy[0] && x.hr <= hrEasy[1] && x.pace > 180 && x.pace < 600) { flat.m += x.m; flat.sec += x.sec; }
  }

  const n = Math.min(120, Math.max(10, Math.floor(end / 50)));
  const series = [];
  for (let i = 0; i < n; i++) {
    const x = section(st, end * i / n, end * (i + 1) / n);
    const alt = altAt(run.records, end * (i + 0.5) / n);
    series.push([Math.round(end * (i + 0.5) / n), x.hr && Math.round(x.hr), x.pace && Math.round(x.pace), alt === null ? null : Math.round(alt)]);
  }
  const hrs = run.records.map((r) => r.hr).filter(Boolean);
  return {
    elapsed: Math.round(run.records.at(-1).t-run.records[0].t), quality: {altCoverage:run.records.filter(r=>Number.isFinite(r.alt)).length/run.records.length},
    start: run.start, sport: run.sport, dist: Math.round(dist), time: Math.round(time), pace: time / dist * 1000,
    hrAvg: run.totals.hrAvg ?? (all.hr && Math.round(all.hr)),
    hrMax: run.totals.hrMax ?? (hrs.length ? hrs.reduce((a, b) => Math.max(a, b)) : null),
    ascent: run.totals.ascent ?? ascent(run.records), hist, splits, easy, fast, flat, series,
  };
}

// bounds = Untergrenzen von Zone 2 bis 5
function zoneTimes(hist, bounds) {
  const z = [0, 0, 0, 0, 0];
  for (const k in hist) z[bounds.filter((b) => Number(k) >= b).length] += hist[k];
  return z;
}

return {steps,ascent,analyse,zoneTimes};
})();
modules['rules']=(function(){
// Feste, nachvollziehbare Regeln. evaluate() schlägt nur vor, applyProposal() ändert nach Zustimmung.
const {LADDER, ROUTES, addDays, dayDiff}=modules['plan'];

const clone = (x) => structuredClone(x);
const paceText = (s) => { const r = Math.round(s); return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`; };
const byDate = (a, b) => a.date.localeCompare(b.date) || a.start - b.start;
const isRun = (r) => r.counts !== false;

function tooHard(run, settings) {
  return run.feel === 'hart' || (run.a.easy.hr !== null && run.a.easy.hr > settings.easyHr[1]);
}

function learnedPace(runs) {
  const good = runs.filter((r) => isRun(r) && r.a.flat.m >= 600).sort(byDate).slice(-6);
  if (good.length < 3) return { count: good.length, pace: null };
  const m = good.reduce((n, r) => n + r.a.flat.m, 0);
  const sec = good.reduce((n, r) => n + r.a.flat.sec, 0);
  return { count: good.length, pace: sec / m * 1000 };
}

const nextSunday = (plan, today, after = '') => plan.find((s) => s.day === 'so' && s.status === 'open' && s.date >= today && s.date > after);
const change = (s, to) => ({ id: s.id, from: { route: s.route, soll: s.soll, fast: s.fast }, to });
const solo = (route) => Math.round(ROUTES[route].km);

function evaluate(state, today) {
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

function applyProposal(state, p, accepted, today) {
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

return {paceText,tooHard,learnedPace,evaluate,applyProposal};
})();
modules['coach']=(function(){
// Lokaler, erklärbarer Trainingscoach. Keine Diagnose, keine KI-API.
const {ROUTES, LADDER, addDays, dayDiff}=modules['plan'];
const {evaluate, applyProposal, paceText}=modules['rules'];
const valid = Number.isFinite;
const sum = (xs, fn) => xs.reduce((a,x)=>a+fn(x),0);
const sorted = rs => [...rs].sort((a,b)=>a.start-b.start);
const trainingRuns = (runs, today='9999-12-31') => sorted(runs.filter(r=>r.counts!==false && r.date<=today && valid(r.a?.dist) && r.a.dist>0 && valid(r.a.time) && r.a.time>0));
function quality(r) {
  const a=r.a;
  const measured=sum(Object.entries(a.hist??{}).filter(([hr,t])=>Number(hr)>=30&&Number(hr)<=240&&valid(t)&&t>=0),([,t])=>t);
  const hrCoverage=a.time>0?Math.min(1,measured/a.time):0;
  return {hrCoverage, elevation:a.ascent!=null && (a.quality?.altCoverage??0)>=.7, enough:hrCoverage>=.8 && valid(a.easy?.hr) && a.easy.hr>=30 && a.easy.hr<=240 && a.dist>=1000 && a.time>0 && a.pace>=180 && a.pace<=900};
}
const feelOk=r=>['leicht','gut'].includes(r.feel)&&r.pain==='keine'&&r.legs===false&&!r.alarm;
const sameRange=(r,s)=>Array.isArray(r.hrRange)&&r.hrRange.join('/')===s.easyHr.join('/');
function personalPace(runs,s,today) {
  const eligible=trainingRuns(runs,today).filter(r=>dayDiff(r.date,today)<=56 && quality(r).enough && feelOk(r) && sameRange(r,s) && r.a.flat?.m>=600 && r.a.flat.sec>0 && r.a.easy.hr<=s.easyHr[1]).slice(-8);
  const p=eligible.map(r=>r.a.flat.sec/r.a.flat.m*1000).sort((a,b)=>a-b);
  const pace=p.length>=3 ? (p[Math.floor((p.length-1)/2)]+p[Math.ceil((p.length-1)/2)])/2:null;
  return {count:p.length,pace,confidence:p.length>=6?'mehrere Vergleichsläufe':p.length>=3?'vorläufig':'zu wenig Daten'};
}
function weekStats(runs,today,number=8) {
  const dow=(new Date(today+'T12:00:00Z').getUTCDay()+6)%7; const monday=addDays(today,-dow);
  const rs=trainingRuns(runs,today);
  return Array.from({length:number},(_,i)=>{
    const start=addDays(monday,-7*(number-i-1)), end=addDays(start,7);
    const week=rs.filter(r=>r.date>=start&&r.date<end);
    return {start,km:sum(week,r=>r.a.dist)/1000,minutes:sum(week,r=>r.a.time)/60,count:week.length,hm:sum(week,r=>r.a.ascent??0),hmCount:week.filter(r=>r.a.ascent!=null).length,complete:end<=today};
  });
}
function runMetrics(r) {
  const a=r.a, q=quality(r);
  const splits=(a.splits??[]).filter(s=>s.m>=995&&valid(s.pace)&&s.pace>0);
  const best=splits.length?Math.min(...splits.map(s=>s.pace)):null;
  // Vergleich erster/letzter Hälfte ohne Interpretation als Fitness- oder Gesundheitsdiagnose.
  const halves=[splits.slice(0,Math.floor(splits.length/2)),splits.slice(Math.ceil(splits.length/2))];
  const half=halves.map(xs=>({pace:xs.length?sum(xs,x=>x.pace)/xs.length:null,hr:xs.length&&xs.every(x=>valid(x.hr))?sum(xs,x=>x.hr)/xs.length:null}));
  return {best,half:splits.length>=4?half:null,hrCoverage:q.hrCoverage,altKnown:q.elevation,speed:a.time>0?a.dist/a.time*3.6:null,elapsed:valid(a.elapsed)?a.elapsed:null,pause:valid(a.elapsed)&&a.elapsed>=a.time?a.elapsed-a.time:null};
}
function routeHistory(runs,route,today) {
  if(!ROUTES[route])return [];
  return trainingRuns(runs,today).filter(r=>r.route===route && Math.abs(r.a.dist/1000-ROUTES[route].km)<=ROUTES[route].km*.08);
}
function sameRouteComparison(runs,r,s,today) {
  if(!r.route||!quality(r).enough||!feelOk(r)||!sameRange(r,s)||r.a.fast)return null;
  const previous=routeHistory(runs,r.route,today).filter(x=>x.start<r.start && !x.a.fast && quality(x).enough && feelOk(x) && sameRange(x,s) && Math.abs(x.a.easy.hr-r.a.easy.hr)<=5 && x.a.ascent!=null && r.a.ascent!=null && Math.abs(x.a.ascent-r.a.ascent)<=20).at(-1);
  if(!previous)return null;
  return {previous,paceDelta:r.a.pace-previous.a.pace,hrDelta:r.a.easy.hr-previous.a.easy.hr};
}
function coachOverview(state,today) {
  const rs=trainingRuns(state.runs,today), recent=rs.filter(r=>dayDiff(r.date,today)<28);
  const weeks=weekStats(rs,today);
  return {count:rs.length,totalKm:sum(rs,r=>r.a.dist)/1000,totalTime:sum(rs,r=>r.a.time),recentCount:recent.length,pace:personalPace(rs,state.settings,today),weeks,
    longest:rs.reduce((a,b)=>!a||b.a.dist>a.a.dist?b:a,null),
    qualityCount:recent.filter(r=>quality(r).enough).length,
    routes:Object.keys(ROUTES).map(route=>({route,runs:routeHistory(rs,route,today)})).filter(x=>x.runs.length)};
}
function alarmRun(state) {return sorted(state.runs).findLast(r=>r.alarm);}
function coachProposals(state,today) {
  const rs=trainingRuns(state.runs,today), alarm=alarmRun(state);
  // Warnsymptome werden nicht automatisch durch Zeitablauf als erledigt behandelt.
  if(alarm) return [];
  const clean={...state,runs:rs.map(r=>r.pain==='unbekannt'?{...r,pain:'keine'}:r)};
  const proposed=evaluate(clean,today).filter(p=>p.kind!=='pace').map(p=>p.kind==='pain'?{...p,title:'Trainingspause einplanen und Woche verschieben',reason:p.reason+' Die geplante Pause ist keine Freigabe zum Weiterlaufen bei anhaltenden Beschwerden.'}:p);
  const recent=rs.filter(r=>dayDiff(r.date,today)<=14);
  const lastLong=rs.filter(r=>state.plan.find(s=>s.id===r.sessionId)?.day==='so'&&dayDiff(r.date,today)<=21&&quality(r).enough&&feelOk(r)).at(-1);
  const risk=recent.some(r=>!feelOk(r)||!quality(r).enough);
  const filtered=proposed.filter(p=>{
    if(p.kind==='good'){
      // Kein zusätzlicher Sprung allein aufgrund eines Kalendereintrags. Nur tatsächlich absolvierte, aktuelle Trainingsdaten.
      if(risk||recent.length<4||!lastLong)return false;
      const next=p.changes?.[0]?.to;
      const target=next&&ROUTES[next.route];
      if(!target||target.km>lastLong.a.dist/1000*1.12||next.fast>0)return false;
      if(recent.some(r=>!sameRange(r,state.settings)))return false;
    }
    return (p.changes??[]).every(c=>{
      const s=state.plan.find(x=>x.id===c.id);
      return s && s.status==='open' && (s.maxHm==null || ROUTES[c.to.route].hm<=s.maxHm);
    });
  });
  // Bestehende geplante Steigerungen ebenfalls am tatsächlich gelaufenen Umfang prüfen.
  const nextSun=state.plan.find(s=>s.day==='so'&&s.status==='open'&&s.date>=today);
  const lastCompletedLong=rs.filter(r=>state.plan.find(s=>s.id===r.sessionId)?.day==='so'&&dayDiff(r.date,today)<=21).at(-1);
  if(nextSun&&lastCompletedLong&&ROUTES[nextSun.route].km>lastCompletedLong.a.dist/1000*1.12 && !filtered.some(p=>['pain','hard','legs','missed'].includes(p.kind))){
    const available=LADDER.filter(route=>ROUTES[route].km<=lastCompletedLong.a.dist/1000*1.12 && ROUTES[route].hm<=nextSun.maxHm);
    const route=available.at(-1),id='hold-'+nextSun.id+'-'+lastCompletedLong.id;
    if(route&&route!==nextSun.route&&!state.decisions.some(d=>d.id===id))filtered.push({id,kind:'hold',title:'Sonntag: Belastung zunächst halten',reason:'Die geplante Strecke liegt deutlich über deinem letzten tatsächlich gelaufenen Sonntagslauf. Der Coach schlägt vorerst '+route+' ohne zügige Kilometer vor.',changes:[{id:nextSun.id,from:{route:nextSun.route,soll:nextSun.soll,fast:nextSun.fast},to:{route,soll:Math.round(ROUTES[route].km),fast:0}}]});
  }
  const l=personalPace(rs,state.settings,today), mid=(state.settings.easyPace[0]+state.settings.easyPace[1])/2;
  if(!risk&&l.pace!=null&&Math.abs(l.pace-mid)>=10){
    const c=Math.round(l.pace/5)*5, id='coach-pace-'+rs.at(-1)?.id+'-'+c;
    if(!state.decisions.some(d=>d.id===id))filtered.push({id,kind:'pace',title:'Lockere Pace neu einschätzen',reason:'Median aus '+l.count+' vergleichbaren, beschwerdefreien Läufen: '+paceText(l.pace)+' min/km. Puls und Gefühl haben Vorrang.',easyPace:[c-15,c+15]});
  }
  return filtered;
}
function autoProtect(state,today) {
  if(state.settings.coachMode!=='protect'||alarmRun(state))return state;
  // Opt-in: nur eine eindeutig entlastende Änderung pro Import, niemals eine Steigerung.
  const p=coachProposals(state,today).find(p=>['hard','legs','hold'].includes(p.kind) && p.changes?.length && p.changes.every(c=>ROUTES[c.to.route].km<=ROUTES[c.from.route].km && c.to.fast<=c.from.fast));
  if(!p)return state;
  const n=applyProposal(state,p,true,today); n.decisions.at(-1).automatic=true;return n;
}

// Nach Abschluss des Blocks kann ein behutsamer Anschlussblock vorgeschlagen werden.
// Keine Verlängerung ohne ausdrückliche Bestätigung und belegte letzte Sonntagsläufe.
function continuation(state,today){
 if(alarmRun(state)||state.plan.some(s=>s.status==='open'&&s.date>=today))return null;
 const rs=trainingRuns(state.runs,today), recent=rs.filter(r=>dayDiff(r.date,today)<=28);
 if(recent.length<4||recent.some(r=>!feelOk(r)||!quality(r).enough||!sameRange(r,state.settings)))return null;
 const long=recent.filter(r=>state.plan.find(s=>s.id===r.sessionId)?.day==='so').slice(-2);
 if(long.length<2)return null;
 const km=Math.min(...long.map(r=>r.a.dist/1000)), route=LADDER.filter(r=>ROUTES[r].km<=km&&ROUTES[r].hm<=Math.max(...long.map(r=>r.a.ascent??0))).at(-1);
 if(!route)return null;
 let start=addDays(today,(8-new Date(today+'T12:00Z').getUTCDay())%7||7);
 const lastDate=state.plan.map(s=>s.date).sort().at(-1);
 while(start<=lastDate)start=addDays(start,7);
 const base=Math.max(...state.plan.map(s=>s.week));
 const mid=['R03','R04','R05F'].filter(r=>ROUTES[r].km<=km).at(-1)??'R03';
 const light=LADDER.filter(r=>ROUTES[r].km<ROUTES[route].km&&ROUTES[r].km<=km).at(-1)??route;
 const sessions=[];
 for(let i=0;i<4;i++)for(const [day,off,r,maxHm] of [['mo',0,'R03',null],['mi',2,mid,50],['so',6,i===3?light:route,ROUTES[i===3?light:route].hm]]){
  sessions.push({id:'w'+(base+i+1)+'-'+day,week:base+i+1,repeat:0,day,date:addDays(start,i*7+off),route:r,soll:Math.round(ROUTES[r].km),fast:0,maxHm,relief:i===3,status:'open',runId:null});
 }
 return {sessions,route,start,reason:'Auf Basis der letzten zwei geeigneten Sonntagsläufe wird ein vierwöchiger Anschlussblock ohne zusätzliche Distanzsteigerung und ohne zügige Kilometer vorgeschlagen.'};
}

return {trainingRuns,quality,personalPace,weekStats,runMetrics,routeHistory,sameRouteComparison,coachOverview,alarmRun,coachProposals,autoProtect,continuation};
})();
modules['report']=(function(){
const {ROUTES}=modules['plan'];
const {paceText}=modules['rules'];
const km = (x) => x.toFixed(2).replace('.', ',');

function feedback(run, session, settings) {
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

return {feedback};
})();
modules['store']=(function(){
const {createPlan, DEFAULTS, ROUTES}=modules['plan'];
const KEY = 'laufplan-v1';
const fresh = () => ({ version: 1, plan: createPlan(), settings: structuredClone(DEFAULTS), runs: [], decisions: [], undo: null, backupAt: null });

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const isDate = (x) => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x);
const pair = (x, n = 2) => Array.isArray(x) && x.length === n && x.every(isNum);

function validate(s) {
  const ok = s?.version === 1 && Array.isArray(s.plan) && Array.isArray(s.runs) && Array.isArray(s.decisions)
    && s.plan.length > 0 && s.plan.every((p) => isDate(p.date) && ROUTES[p.route] && ['mo', 'mi', 'so'].includes(p.day) && /^w\d+(r\d+)?-(mo|mi|so)$/.test(p.id)
      && isNum(p.week) && isNum(p.repeat) && isNum(p.fast) && isNum(p.soll) && ['open', 'done', 'skipped'].includes(p.status))
    && s.runs.every((r) => /^r\d+$/.test(r.id) && isDate(r.date) && isNum(r.start) && isNum(r.a?.dist) && isNum(r.a.time) && isNum(r.a.pace)
      && r.a.hist && r.a.easy && r.a.flat && Array.isArray(r.a.splits) && Array.isArray(r.a.series))
    && pair(s.settings?.easyPace) && pair(s.settings.fastPace) && pair(s.settings.easyHr) && pair(s.settings.fastHr) && pair(s.settings.zones, 4);
  if (!ok) throw new Error('Das ist kein gültiges Laufplan-Backup.');
  return s;
}
function load() {
  const raw = localStorage.getItem(KEY);
  return raw ? validate(JSON.parse(raw)) : fresh();
}
const save = (s) => localStorage.setItem(KEY, JSON.stringify(s));
const rawData = () => localStorage.getItem(KEY);

return {fresh,validate,load,save,rawData};
})();
modules['version']=(function(){
const APP_VERSION = '2.1.0';

return {APP_VERSION};
})();
modules['app']=(function(){
const {parseFile}=modules['parse'];
const {analyse, zoneTimes}=modules['analyse'];
const {ROUTES, localIso, matchSession, guessRoute, dayDiff}=modules['plan'];
const {applyProposal, paceText}=modules['rules'];
const {coachOverview, coachProposals: evaluate, personalPace, runMetrics, sameRouteComparison, autoProtect, alarmRun, continuation}=modules['coach'];
const {APP_VERSION}=modules['version'];
const {feedback}=modules['report'];
const {load, save, fresh, validate, rawData}=modules['store'];

const $ = (s) => document.querySelector(s);
const view = $('#view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const de = (x, n = 2) => Number(x).toLocaleString('de-DE', { minimumFractionDigits: n, maximumFractionDigits: n });
const dur = (s) => { s = Math.round(s); const h = Math.floor(s / 3600); const p = (x) => String(x).padStart(2, '0'); return h ? `${h}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`; };
const day = (iso, long) => new Date(`${iso}T12:00`).toLocaleDateString('de-DE', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'numeric' });
const local = ['localhost', '127.0.0.1'].includes(location.hostname);
const today = () => (local && new URLSearchParams(location.search).get('today')) || localIso();
const range = (p) => `${paceText(p[0])}–${paceText(p[1])}`;
const weekName = (s) => `Woche ${s.week}${s.repeat ? ', Wiederholung' : ''}`;
const TYPE = { mo: 'freiwillig, kurz und locker', mi: 'locker und flach', so: 'langer Lauf, locker' };
const kind = (s) => (s.fast ? `langer Lauf, letzte ${s.fast} km zügig` : TYPE[s.day]);

let state;
let tab = 'heute';
let detail = null;
let draft = null;
let openPlan = null;
let swRegistration = null, updateReady = false, applyingUpdate = false;
const learnedPace = runs => personalPace(runs,state.settings,today());

function commit(next) {
  try { save(next); } catch { toast('Speichern fehlgeschlagen. Erstelle ein Backup und lösche alte Läufe.'); return false; }
  state = next;
  return true;
}
let timer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(timer); timer = setTimeout(() => t.classList.remove('on'), 4500); }

/* ---------- Ansichten ---------- */
const TABS = { heute: 'Heute', plan: 'Plan', laeufe: 'Läufe', coach: 'Analyse', regeln: 'Regeln' };
const ICON = {
  heute: '<path d="M3 12l9-8 9 8M5 10v10h5v-6h4v6h5V10"/>', plan: '<path d="M5 5h14v15H5zM5 10h14M9 3v4M15 3v4"/>',
  coach: '<path d="M4 20V12M10 20V8M16 20V4M3 20h18"/>', laeufe: '<path d="M3 13h4l3-8 4 14 3-6h4"/>', regeln: '<path d="M5 6h14M5 12h14M5 18h9"/>',
};
function render(top = true) {
  $('#tabs').innerHTML = Object.entries(TABS).map(([k, n]) => `<button data-act="tab" data-v="${k}" ${k === tab ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>${n}</button>`).join('');
  view.innerHTML = draft ? viewDraft() : detail ? viewRun() : { heute: viewToday, plan: viewPlan, laeufe: viewRuns, coach: viewCoach, regeln: viewRules }[tab]();
  if (top) scrollTo(0, 0);
}

function hills() {
  const so = state.plan.filter((s) => s.day === 'so');
  const w = 320; const base = 92; const slot = w / so.length; const bw = Math.min(24, slot - 8);
  const t = today();
  const next = so.find((s) => s.status === 'open' && s.date >= t);
  return `<figure><figcaption>Deine Sonntage in Kilometern</figcaption><svg viewBox="0 0 ${w} 112" role="img" aria-label="Sonntagsläufe: ${so.map((s) => `${day(s.date)} ${de(ROUTES[s.route].km, 0)} km`).join(', ')}">
  ${so.map((s, i) => {
    const h = ROUTES[s.route].km * 6; const x = i * slot + (slot - bw) / 2; const y = base - h;
    return `<path class="hill ${s.status === 'open' && s.date < t ? 'skipped' : s.status} ${s === next ? 'next' : ''}" d="M${x} ${base}V${y + 4}q0-4 4-4h${bw - 8}q4 0 4 4V${base}z"/><text x="${x + bw / 2}" y="${y - 5}">${Math.round(ROUTES[s.route].km)}</text><text class="ax" x="${x + bw / 2}" y="107">${s.date.slice(8) * 1}.${s.date.slice(5, 7) * 1}.</text>`;
  }).join('')}<path class="base" d="M0 ${base}H${w}"/></svg></figure>`;
}

function proposals() {
  const list = evaluate(state, today());
  const alarm = alarmRun(state);
  return (alarm ? `<section class="alarm" role="alert"><h2>Bitte ärztlich abklären</h2><p>Du hast am ${day(alarm.date)} Brustschmerzen, Schwindel oder ungewöhnliche Atemnot gemeldet. Lauf erst weiter, wenn das abgeklärt ist. Bei akuten Beschwerden ruf die 112.</p></section>` : '')
    + list.map((p) => `<section class="tip"><h2>${esc(p.title)}</h2><p>${esc(p.reason)}</p>
      ${p.changes?.length > 1 ? `<ul>${p.changes.map((c) => `<li>${day(state.plan.find((s) => s.id === c.id).date)}: ${c.to.route} statt ${c.from.route}</li>`).join('')}</ul>` : ''}
      <div class="row"><button class="main" data-act="yes" data-v="${esc(p.id)}">Übernehmen</button><button data-act="no" data-v="${esc(p.id)}">Plan so lassen</button></div></section>`).join('');
}

function viewToday() {
  const t = today();
  const s = state.plan.find((x) => x.status === 'open' && x.date >= t);
  const S = state.settings;
  const last = [...state.runs].sort((a, b) => b.start - a.start)[0];
  const follow = !s && continuation(state,t);
  const monday=localIso(new Date(new Date(t+'T12:00').getTime()-((new Date(t+'T12:00').getDay()+6)%7)*864e5));
  const recent=state.runs.filter(r=>r.counts!==false&&r.date>=monday&&r.date<=t);
  const km=recent.reduce((n,r)=>n+r.a.dist/1000,0), seconds=recent.reduce((n,r)=>n+r.a.time,0);
  const when = s && (s.date === t ? 'Heute' : dayDiff(t, s.date) === 1 ? 'Morgen' : day(s.date, true));
  return `<div class="brandline"><div class="brandname"><span class="brandmark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 18l6-10 4 6 3-4 5 8"/><path d="M14 4h7v7"/></svg></span><strong>Laufcoach</strong></div><small>v${APP_VERSION}</small></div><div class="dashboard">${alarmRun(state)?'<section class="alarm"><b>Warnsymptome gemeldet – ärztlich abklären, nicht einfach weitertrainieren.</b></section>':''}${updateReady ? '<section class="tip"><b>Neue Version verfügbar</b><button class="main" data-act="update">Update installieren</button></section>' : ''}${s ? `<header class="hero"><div class="hero-kicker"><span>Nächster Lauf · ${when}</span><span class="route-chip">${s.route}</span></div><p>${weekName(s)}${s.relief ? ' · Entlastung' : ''}</p>
    <h1>${de(ROUTES[s.route].km)}<span>km</span></h1><p>${kind(s)}</p>
    <dl><div><dt>Lockere Pace</dt><dd>${range(S.easyPace)}</dd></div><div><dt>Puls</dt><dd>${S.easyHr.join('–')}</dd></div><div><dt>Höhenmeter</dt><dd>ca. ${ROUTES[s.route].hm}</dd></div>
    ${s.fast ? `<div><dt>Letzte ${s.fast} km</dt><dd>${range(S.fastPace)}</dd></div><div><dt>Puls dabei</dt><dd>${S.fastHr.join('–')}</dd></div>` : ''}</dl>
    <button class="main" data-act="import">Lauf importieren</button></header>
    ${s.day === 'mo' ? '<p class="note">Nur laufen, wenn die Beine gut sind, du gut geschlafen hast und nichts schmerzt. Sonst einfach frei machen.</p>' : ''}
    ${s.route === 'R05F' ? `<p class="note">R05F nur bei trockenen Wegen. <button class="link" data-act="swap" data-id="${s.id}" data-v="R04">Nass: R04 nehmen</button></p>` : ''}
    ${s.day === 'mi' && ROUTES[s.route].hm > 50 ? `<p class="note">${s.route} hat ca. ${ROUTES[s.route].hm} Hm. <button class="link" data-act="swap" data-id="${s.id}" data-v="R05F">Flacher: R05F nehmen</button></p>` : ''}
    ${s.fast ? `<p class="note">Beine noch schwer vom Training? <button class="link" data-act="slow" data-id="${s.id}">Ohne zügige Kilometer laufen</button></p>` : ''}`
    : '<header class="hero"><h1>Plan geschafft</h1><p>Alle Termine liegen hinter dir.</p><button class="main" data-act="import">Lauf importieren</button></header>'}
    ${follow ? `<section class="tip"><h2>Anschlussblock ab ${day(follow.start)}</h2><p>${esc(follow.reason)} Sonntagsroute ${follow.route}.</p><button class="main" data-act="continue">4 Wochen übernehmen</button></section>` : !s ? '<p class="note">Für einen personalisierten Anschlussblock müssen ausreichend aktuelle, bewertete Läufe vorliegen.</p>' : ''}
    ${proposals()}
    ${state.undo ? '<p class="note">Letzte Planentscheidung: <button class="link" data-act="undo">Rückgängig machen</button></p>' : ''}
    <section class="summary-card"><div class="section-title"><h2>Diese Woche</h2><button class="link" data-act="tab" data-v="coach">Analyse</button></div><dl class="stats"><div><dt>Strecke</dt><dd>${de(km,1)} km</dd></div><div><dt>Läufe</dt><dd>${recent.length}</dd></div><div><dt>Zeit</dt><dd>${dur(seconds)}</dd></div></dl></section>
    ${hills()}
    <section class="import-card">${last ? `<h2>Letzter Lauf</h2>${runRow(last)}` : '<h2>Deinen ersten Lauf importieren</h2><ol><li>In WorkOutDoors auf dem iPhone den Lauf öffnen.</li><li>Als FIT exportieren und in „Dateien“ sichern.</li><li>Hier auf „Lauf importieren“ tippen und die Datei wählen.</li></ol>'}</section></div>`;
}

function viewPlan() {
  const t = today();
  const weeks = [...new Set(state.plan.map((s) => `${s.week}/${s.repeat}`))];
  return `<h1>Plan</h1>${weeks.map((w) => {
    const ss = state.plan.filter((s) => `${s.week}/${s.repeat}` === w);
    return `<section class="week"><h2>${weekName(ss[0])}${ss[0].relief ? ' <small>Entlastung</small>' : ''}</h2>${ss.map((s) => {
      const st = s.status === 'done' ? ['✓', 'gelaufen'] : s.status === 'skipped' || s.date < t ? ['–', 'ausgefallen'] : ['', s.day === 'mo' ? 'freiwillig' : 'geplant'];
      return `<button class="session ${s.status === 'done' ? 'done' : st[0] ? 'off' : ''}" data-act="${s.status === 'done' ? 'run' : 'edit'}" data-v="${s.status === 'done' ? s.runId : s.id}" ${s.status === 'done' ? '' : `aria-expanded="${openPlan === s.id}"`}>
      <i aria-hidden="true">${st[0]}</i><b>${s.route}</b><span>${day(s.date)}<br><small>${de(ROUTES[s.route].km)} km, ${s.fast ? `letzte ${s.fast} km zügig` : 'locker'}</small></span><small>${st[1]}</small></button>
      ${openPlan === s.id && s.status !== 'done' ? `<div class="edit"><label>Runde <select data-change="route" data-id="${s.id}">${Object.entries(ROUTES).map(([r, x]) => `<option value="${r}" ${r === s.route ? 'selected' : ''}>${r}, ${de(x.km)} km, ca. ${x.hm} Hm</option>`).join('')}</select></label>
      <button data-act="skip" data-v="${s.id}">${s.status === 'skipped' ? 'Wieder einplanen' : 'Fällt aus'}</button></div>` : ''}`;
    }).join('')}</section>`;
  }).join('')}
  ${state.decisions.length ? `<h2>Anpassungen</h2><ul class="log">${[...state.decisions].reverse().map((d) => `<li><b>${esc(d.title)}</b><br>${esc(d.date && day(d.date))}, ${d.accepted ? 'übernommen' : 'abgelehnt'}</li>`).join('')}</ul>` : ''}`;
}

const runRow = (r) => `<button class="run" data-act="run" data-v="${r.id}"><b>${esc(r.route ?? 'Lauf')}</b><span>${day(r.date)}<br><small>${de(r.a.dist / 1000)} km in ${dur(r.a.time)}</small></span><span class="num">${paceText(r.a.pace)}<br><small>${r.a.hrAvg ? `Puls ${Math.round(r.a.hrAvg)}` : 'ohne Puls'}</small></span></button>`;

function viewRuns() {
  const runs = [...state.runs].sort((a, b) => b.start - a.start);
  if (!runs.length) return '<h1>Läufe</h1><p>Noch kein Lauf gespeichert. Importiere deinen ersten Lauf als FIT-Datei.</p><button class="main" data-act="import">Lauf importieren</button>';
  const real = runs.filter((r) => r.counts!==false);
  const l = learnedPace(state.runs);
  return `<h1>Läufe</h1><dl class="stats"><div><dt>Läufe</dt><dd>${real.length}</dd></div><div><dt>Kilometer</dt><dd>${de(real.reduce((n, r) => n + r.a.dist, 0) / 1000, 1)}</dd></div><div><dt>Zeit</dt><dd>${dur(real.reduce((n, r) => n + r.a.time, 0))}</dd></div></dl>
  <h2>Deine lockere Pace</h2><p>${l.pace ? `Im Flachen läufst du bei ${state.settings.easyHr.join('–')} Puls im Schnitt <b>${paceText(l.pace)} min/km</b>.` : `Noch ${3 - l.count} ${3 - l.count === 1 ? 'Lauf' : 'Läufe'} mit genug flachen Abschnitten im lockeren Puls, dann rechnet die App deine eigene Pace aus.`}</p>
  <h2>Alle Läufe</h2>${runs.map(runRow).join('')}<button class="main" data-act="import">Lauf importieren</button>`;
}


function viewCoach() {
  const x=coachOverview(state,today()), l=x.pace;
  const max=Math.max(1,...x.weeks.map(w=>w.km));
  return `<header class="coach-header"><p class="eyebrow">Persönliches Trainingsgedächtnis</p><h1>Deine Entwicklung</h1><p>Die Auswertung lernt lokal aus deinen tatsächlich importierten Läufen.</p></header>
  <div class="metricgrid">
   <div><small>Läufe gesamt</small><strong>${x.count}</strong></div>
   <div><small>Gesamtstrecke</small><strong>${de(x.totalKm,1)} <em>km</em></strong></div>
   <div><small>Trainingszeit</small><strong>${dur(x.totalTime)}</strong></div>
   <div><small>Längster Lauf</small><strong>${x.longest?de(x.longest.a.dist/1000):'–'} <em>km</em></strong></div>
  </div>
  <section class="pane"><h2>Deine lockere Pace im Flachen</h2>
  <p class="hero-value">${l.pace?paceText(l.pace)+' <small>min/km</small>':'Noch offen'}</p><p>${l.count} geeignete Läufe · ${l.confidence}</p>
  <p class="note">Verglichen werden beschwerdefreie Läufe mit ausreichend Pulsmessung und denselben Pulsgrenzen. Es werden mindestens drei geeignete Läufe benötigt.</p></section>
  <section class="pane"><h2>Wochenumfang</h2><div class="weekbars">${x.weeks.map(w=>`<div class="weekbar"><span>${w.start.slice(8)}.${w.start.slice(5,7)}.</span><div class="trackbar"><i style="width:${w.km/max*100}%"></i></div><b>${de(w.km,1)} km</b></div>`).join('')}</div>
  <p class="note">Aktuelle Woche kann unvollständig sein. Nur tatsächlich importierte Läufe.</p></section>
  <section class="pane"><h2>Wiederholte Strecken</h2>
  ${x.routes.length?x.routes.map(({route,runs})=>{const r=runs.at(-1),comp=sameRouteComparison(state.runs,r,state.settings,today());return `<div class="routecompare"><div><b>${route}</b><small>${runs.length}× gelaufen · zuletzt ${day(r.date)}</small></div><div class="num"><b>${paceText(r.a.pace)}</b><small>${comp?((comp.paceDelta<0?'−':'+')+Math.abs(Math.round(comp.paceDelta))+' s/km bei ähnlichem Puls'):'kein belastbarer Vergleich'}</small></div></div>`}).join(''):'<p>Nach dem Import erscheinen hier deine Streckenvergleiche.</p>'}
  <p class="note">Die Runde wird beim Import bestätigt. Wetter, Untergrund und Tagesform können den Vergleich beeinflussen.</p></section>
  <section class="pane"><h2>Datenqualität und Anpassung</h2><p>${x.qualityCount} von ${x.recentCount} Läufen der letzten 28 Tage haben ausreichend auswertbare Pulsmessungen.</p><p>${alarmRun(state)?'Warnsymptome gemeldet: keine automatische Steigerung.':'Trainingsempfehlungen erscheinen nach dem Speichern unter Heute.'}</p><p class="note">Keine medizinische Diagnostik. Fehlende Messwerte werden nicht erfunden.</p></section>`;
}
function curve(a,key,label,format) {
 const pts=(a.series??[]).filter(p=>Number.isFinite(p[key])&&(key!==2||p[key]>0));
 if(pts.length<2)return '';
 const values=pts.map(p=>p[key]),lo=Math.min(...values),hi=Math.max(...values),pad=Math.max(1,(hi-lo)*.1),min=lo-pad,max=hi+pad,end=Math.max(1,a.dist,pts.at(-1)[0]);
 const xx=d=>30+d/end*284, yy=v=>95-(v-min)/(max-min)*80;
 return `<section class="pane"><h2>${label}</h2><svg viewBox="0 0 320 115" role="img" aria-label="${label} über die Distanz"><path class="grid" d="M30 15H314M30 95H314"/><text class="ax end" x="27" y="20">${format(hi)}</text><text class="ax end" x="27" y="95">${format(lo)}</text><path class="line" d="${pts.map((p,i)=>(i?'L':'M')+xx(p[0]).toFixed(1)+' '+yy(p[key]).toFixed(1)).join('')}"/><text class="ax" x="42" y="110">Start</text><text class="ax" x="291" y="110">${de(end/1000,1)} km</text></svg></section>`;
}
function extended(r) {
 const m=runMetrics(r),c=sameRouteComparison(state.runs,r,state.settings,today());
 return `<section class="pane"><h2>Erweiterte Auswertung</h2><div class="metricgrid">
 <div><small>Schnellster voller km</small><strong>${m.best?paceText(m.best):'–'}</strong></div><div><small>Ø Geschwindigkeit</small><strong>${m.speed?de(m.speed,1):'–'} <em>km/h</em></strong></div>
 <div><small>Pulsdaten-Abdeckung</small><strong>${Math.round(m.hrCoverage*100)} %</strong></div><div><small>Zeit ohne Laufzeit</small><strong>${m.pause===null?'–':dur(m.pause)}</strong></div></div>
 ${m.half?`<p>Erste Hälfte: ${paceText(m.half[0].pace)} min/km${m.half[0].hr?' · '+Math.round(m.half[0].hr)+' bpm':''}. Zweite Hälfte: ${paceText(m.half[1].pace)} min/km${m.half[1].hr?' · '+Math.round(m.half[1].hr)+' bpm':''} (volle Kilometer).</p>`:''}
 ${c?`<p>Gleiche Route bei ähnlichem Puls: ${Math.abs(Math.round(c.paceDelta))} s/km ${c.paceDelta<0?'schneller':c.paceDelta>0?'langsamer':'gleich'} als am ${day(c.previous.date)}.</p>`:'<p class="note">Noch kein vergleichbarer früherer Lauf auf dieser Runde.</p>'}
 </section>${curve(r.a,2,'Pace-Verlauf',paceText)}${curve(r.a,3,'Höhenprofil',v=>Math.round(v)+' m')}`;
}

function pulseChart(r) {
  const pts = r.a.series.filter((p) => p[1]);
  if (pts.length < 2) return '';
  const [lo, hi] = state.settings.easyHr;
  const min = Math.floor((Math.min(lo, ...pts.map((p) => p[1])) - 5) / 10) * 10;
  const max = Math.ceil((Math.max(hi, ...pts.map((p) => p[1])) + 5) / 10) * 10;
  const end = r.a.series.at(-1)[0];
  const x = (d) => 30 + d / end * 284; const y = (h) => 140 - (h - min) / (max - min) * 126;
  const ticks = [min, lo, hi, max].filter((v, i, a) => a.indexOf(v) === i && (v === lo || v === hi || Math.min(Math.abs(v - lo), Math.abs(v - hi)) >= (max - min) * 0.12));
  const kms = Array.from({ length: Math.floor(end / 1000) + 1 }, (_, i) => i).filter((k) => end < 7000 || k % 2 === 0);
  return `<h2>Puls</h2><p class="read" id="read">Heller Bereich: locker, ${lo}–${hi}. Tippe auf die Kurve für Werte.</p>
  <svg id="pulse" class="chart" viewBox="0 0 320 160" role="img" aria-label="Pulsverlauf über die Strecke, Werte pro Kilometer stehen in der Tabelle"><rect class="band" x="30" y="${y(hi)}" width="284" height="${y(lo) - y(hi)}"/>
  ${ticks.map((v) => `<path class="grid" d="M30 ${y(v)}H314"/><text class="ax end" x="25" y="${y(v) + 4}">${v}</text>`).join('')}
  ${kms.map((k) => `<text class="ax" x="${x(k * 1000)}" y="156">${k}${k ? '' : ' km'}</text>`).join('')}
  <path class="line" d="${pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join('')}"/>
  <g id="cross" hidden><path class="cross" d="M0 14V140"/><circle r="4.5"/></g></svg>`;
}

function viewRun() {
  const r = state.runs.find((x) => x.id === detail);
  if (!r) { detail = null; return viewRuns(); }
  const a = r.a;
  const s = state.plan.find((x) => x.id === r.sessionId);
  const z = zoneTimes(a.hist, state.settings.zones);
  const sum = z.reduce((x, y) => x + y, 0);
  const b = state.settings.zones;
  const zn = [`unter ${b[0]}`, `${b[0]}–${b[1] - 1}`, `${b[1]}–${b[2] - 1}`, `${b[2]}–${b[3] - 1}`, `ab ${b[3]}`];
  const ps = a.splits.map((x) => x.pace).filter(Boolean);
  const slow = Math.max(...ps);
  return `<button class="link back" data-act="back">Zurück</button><h1>${esc(r.route ?? 'Lauf')}</h1><p>${day(r.date, true)}${s ? `, ${weekName(s)}` : ', nicht im Plan'}</p>
  <dl class="stats"><div><dt>Kilometer</dt><dd>${de(a.dist / 1000)}</dd></div><div><dt>Zeit</dt><dd>${dur(a.time)}</dd></div><div><dt>Pace</dt><dd>${paceText(a.pace)}</dd></div>
  <div><dt>Puls im Schnitt</dt><dd>${a.hrAvg ? Math.round(a.hrAvg) : '–'}</dd></div><div><dt>Höchster Puls</dt><dd>${a.hrMax ?? '–'}</dd></div><div><dt>Höhenmeter</dt><dd>${a.ascent ?? '–'}</dd></div></dl>
  <h2>Auswertung</h2><ul>${feedback(r, s, state.settings).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
  ${extended(r)}${pulseChart(r)}
  ${sum ? `<h2>Zeit in Pulszonen</h2><table class="zones"><tbody>${z.map((v, i) => `<tr><th scope="row">Zone ${i + 1}<br><small>${zn[i]}</small></th><td><span class="bar" style="width:${(v / sum * 100).toFixed(1)}%"></span></td><td class="num">${dur(v)}</td></tr>`).join('')}</tbody></table>` : ''}
  <h2>Kilometer</h2><table><thead><tr><th>km</th><th>Pace</th><th><span class="sr">Balken, länger heißt langsamer</span></th><th class="num">Puls</th><th class="num">Hm</th></tr></thead><tbody>${a.splits.map((x, i) => `<tr><td>${x.m >= 995 ? i + 1 : de(x.m / 1000)}</td><td>${x.pace ? paceText(x.pace) : '–'}</td><td class="wide"><span class="bar" style="width:${x.pace ? (x.pace / slow * 100).toFixed(1) : 0}%"></span></td><td class="num">${x.hr ? Math.round(x.hr) : '–'}</td><td class="num">${x.climb === null ? '–' : x.climb > 0 ? `+${x.climb}` : x.climb}</td></tr>`).join('')}</tbody></table><p class="note">Längerer Balken heißt langsamer.</p>
  <h2>Dein Gefühl</h2><p>${esc({ leicht: 'Leicht', gut: 'Gut', hart: 'Hart' }[r.feel] ?? 'Nicht bewertet')}, ${r.legs==null ? 'Beine nicht bewertet' : r.legs ? 'schwere Beine' : 'Beine in Ordnung'}, ${r.pain === 'unbekannt' ? 'Schmerzen nicht bewertet' : r.pain === 'keine' ? 'keine Schmerzen' : `Schmerzen: ${esc(r.pain)}`}.</p>
  <button class="danger" data-act="delete" data-v="${r.id}">Lauf löschen</button>`;
}

const choice = (name, legend, opts, val) => `<fieldset><legend>${legend}</legend><div class="seg">${opts.map(([v, n]) => `<label><input type="radio" name="${name}" value="${v}" ${v === val ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></fieldset>`;
function viewDraft() {
  const d = draft;
  const open = state.plan.filter((s) => s.status !== 'done');
  return `<button class="link back" data-act="cancel">Abbrechen</button><h1>Wie war der Lauf?</h1><p>${day(d.date, true)}, ${de(d.a.dist / 1000)} km in ${dur(d.a.time)}</p>
  <form id="form">
  <label>Termin im Plan<select name="session"><option value="">Nicht im Plan</option>${open.map((s) => `<option value="${s.id}" ${s.id === d.sessionId ? 'selected' : ''}>${day(s.date)}, ${s.route}</option>`).join('')}</select></label>
  <label>Gelaufene Runde<select name="route"><option value="">Andere Strecke</option>${Object.keys(ROUTES).map((r) => `<option ${r === d.route ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
  ${d.a.sport === 'other' ? '<p class="note">Die Datei ist nicht als Lauf markiert.</p>' : ''}
  <label class="check"><input type="checkbox" name="counts" ${d.a.sport === 'other' ? '' : 'checked'}> Als Lauf für den Plan werten</label>
  ${choice('feel', 'Gefühl', [['unbekannt','Nicht bewertet'], ['leicht', 'Leicht'], ['gut', 'Gut'], ['hart', 'Hart']], 'unbekannt')}
  ${choice('legs', 'Beine', [['?', 'Nicht bewertet'], ['', 'In Ordnung'], ['1', 'Schwer']], '?')}
  ${choice('pain', 'Schmerzen', [['unbekannt','Nicht bewertet'], ['keine', 'Keine'], ['Schienbein', 'Schienbein'], ['Achillessehne', 'Achillessehne'], ['Knie', 'Knie'], ['andere Stelle', 'Andere']], 'unbekannt')}
  <label class="check"><input type="checkbox" name="alarm"> Brustschmerzen, Schwindel oder ungewöhnliche Atemnot</label>
  <button class="main" type="submit">Lauf speichern</button></form>`;
}

function viewRules() {
  const S = state.settings;
  return `<h1>Regeln</h1>
  <h2>Aufwärmen</h2><p>5 Minuten zügig gehen, dann je 10 Beinschwünge, Ausfallschritte und Wadenheben pro Seite. Den ersten Kilometer extra langsam laufen.</p>
  <h2>Tempo und Puls</h2><table><thead><tr><th>Art</th><th>Pace im Flachen</th><th>Puls</th></tr></thead><tbody><tr><td>Locker</td><td>${range(S.easyPace)}</td><td>${S.easyHr.join('–')}</td></tr><tr><td>Zügig</td><td>${range(S.fastPace)}</td><td>${S.fastHr.join('–')}</td></tr></tbody></table><p>Puls und Gefühl gehen vor Pace. Ist der Puls zu hoch, lauf langsamer, auch wenn es 7:00 werden.</p>
  <h2>Montag</h2><p>Laufen, wenn die Beine gut sind, du gut geschlafen hast und nichts schmerzt. Immer locker, flach und kurz. Ausgelassene Montage nicht nachholen, in der Entlastungswoche am besten frei lassen.</p>
  <h2>Studio</h2><p>Dienstag und Samstag Oberkörper, Donnerstag Beine, Freitag frei. Müde oder wenig Zeit: zuerst den Montag streichen, dann den Mittwoch, nicht das Krafttraining. Bei Glätte den Mittwochslauf aufs Laufband verlegen.</p>
  <h2>Steigungen</h2><p>Bergauf kleine Schritte, Puls höchstens kurz bei 150, steile Stücke gehen. Bergab kurze, schnelle Schritte. Zügige Kilometer auf flachem Stück laufen.</p>
  <h2>Schmerzen</h2><p>Bei Beschwerden Training unterbrechen. Eine Planverschiebung ist keine medizinische Freigabe zur Wiederaufnahme. Anhaltende oder wiederkehrende Beschwerden abklären lassen.</p>
  <h2>Pulsbereiche</h2><p>Die Werte sind geschätzt. Trag hier die Zonen deiner Apple Watch ein, wenn sie abweichen.</p>
  <form id="zones"><div class="grid2"><label>Locker ab<input name="e0" type="number" inputmode="numeric" value="${S.easyHr[0]}"></label><label>Locker bis<input name="e1" type="number" inputmode="numeric" value="${S.easyHr[1]}"></label>
  ${S.zones.map((v, i) => `<label>Zone ${i + 2} ab<input name="z${i}" type="number" inputmode="numeric" value="${v}"></label>`).join('')}</div><button type="submit">Pulsbereiche speichern</button></form>
  <h2>Coach-Modus</h2><label>Planänderungen<select id="coachMode"><option value="manual" ${S.coachMode!=='protect'?'selected':''}>Vorschläge bestätigen</option><option value="protect" ${S.coachMode==='protect'?'selected':''}>Entlastung automatisch übernehmen</option></select></label><p class="note">Steigerungen und Tempoänderungen bleiben zustimmungspflichtig. Beschwerden und unzuverlässige Daten blockieren Steigerungen.</p>
  <h2>App und Updates</h2><p>Version ${APP_VERSION}. Neue Versionen werden beim nächsten Online-Start automatisch geladen. Ein laufender Import oder eine offene Bearbeitung wird nicht unterbrochen.</p><div class="row"><button data-act="check-update">Nach Update suchen</button>${updateReady?'<button data-act="update">Update installieren</button>':''}</div>
  <h2>Backup</h2><p>Deine Läufe liegen nur auf diesem Gerät. ${state.backupAt ? `Letztes Backup: ${day(state.backupAt)}.` : 'Du hast noch kein Backup erstellt.'}</p>
  <div class="row"><button data-act="backup">Backup erstellen</button><button data-act="restore">Backup laden</button></div>`;
}

/* ---------- Aktionen ---------- */
async function importFile(file) {
  try {
    if(file.size>30*1024*1024)throw new Error('Datei ist zu groß (maximal 30 MB).');
    const raw = parseFile(file.name, await file.arrayBuffer());
    const a = analyse(raw, { hrEasy: state.settings.easyHr });
    if (state.runs.some((r) => Math.abs(r.start - a.start) < 60)) { toast('Dieser Lauf ist schon gespeichert.'); return; }
    const date = localIso(new Date(a.start * 1000));
    if(date>today()) throw new Error('Das Training liegt in der Zukunft. Prüfe Datum und Uhrzeit.');
    if(!Number.isFinite(a.pace)||a.pace<=0)throw new Error('Keine gültige Trainingszeit gefunden.');
    const s = a.sport==='other'?null:matchSession(state.plan, date, a.dist / 1000);
    draft = { raw, a, date, sessionId: s?.id ?? null, route: guessRoute(a.dist / 1000, s?.route) };
    render();
  } catch (e) { toast(e instanceof Error && e.message ? e.message : 'Die Datei konnte nicht gelesen werden.'); }
}

function saveRun(f) {
  const next = structuredClone(state);
  const counts = f.has('counts');
  const s = counts ? next.plan.find((x) => x.id === f.get('session')) : null;
  const id = `r${Math.round(draft.a.start)}`;
  const route = f.get('route') || null;
  next.runs.push({ id, sessionId: s?.id ?? null, date: draft.date, start: draft.a.start, route, counts, feel: f.get('feel'), legs: f.get('legs')==='?'?null:f.get('legs') === '1', hrRange:[...next.settings.easyHr], pain: f.get('pain'), alarm: f.has('alarm'),
    a: analyse(draft.raw, { fastKm: s?.fast ?? 0, hrEasy: next.settings.easyHr }) });
  if (s) { s.status = 'done'; s.runId = id; }
  next.undo = null;
  if (!commit(autoProtect(next,today()))) return;
  draft = null; detail = id; tab = 'laeufe'; render();
  const n = evaluate(state, today()).length;
  toast(n ? `Lauf gespeichert. Unter „Heute“ ${n === 1 ? 'wartet ein Vorschlag' : `warten ${n} Vorschläge`}.` : 'Lauf gespeichert.');
}

async function backup() {
  const next = { ...state, backupAt: today() };
  const file = new File([JSON.stringify({ ...next, undo: null })], `laufplan-backup-${today()}.json`, { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
    else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file); a.download = file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
  } catch (e) { if (e.name !== 'AbortError') toast('Backup konnte nicht erstellt werden.'); return; }
  if (commit(next)) { render(false); toast('Backup erstellt.'); }
}

const edit = (id, fn) => { const next = structuredClone(state); fn(next.plan.find((s) => s.id === id), next); next.undo = null; if (commit(next)) render(false); };
const ACT = {
  tab: (b) => { if (draft && !confirm('Import abbrechen? Der Lauf ist noch nicht gespeichert.')) return; draft = null; detail = null; tab = b.dataset.v; render(); },
  import: () => $('#file').click(),
  cancel: () => { draft = null; render(); },
  back: () => { detail = null; render(); },
  run: (b) => { detail = b.dataset.v; render(); },
  edit: (b) => { openPlan = openPlan === b.dataset.v ? null : b.dataset.v; render(false); },
  skip: (b) => edit(b.dataset.v, (s) => { s.status = s.status === 'skipped' ? 'open' : 'skipped'; }),
  swap: (b) => edit(b.dataset.id, (s) => { s.route = b.dataset.v; }),
  slow: (b) => edit(b.dataset.id, (s) => { s.fast = 0; }),
  yes: (b) => decide(b.dataset.v, true),
  no: (b) => decide(b.dataset.v, false),
  undo: () => { if (commit({ ...state, ...state.undo, undo: null })) { render(false); toast('Entscheidung zurückgenommen.'); } },
  delete: (b) => {
    if (!confirm('Lauf löschen? Das lässt sich nur mit einem Backup rückgängig machen.')) return;
    const next = structuredClone(state);
    next.runs = next.runs.filter((r) => r.id !== b.dataset.v);
    const s = next.plan.find((x) => x.runId === b.dataset.v);
    if (s) { s.status = 'open'; s.runId = null; }
    next.undo = null;
    if (commit(next)) { detail = null; render(); toast('Lauf gelöscht.'); }
  },
  continue:()=>{const p=continuation(state,today());if(!p)return;if(!confirm('Vier Wochen ohne zusätzliche Steigerung übernehmen?'))return;const next=structuredClone(state);next.undo={plan:structuredClone(state.plan),settings:structuredClone(state.settings),decisions:structuredClone(state.decisions)};next.plan.push(...p.sessions);next.decisions.push({id:'continuation-'+p.start,kind:'continuation',title:'Vier Wochen Anschlussblock',reason:p.reason,accepted:true,date:today()});if(commit(next))render();},
  backup, 'check-update': checkUpdate, update: installUpdate, restore: () => $('#restore').click(),
  rescue: () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rawData() ?? ''])); a.download = 'laufplan-rohdaten.json'; a.click(); },
};
function decide(id, ok) {
  const p = evaluate(state, today()).find((x) => x.id === id);
  if (p && commit(applyProposal(state, p, ok, today()))) { render(false); toast(ok ? 'Plan angepasst.' : 'Plan bleibt unverändert.'); }
}

document.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) ACT[b.dataset.act](b); });
document.addEventListener('change', (e) => { const x = e.target; if(x.id==='coachMode'){const next=structuredClone(state);next.settings.coachMode=x.value;commit(next);render(false);return;} if (x.dataset.change === 'route') edit(x.dataset.id, (s) => { s.route = x.value; }); });
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  if (e.target.id === 'form') saveRun(f);
  else {
    const v = ['e0', 'e1', 'z0', 'z1', 'z2', 'z3'].map((k) => Number(f.get(k)));
    const up = (a) => a.every((x, i) => x >= 60 && x <= 230 && (!i || x > a[i - 1]));
    if (!up(v.slice(0, 2)) || !up(v.slice(2))) { toast('Die Werte müssen zwischen 60 und 230 liegen und ansteigen.'); return; }
    const next = structuredClone(state);
    next.settings.easyHr = v.slice(0, 2); next.settings.zones = v.slice(2); next.undo = null;
    if (commit(next)) { render(false); toast('Pulsbereiche gespeichert.'); }
  }
});
$('#file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importFile(f); });
$('#restore').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const s = validate(JSON.parse(await f.text()));
    if (confirm(`Backup mit ${s.runs.length} Läufen laden? Die Daten auf diesem Gerät werden ersetzt.`) && commit({ ...s, undo: null })) { render(); toast('Backup geladen.'); }
  } catch { toast('Das ist kein gültiges Laufplan-Backup.'); }
});
document.addEventListener('pointerdown', cross); document.addEventListener('pointermove', cross);
function cross(e) {
  const svg = e.target.closest?.('#pulse');
  if (!svg) return;
  const r = state.runs.find((x) => x.id === detail);
  const box = svg.getBoundingClientRect();
  const end = r.a.series.at(-1)[0];
  const d = ((e.clientX - box.left) / box.width * 320 - 30) / 284 * end;
  const pts = r.a.series.filter((p) => p[1]);
  const i = pts.reduce((m, p, j) => (Math.abs(p[0] - d) < Math.abs(pts[m][0] - d) ? j : m), 0);
  const [x, y] = svg.querySelector('.line').getAttribute('d').slice(1).split('L')[i].split(' ');
  const g = svg.querySelector('#cross');
  g.removeAttribute('hidden');
  g.querySelector('path').setAttribute('transform', `translate(${x} 0)`);
  g.querySelector('circle').setAttribute('transform', `translate(${x} ${y})`);
  $('#read').textContent = `Bei km ${de(pts[i][0] / 1000, 1)}: Puls ${pts[i][1]}${pts[i][2] ? `, Pace ${paceText(pts[i][2])}` : ''}`;
}

try { state = load(); render(); } catch {
  // Beschädigte Daten nie still überschreiben
  state = fresh();
  $('#tabs').hidden = true;
  view.innerHTML = '<h1>Daten nicht lesbar</h1><p>Die gespeicherten Daten sind beschädigt. Lade dein letztes Backup oder sichere zuerst die Rohdaten.</p><div class="row"><button class="main" data-act="restore">Backup laden</button><button data-act="rescue">Rohdaten sichern</button></div>';
}
navigator.storage?.persist?.();
async function checkUpdate(){
 if(!swRegistration){toast('Update-Prüfung derzeit nicht verfügbar. Öffne den veröffentlichten Link online.');return;}
 try{await swRegistration.update();if(swRegistration.waiting){updateReady=true;render(false);}else toast('Update-Prüfung gestartet.');}catch{toast('Update-Prüfung nicht möglich. Internetverbindung prüfen.');}
}
function installUpdate(){
 if(draft){toast('Bitte zuerst den Lauf speichern oder abbrechen.');return;}
 if(!swRegistration?.waiting){toast('Kein Update zur Installation bereit.');return;}
 applyingUpdate=true;swRegistration.waiting.postMessage('APPLY_UPDATE');
}
if ('serviceWorker' in navigator && (!local || location.search.includes('sw'))) {
 let hadController=Boolean(navigator.serviceWorker.controller);
 navigator.serviceWorker.addEventListener('controllerchange',()=>{
   if(!hadController){hadController=true;return;}
   if(applyingUpdate || (!draft && !detail && !openPlan && tab==='heute' && !document.hidden && document.activeElement?.tagName!=='INPUT'))location.reload();
 });
 navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).then(reg=>{
  swRegistration=reg;
  const ready=()=>{if(reg.waiting && navigator.serviceWorker.controller){updateReady=true;if(!draft)render(false);}};
  ready();
  reg.addEventListener('updatefound',()=>reg.installing?.addEventListener('statechange',ready));
  reg.update().catch(()=>{});
 }).catch(()=>{});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)swRegistration?.update().catch(()=>{});});
}
let shownDay = today();
document.addEventListener('visibilitychange', () => { if (!document.hidden && today() !== shownDay) { shownDay = today(); if (!draft) render(); } });

return {};
})();
})();
