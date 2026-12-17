'use strict';
const $=s=>document.querySelector(s);
const cloud='https://s3.twcstorage.ru/bip-news-files/schedule/';
const mirror='./data/';
const ctx=new AudioContext(), gain=ctx.createGain();
gain.gain.value=0.45;gain.connect(ctx.destination);
let doc, tracks=new Map(), profile, events=[], pending=[], day, preview, busy=false, anchor=0;
function status(msg,warn=false){$('#status').textContent=msg;$('#status').classList.toggle('warn',warn)}
function audioState(){
  const blocked=ctx.state!=='running';
  $('#enable').hidden=!blocked;
  status(blocked?'Браузер приостановил звук. Разрешите воспроизведение.':'Звук включён · Web Audio',blocked);
  if(!blocked && doc)plan();
}
ctx.onstatechange=audioState;
$('#enable').onclick=()=>ctx.resume().catch(e=>status(e.message,true));
function dateKey(d){return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
function select(s,d){
  return s.profiles.find(p=>p.date===dateKey(d))||
    (d.getDay()?s.profiles.find(p=>p.id===s.dailyProfiles[d.getDay()===6?'saturday':'weekdays']):null);
}
function sound(s,p,l,k){return l[k+'SoundId']||l.soundId||p.soundId||s.commonSoundId}
function source(t){
  const node=ctx.createBufferSource();node.buffer=t.buffer;node.connect(gain);return node
}
function plan(){
  for(const item of pending)if(item.when>ctx.currentTime)item.node.stop();
  pending=[];
  if(ctx.state!=='running')return;
  const now=Date.now(), clock=ctx.currentTime;
  anchor=now-clock*1000;
  for(const e of events){
    const when=clock+(e.at-now)/1000;
    if(when<=clock)continue;
    const node=source(e.track);node.start(when);
    pending.push({node,when});
  }
}
function draw(){
  const d=new Date(),s=doc.settings;
  day=dateKey(d);profile=select(s,d);events=[];
  $('#profile').textContent=profile?.name||'Сегодня без звонков';
  const body=$('tbody');body.replaceChildren();
  for(const [i,l] of (profile?.lessons||[]).entries()){
    const row=body.insertRow();row.insertCell().textContent=i+1;
    for(const k of ['start','end']){
      row.insertCell().textContent=l[k]||'—';
      const cell=row.insertCell(),track=tracks.get(sound(s,profile,l,k));
      if(!l[k]||!track){cell.textContent='—';continue}
      const at=new Date(d);at.setHours(...l[k].split(':').map(Number),0,0);
      row.dataset[k]=+at;
      events.push({at:+at,track,label:(k==='start'?'Начало':'Конец')+' '+(i+1)+' пары · '+l[k]});
      const b=document.createElement('button');cell.append(b);
      b.textContent='▷ '+track.name;
      b.onclick=async()=>{
        await ctx.resume();
        if(preview){preview.stop();if(preview.button===b)return}
        const n=source(track);preview=n;n.button=b;b.textContent='■ '+track.name;
        n.onended=()=>{if(preview===n)preview=null;b.textContent='▷ '+track.name};
        n.start()
      };
    }
  }
  events.sort((a,b)=>a.at-b.at);plan()
}
function tick(){
  const now=new Date();
  $('#clock').textContent=now.toLocaleTimeString('ru-RU');
  if(!doc)return;
  if(day!==dateKey(now))draw();
  if(ctx.state==='running'&&Math.abs(+now-ctx.currentTime*1000-anchor)>1500)plan();
  $('#next').textContent=events.find(e=>e.at>now)?.label||'Сегодня больше нет звонков';
  for(const r of $('tbody').rows)r.classList.toggle('current',now>=+r.dataset.start&&now<+r.dataset.end)
}
async function request(base,key){
  const r=await fetch(base+key,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(key==='current.json'?12000:60000)});
  if(!r.ok)throw Error('HTTP '+r.status);return r
}
async function apply(data,offline,base){
  const s=data.settings;
  if(!s.dailyProfiles||!s.profiles.some(p=>p.id===s.dailyProfiles.weekdays)||!s.profiles.some(p=>p.id===s.dailyProfiles.saturday))throw Error('Проверьте назначение профилей');
  const cache=await caches.open('mobile-bells-music');
  const next=new Map();
  for(const a of s.sounds){
    const k=a.objectKey;
    if(!/^sounds\/[a-f0-9]{64}\.(mp3|wav|ogg|m4a|flac|audio)$/.test(k))throw Error('Формат файла');
    const old=tracks.get(a.id);
    if(old?.key===k){next.set(a.id,{...old,name:a.name});continue}
    const url=new URL(k,location.href);
    const saved=await cache.match(url);
    if(!saved&&offline)throw Error('Кеш неполный');
    const bytes=await (saved||await request(base,k).catch(()=>request(base===cloud?mirror:cloud,k))).arrayBuffer();
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    if(hash!==k.slice(7,71)){await cache.delete(url);throw Error('Контрольная сумма MP3')}
    const buffer=await ctx.decodeAudioData(bytes.slice(0));
    if(!saved)await cache.put(url,new Response(bytes));
    next.set(a.id,{buffer,name:a.name,key:k})
  }
  for(const p of s.profiles)for(const l of p.lessons)for(const k of ['start','end'])
    if(l[k]&&!next.has(sound(s,p,l,k)))throw Error('Не назначен звук · '+p.name);
  if(!offline)localStorage.setItem('mobile-bells',JSON.stringify(data));
  doc=data;tracks=next;draw();tick()
}
async function sync(){
  if(busy)return;
  busy=true;$('#refresh').disabled=true;
  try{
    let base=cloud;
    let data;
    try{
      data=await (await request(cloud,'current.json')).json();
    }catch(error){
      console.warn('S3',error);
      base=mirror;
      data=await (await request(mirror,'current.json')).json();
    }
    const published=Date.parse(data.publishedAt);
    if(!data.version||!Number.isFinite(published))throw Error('Некорректная версия расписания');
    if(!doc||data.version!==doc.version){
      if(doc && published<=Date.parse(doc.publishedAt))throw Error('Получена устаревшая копия');
      await apply(data,false,base);
    }
    $('#sync').textContent=(base===cloud?'S3':'Резерв GitHub · S3 недоступен')+
      ' · Изменено '+new Date(published).toLocaleString('ru-RU')+
      ' · Проверено '+new Date().toLocaleTimeString('ru-RU')+' · '+tracks.size+' аудиофайлов';
  }catch(e){
    $('#sync').textContent=(doc?'Работаем по сохранённой копии':'Расписание не загружено')+' · '+e.message;
    console.error(e)
  }finally{busy=false;$('#refresh').disabled=false}
}
async function boot(){
  audioState();ctx.resume().catch(()=>{});
  setInterval(tick,500);
  if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(console.error);
  try{const saved=localStorage.getItem('mobile-bells');if(saved){await apply(JSON.parse(saved),true);$('#sync').textContent='Сохранённая копия'}}catch(e){console.error(e)}
  $('#refresh').onclick=sync;sync();setInterval(sync,30000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()});
  window.addEventListener('pageshow',sync);
  window.addEventListener('online',sync)
}
if(navigator.locks)navigator.locks.request('mobile-bells',{ifAvailable:true},async lock=>{
  if(!lock)return status('Плеер уже открыт. Закройте лишнюю вкладку.',true);
  await boot();await new Promise(()=>{})
});else boot();
