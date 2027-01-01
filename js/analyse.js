// Macht aus Messpunkten eine kompakte Auswertung ohne GPS-Koordinaten.
export function steps(run) {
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

export function ascent(rs, threshold = 3) {
  let ref = null; let up = 0;
  for (const { alt } of rs) {
    if (alt === undefined) continue;
    if (ref === null || alt < ref) ref = alt;
    else if (alt - ref >= threshold) { up += alt - ref; ref = alt; }
  }
  return ref === null ? null : Math.round(up);
}

export function analyse(run, { fastKm = 0, hrEasy = [120, 140] } = {}) {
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
export function zoneTimes(hist, bounds) {
  const z = [0, 0, 0, 0, 0];
  for (const k in hist) z[bounds.filter((b) => Number(k) >= b).length] += hist[k];
  return z;
}
