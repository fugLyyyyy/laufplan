(function(){
 'use strict';
 var view=document.getElementById('view'), startup=document.getElementById('startup');
 if(!startup)return;
 function fail(message){
   if(!document.getElementById('startup'))return;
   document.getElementById('startup-message').textContent=message;
   document.getElementById('startup-actions').hidden=false;
 }
 var timer=setTimeout(function(){fail('Die App konnte noch nicht starten. Bitte online erneut öffnen. Deine gespeicherten Läufe werden nicht gelöscht.');},5000);
 window.addEventListener('error',function(e){
  if(document.getElementById('startup')){fail('Startfehler: '+(e.message||'Eine Programmdatei konnte nicht geladen werden.'));clearTimeout(timer);}
 },true);
 var retry=document.getElementById('startup-retry');
 retry.addEventListener('click',function(){location.href='start.html?retry='+Date.now();});
 document.getElementById('startup-backup').addEventListener('click',function(){
  try{
   var raw=localStorage.getItem('laufplan-v1');
   if(!raw){document.getElementById('startup-message').textContent='Auf diesem Gerät sind keine Laufdaten gespeichert.';return;}
   var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([raw],{type:'application/json'}));a.download='laufcoach-rohdaten.json';a.click();setTimeout(function(){URL.revokeObjectURL(a.href);},60000);
  }catch(e){fail('Die lokalen Daten sind im Browser nicht zugänglich.');}
 });
})();
