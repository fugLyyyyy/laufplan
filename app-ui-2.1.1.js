import { parseFile } from './parse.js';
import { analyse, zoneTimes } from './analyse.js';
import { ROUTES, localIso, matchSession, guessRoute, dayDiff } from './plan.js';
import { applyProposal, paceText } from './rules.js';
import { coachOverview, coachProposals as evaluate, personalPace, runMetrics, sameRouteComparison, autoProtect, alarmRun, continuation } from './coach.js';
import { APP_VERSION } from './version.js';
import { feedback } from './report.js';
import { load, save, fresh, validate, rawData } from './store.js';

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
  return `<div class="brandline"><div class="brandname"><span class="brandmark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 18l6-10 4 6 3-4 5 8"/><path d="M14 4h7v7"/></svg></span><strong>Laufcoach</strong></div><small>v${APP_VERSION}</small></div>${alarmRun(state)?'<section class="alarm"><b>Warnsymptome gemeldet – ärztlich abklären, nicht einfach weitertrainieren.</b></section>':''}${updateReady ? '<section class="tip"><b>Neue Version verfügbar</b><button class="main" data-act="update">Update installieren</button></section>' : ''}<div class="dashboard">${s ? `<header class="hero"><div class="hero-kicker"><span>Nächster Lauf · ${when}</span><span class="route-chip">${s.route}</span></div><p>${weekName(s)}${s.relief ? ' · Entlastung' : ''}</p>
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
