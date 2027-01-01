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

export function parseFit(buffer) {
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

export function parseGpx(text) {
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

export function parseTcx(text) {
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

export function parseFile(name, buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length > 11 && String.fromCharCode(...bytes.slice(8, 12)) === '.FIT') return parseFit(buffer);
  const text = new TextDecoder().decode(buffer);
  if (/<TrainingCenterDatabase/i.test(text)) return parseTcx(text);
  if (/<gpx\b/i.test(text)) return parseGpx(text);
  throw new Error(`„${name}“ ist keine FIT-, TCX- oder GPX-Datei.`);
}
