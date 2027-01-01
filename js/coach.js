// Lokaler, erklärbarer Trainingscoach. Keine Diagnose, keine KI-API.
import { ROUTES, LADDER, addDays, dayDiff } from './plan.js';
import { evaluate, applyProposal, paceText } from './rules.js';
const valid = Number.isFinite;
const sum = (xs, fn) => xs.reduce((a,x)=>a+fn(x),0);
const sorted = rs => [...rs].sort((a,b)=>a.start-b.start);
export const trainingRuns = (runs, today='9999-12-31') => sorted(runs.filter(r=>r.counts!==false && r.date<=today && valid(r.a?.dist) && r.a.dist>0 && valid(r.a.time) && r.a.time>0));
export function quality(r) {
  const a=r.a;
  const measured=sum(Object.entries(a.hist??{}).filter(([hr,t])=>Number(hr)>=30&&Number(hr)<=240&&valid(t)&&t>=0),([,t])=>t);
  const hrCoverage=a.time>0?Math.min(1,measured/a.time):0;
  return {hrCoverage, elevation:a.ascent!=null && (a.quality?.altCoverage??0)>=.7, enough:hrCoverage>=.8 && valid(a.easy?.hr) && a.easy.hr>=30 && a.easy.hr<=240 && a.dist>=1000 && a.time>0 && a.pace>=180 && a.pace<=900};
}
const feelOk=r=>['leicht','gut'].includes(r.feel)&&r.pain==='keine'&&r.legs===false&&!r.alarm;
const sameRange=(r,s)=>Array.isArray(r.hrRange)&&r.hrRange.join('/')===s.easyHr.join('/');
export function personalPace(runs,s,today) {
  const eligible=trainingRuns(runs,today).filter(r=>dayDiff(r.date,today)<=56 && quality(r).enough && feelOk(r) && sameRange(r,s) && r.a.flat?.m>=600 && r.a.flat.sec>0 && r.a.easy.hr<=s.easyHr[1]).slice(-8);
  const p=eligible.map(r=>r.a.flat.sec/r.a.flat.m*1000).sort((a,b)=>a-b);
  const pace=p.length>=3 ? (p[Math.floor((p.length-1)/2)]+p[Math.ceil((p.length-1)/2)])/2:null;
  return {count:p.length,pace,confidence:p.length>=6?'mehrere Vergleichsläufe':p.length>=3?'vorläufig':'zu wenig Daten'};
}
export function weekStats(runs,today,number=8) {
  const dow=(new Date(today+'T12:00:00Z').getUTCDay()+6)%7; const monday=addDays(today,-dow);
  const rs=trainingRuns(runs,today);
  return Array.from({length:number},(_,i)=>{
    const start=addDays(monday,-7*(number-i-1)), end=addDays(start,7);
    const week=rs.filter(r=>r.date>=start&&r.date<end);
    return {start,km:sum(week,r=>r.a.dist)/1000,minutes:sum(week,r=>r.a.time)/60,count:week.length,hm:sum(week,r=>r.a.ascent??0),hmCount:week.filter(r=>r.a.ascent!=null).length,complete:end<=today};
  });
}
export function runMetrics(r) {
  const a=r.a, q=quality(r);
  const splits=(a.splits??[]).filter(s=>s.m>=995&&valid(s.pace)&&s.pace>0);
  const best=splits.length?Math.min(...splits.map(s=>s.pace)):null;
  // Vergleich erster/letzter Hälfte ohne Interpretation als Fitness- oder Gesundheitsdiagnose.
  const halves=[splits.slice(0,Math.floor(splits.length/2)),splits.slice(Math.ceil(splits.length/2))];
  const half=halves.map(xs=>({pace:xs.length?sum(xs,x=>x.pace)/xs.length:null,hr:xs.length&&xs.every(x=>valid(x.hr))?sum(xs,x=>x.hr)/xs.length:null}));
  return {best,half:splits.length>=4?half:null,hrCoverage:q.hrCoverage,altKnown:q.elevation,speed:a.time>0?a.dist/a.time*3.6:null,elapsed:valid(a.elapsed)?a.elapsed:null,pause:valid(a.elapsed)&&a.elapsed>=a.time?a.elapsed-a.time:null};
}
export function routeHistory(runs,route,today) {
  if(!ROUTES[route])return [];
  return trainingRuns(runs,today).filter(r=>r.route===route && Math.abs(r.a.dist/1000-ROUTES[route].km)<=ROUTES[route].km*.08);
}
export function sameRouteComparison(runs,r,s,today) {
  if(!r.route||!quality(r).enough||!feelOk(r)||!sameRange(r,s)||r.a.fast)return null;
  const previous=routeHistory(runs,r.route,today).filter(x=>x.start<r.start && !x.a.fast && quality(x).enough && feelOk(x) && sameRange(x,s) && Math.abs(x.a.easy.hr-r.a.easy.hr)<=5 && x.a.ascent!=null && r.a.ascent!=null && Math.abs(x.a.ascent-r.a.ascent)<=20).at(-1);
  if(!previous)return null;
  return {previous,paceDelta:r.a.pace-previous.a.pace,hrDelta:r.a.easy.hr-previous.a.easy.hr};
}
export function coachOverview(state,today) {
  const rs=trainingRuns(state.runs,today), recent=rs.filter(r=>dayDiff(r.date,today)<28);
  const weeks=weekStats(rs,today);
  return {count:rs.length,totalKm:sum(rs,r=>r.a.dist)/1000,totalTime:sum(rs,r=>r.a.time),recentCount:recent.length,pace:personalPace(rs,state.settings,today),weeks,
    longest:rs.reduce((a,b)=>!a||b.a.dist>a.a.dist?b:a,null),
    qualityCount:recent.filter(r=>quality(r).enough).length,
    routes:Object.keys(ROUTES).map(route=>({route,runs:routeHistory(rs,route,today)})).filter(x=>x.runs.length)};
}
export function alarmRun(state) {return sorted(state.runs).findLast(r=>r.alarm);}
export function coachProposals(state,today) {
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
export function autoProtect(state,today) {
  if(state.settings.coachMode!=='protect'||alarmRun(state))return state;
  // Opt-in: nur eine eindeutig entlastende Änderung pro Import, niemals eine Steigerung.
  const p=coachProposals(state,today).find(p=>['hard','legs','hold'].includes(p.kind) && p.changes?.length && p.changes.every(c=>ROUTES[c.to.route].km<=ROUTES[c.from.route].km && c.to.fast<=c.from.fast));
  if(!p)return state;
  const n=applyProposal(state,p,true,today); n.decisions.at(-1).automatic=true;return n;
}

// Nach Abschluss des Blocks kann ein behutsamer Anschlussblock vorgeschlagen werden.
// Keine Verlängerung ohne ausdrückliche Bestätigung und belegte letzte Sonntagsläufe.
export function continuation(state,today){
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
