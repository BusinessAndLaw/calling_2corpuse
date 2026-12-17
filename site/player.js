'use strict';
const $=s=>document.querySelector(s);
const cloud='https://s3.twcstorage.ru/bip-news-files/schedule/';
const bucket='https://bip-news-files.s3.twcstorage.ru/schedule/';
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
function enableSound(){
  if(ctx.state!=='running')ctx.resume().catch(e=>status(e.message,true));
}
$('#enable').onclick=enableSound;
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
  const r=await fetch(base+key+(key==='current.json'?'?t='+Date.now():''),{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(key==='current.json'?18000:30000)});
  if(!r.ok)throw Error('HTTP '+r.status);return r
}
async function apply(data,offline,base){
  const s=data.settings;
  if(!s.dailyProfiles||!s.profiles.some(p=>p.id===s.dailyProfiles.weekdays)||!s.profiles.some(p=>p.id===s.dailyProfiles.saturday))throw Error('Проверьте назначение профилей');
  const cache=await caches.open('mobile-bells-music');
  const next=new Map();
  await Promise.all(s.sounds.map(async a=>{
    const k=a.objectKey;
    if(!/^sounds\/[a-f0-9]{64}\.(mp3|wav|ogg|m4a|flac|audio)$/.test(k))throw Error('Формат файла');
    const old=tracks.get(a.id);
    if(old?.key===k){next.set(a.id,{...old,name:a.name});return}
    const url=new URL(k,location.href);
    const saved=await cache.match(url);
    if(!saved&&offline)throw Error('Кеш неполный');
    async function verified(response){
      const bytes=await response.arrayBuffer();
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      if(hash!==k.slice(7,71))throw Error('Контрольная сумма MP3');
      return bytes;
    }
    let bytes;
    if(saved){
      try{bytes=await verified(saved)}catch(e){await cache.delete(url);if(offline)throw e}
    }
    const cached=!!bytes;
    if(!cached){
      $('#sync').textContent='Загрузка мелодий…';
      try{bytes=await verified(await request(base,k))}
      catch{
        bytes=await Promise.any([bucket,cloud,mirror].filter(b=>b!==base)
          .map(async b=>verified(await request(b,k))));
      }
    }
    const buffer=await ctx.decodeAudioData(bytes.slice(0));
    if(!cached)await cache.put(url,new Response(bytes));
    next.set(a.id,{buffer,name:a.name,key:k})
  }));
  for(const p of s.profiles)for(const l of p.lessons)for(const k of ['start','end'])
    if(l[k]&&!next.has(sound(s,p,l,k)))throw Error('Не назначен звук · '+p.name);
  if(!offline)localStorage.setItem('mobile-bells',JSON.stringify(data));
  doc=data;tracks=next;draw();tick()
}
async function sync(){
  if(busy)return;
  busy=true;$('#refresh').disabled=true;
  try{
    async function snapshot(base){
      const data=await (await request(base,'current.json')).json();
      const published=Date.parse(data.publishedAt);
      if(!data.version||!Number.isFinite(published)||!data.settings?.profiles?.length)
        throw Error('Некорректная версия расписания');
      return {base,data,published};
    }
    let timer;
    const primary=snapshot(bucket);
    const delayed=new Promise(resolve=>{
      timer=setTimeout(resolve,3000);
      primary.catch(resolve);
    });
    let result;
    try{
      result=await Promise.any([primary,delayed.then(()=>snapshot(cloud))]);
    }catch{
      result=await snapshot(mirror).catch(()=>null);
    }finally{clearTimeout(timer)}
    if(!result)throw Error('Нет связи с S3 и GitHub. Повтор автоматически');
    const {base,data,published}=result;
    if(!doc||data.version!==doc.version){
      if(doc && published<=Date.parse(doc.publishedAt))throw Error('Получена устаревшая копия');
      await apply(data,false,base);
    }
    $('#sync').textContent=(base!==mirror?'S3':'Резерв GitHub · S3 недоступен')+
      ' · Изменено '+new Date(published).toLocaleString('ru-RU')+
      ' · Проверено '+new Date().toLocaleTimeString('ru-RU')+' · '+tracks.size+' аудиофайлов';
  }catch(e){
    $('#sync').textContent=(doc?'Работаем по сохранённой копии':'Расписание не загружено')+' · '+e.message;
    console.error(e)
  }finally{busy=false;$('#refresh').disabled=false}
}
async function boot(){
  audioState();
  document.addEventListener('click',e=>{
    if(e.target!==$('#enable'))enableSound();
  },{once:true});
  setInterval(tick,500);
  if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(console.error);
  try{const saved=localStorage.getItem('mobile-bells');if(saved){await apply(JSON.parse(saved),true);$('#sync').textContent='Сохранённая копия'}}catch(e){console.error(e)}
  $('#refresh').onclick=sync;sync();setInterval(sync,20000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()});
  window.addEventListener('pageshow',sync);
  window.addEventListener('focus',sync);
  window.addEventListener('online',sync)
}
if(navigator.locks)navigator.locks.request('mobile-bells',{ifAvailable:true},async lock=>{
  if(!lock)return status('Плеер уже открыт. Закройте лишнюю вкладку.',true);
  await boot();await new Promise(()=>{})
});else boot();
