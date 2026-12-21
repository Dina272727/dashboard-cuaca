import {loadHours,selectHour,latestOnly,rainAhead} from './src/data.mjs'
import {HOUR,dayHours,local,clock,dateLabel,zoneLabel} from './src/time.mjs'
import {initMap,layers,mapPoints} from './src/map.mjs'
import {cities,campus,searchPlaces} from './src/places.mjs'
import {themeFor,art} from './src/ambient.mjs'

const $=s=>document.querySelector(s)
const currentHour=()=>Math.floor(Date.now()/HOUR)*HOUR
const fmt=(n,d=1)=>Number.isFinite(n)?n.toLocaleString('id-ID',{maximumFractionDigits:d}):'—'
const view={placeId:'bandung',atUtc:currentHour(),layer:'tempC',speed:1,playing:false}
let places=cities.slice(0,5), hours=[], timer, day=[], lastStrip, updateCharts, updatePlanner
const active=()=>places.find(p=>p.id===view.placeId)
const rowAt=t=>selectHour(hours,view.placeId,t)
const hourLabel=(t,zone)=>clock(t,zone)+' '+zoneLabel(t,zone)
const latest=latestOnly()
const map=initMap($('#map'),choose,addPoint)

// Gerak kecil yang memberi arti: angka yang berubah naik masuk, langit baru memudar masuk.
const calm=matchMedia('(prefers-reduced-motion: reduce)')
function tick(el,html) {
  if(el.innerHTML===html) return
  el.innerHTML=html
  if(!calm.matches) el.animate([{opacity:.2,transform:'translateY(.2em)'},{opacity:1,transform:'none'}],{duration:280,easing:'cubic-bezier(.2,.7,.2,1)'})
}
function button(label,action) {
  const b=document.createElement('button')
  b.textContent=label
  b.onclick=action
  return b
}
function status(message='',retry=false) {
  $('#notice').hidden=!message
  $('#notice span').textContent=message
  $('#retry').hidden=!retry
}
function stop(){
  clearInterval(timer)
  view.playing=false
  $('#play use').setAttribute('href','#i-play')
  $('#play').setAttribute('aria-label','Putar')
}
function choose(id) {
  if(!places.some(p=>p.id===id)) return
  if(loading && hours.length) {
    latest(Promise.resolve())
    loading=false
    $('#scope').value=places.some(p=>p.id==='medan')?'10':'5'
    status()
  }
  stop()
  view.placeId=id
  render()
  if(location.hash && location.hash!=='#jelajah') location.hash='jelajah'
}
function setTime(t,manual=true) {
  if(manual) stop()
  if(!rowAt(t)) return
  view.atUtc=t
  render()
}
function play() {
  if(view.playing){stop();render();return}
  if(!rowAt(view.atUtc+HOUR)) return
  view.playing=true
  $('#play use').setAttribute('href','#i-pause')
  $('#play').setAttribute('aria-label','Jeda')
  timer=setInterval(()=>{
    if(!rowAt(view.atUtc+HOUR)){stop();render()}
    else setTime(view.atUtc+HOUR,false)
  },1200/view.speed)
}
function timeline(zone) {
  day=dayHours(view.atUtc,zone)
  const index=day.indexOf(view.atUtc)
  $('#time').textContent=hourLabel(view.atUtc,zone)
  $('#slider').value=index
  $('#slider').setAttribute('aria-valuetext',$('#time').textContent)
  $('#slider').disabled=!hours.length
  $('#prev').disabled=!rowAt(view.atUtc-HOUR)
  $('#next').disabled=!rowAt(view.atUtc+HOUR)
  $('#play').disabled=!view.playing && $('#next').disabled
  $('#now').disabled=!rowAt(currentHour())
  for(const b of document.querySelectorAll('[data-day]')){
    const target=dayHours(Date.now(),zone,+b.dataset.day)
    b.setAttribute('aria-pressed',target[0]===day[0])
    b.disabled=!target.some(rowAt)
    b.onclick=()=>setTime(rowAt(target[index])?target[index]:target.find(rowAt))
  }
  const strip=$('#strip')
  const key=view.placeId+':'+day[0]
  if(key!==lastStrip){
    lastStrip=key
    strip.replaceChildren(...day.map(t=>{
      const h=rowAt(t),b=button('',()=>setTime(t))
      b.disabled=!h
      b.innerHTML=clock(t,zone)+art(h)+'<b>'+fmt(h?.tempC,0)+'°</b><small><svg class="ic" aria-hidden="true"><use href="#i-drop"/></svg>'+fmt(h?.rainPct)+'%</small>'
      b.title=hourLabel(t,zone)+' · '+themeFor(h).label+' · peluang hujan '+fmt(h?.rainPct)+'%'
      return b
    }))
  }
  Array.from(strip.children).forEach((b,i)=>b.setAttribute('aria-pressed',i===index))
  const selected=strip.children[index]
  if(selected) {
    const offset=selected.getBoundingClientRect().left-strip.getBoundingClientRect().left
    if(offset<0 || offset+selected.offsetWidth>strip.clientWidth)
      strip.scrollLeft+=offset-strip.clientWidth/2+selected.offsetWidth/2
  }
}

function render(refit=false) {
  const {zone}=active(),t=view.atUtc,h=rowAt(t)
  $('#city').value=view.placeId
  $('#date').textContent=dateLabel(t,zone)+' · '+hourLabel(t,zone)
  $('#kind').textContent=t<currentHour()?'Model masa lalu':'Prakiraan'
  const wx=themeFor(h)
  const card=$('#conditions')
  if(card.dataset.theme!==wx.theme){
    card.dataset.theme=wx.theme
    if(!calm.matches) card.animate({opacity:[0,1]},{duration:700,easing:'ease-out',pseudoElement:'::before'})
  }
  $('#weather').textContent=wx.label
  tick($('#temperature'),fmt(h?.tempC)+'<small>°C</small>')
  $('#feels').textContent='Terasa seperti '+fmt(h?.feelsC)+' °C'
  for(const id of ['rhPct','windKmh','rainPct','pm25']){
    tick($('#'+id),fmt(h?.[id])+' <small>'+layers[id][1]+'</small>')
  }
  timeline(zone)
  map(places,hours,view,refit)
  $('#list div').replaceChildren(...mapPoints(places,hours,view).map(p=>
    button(p.name+' · '+fmt(p.value)+' '+p.unit+' · '+hourLabel(t,p.zone),()=>choose(p.id))))
  const state={hours,places,view:{...view}}
  updateCharts?.(state)
  if(!view.playing) updatePlanner?.(state)
}
let pending,loading=false
async function refresh(next=places,id=view.placeId,refit=false) {
  stop()
  loading=true
  pending=()=>refresh(next,id,refit)
  status('Memuat prakiraan untuk '+next.find(p=>p.id===id).name+'…')
  const rows=await latest(loadHours(next).catch(()=>null))
  if(rows===undefined) return
  loading=false
  if(!rows){
    $('#scope').value=places.some(p=>p.id==='medan')?'10':'5'
    status('Data baru gagal dimuat. '+(hours.length?'Masih menampilkan '+active().name+' dari pemuatan terakhir.':'Periksa koneksi Anda.'),true)
    return
  }
  places=next.map(p=>({...p,zone:rows.find(r=>r.placeId===p.id)?.zone||p.zone}))
  hours=rows
  if(refit || !places.some(p=>p.id===view.placeId) || id!==next[0].id) view.placeId=id
  if(!rowAt(view.atUtc)) view.atUtc=currentHour()
  $('#city').replaceChildren(...places.map(p=>new Option(p.name,p.id)))
  lastStrip=null
  const incomplete=places.some(p=>{
    const h=selectHour(hours,p.id,view.atUtc)
    return h?.tempC==null || h?.pm25==null
  })
  status(incomplete?'Sebagian data belum tersedia. Nilai yang hilang ditandai —.':'',incomplete)
  pending=()=>refresh()
  render(refit)
}

function addPlace(p){
  $('#modal').close()
  if(places.some(q=>q.id===p.id)) return choose(p.id)
  refresh([...cities.slice(0,+$('#scope').value),p],p.id)
}
function addPoint(lat,lon) {
  if(lat < -11.5 || lat>6.5 || lon<94 || lon>141.5){
    status('Pilih titik di sekitar Indonesia.')
    return
  }
  lat=+lat.toFixed(4)
  lon=+lon.toFixed(4)
  addPlace({id:'pin'+lat+','+lon,name:'Titik pilihan',lat,lon,zone:'Asia/Jakarta'})
}
function modal(title,body) {
  stop()
  $('#dialog-title').textContent=title
  $('#content').innerHTML=body
  $('#modal').showModal()
}
$('#detail').onclick=()=>{
  const p=active(),h=rowAt(view.atUtc)
  const grid=(x,y)=>Number.isFinite(x)&&Number.isFinite(y)?x.toFixed(4)+', '+y.toFixed(4):'—'
  const fetched=t=>t?new Date(t).toLocaleString('id-ID',{timeZone:p.zone})+' '+zoneLabel(t,p.zone):'—'
  modal(p.name,`<p>Pilihan · ${grid(p.lat,p.lon)}</p>
    <p>Waktu berlaku · ${$('#date').textContent}</p>
    ${h?.sunsetUtc?`<p>Matahari terbenam · ${new Date(h.sunsetUtc).toLocaleTimeString('id-ID',{timeZone:p.zone,hour:'2-digit',minute:'2-digit'})} ${zoneLabel(h.sunsetUtc,p.zone)}</p>`:''}
    <p>Grid cuaca Open-Meteo · ${grid(h?.gridLat,h?.gridLon)}<br>Diambil ${fetched(h?.fetchedUtc)}</p>
    <p>Grid PM2.5 CAMS · ${grid(h?.airGridLat,h?.airGridLon)}<br>Diambil ${fetched(h?.airFetchedUtc)}</p>
    <p>Curah hujan satu jam sebelumnya · ${fmt(h?.rainMm)} mm<br>Arah asal angin · ${fmt(h?.windDeg)}°</p>
    <p>Nilai berasal dari model. Beberapa lokasi dapat berbagi grid yang sama meski peta diperbesar.</p>`)
}
$('#search').onclick=()=>{
  modal('Cari lokasi','<form><input required minlength="2" maxlength="70" aria-label="Kota atau wilayah" placeholder="Kota atau wilayah" autofocus><button>Cari</button></form><p>Pilih lokasi atau klik langsung pada peta.</p><div></div>')
  const results=$('#content div'),form=$('#content form'),search=latestOnly()
  function list(items){
    results.replaceChildren(...items.map(p=>button(p.name+(p.region?' · '+p.region:''),()=>addPlace(p))))
    if(!items.length) results.textContent='Tidak ditemukan. Coba nama kecamatan atau klik peta.'
  }
  list([campus,...cities])
  form.onsubmit=async e=>{
    e.preventDefault()
    const q=form.querySelector('input').value.trim()
    if(q.length<2) return
    const known=[campus,...cities].filter(p=>p.name.toLowerCase().includes(q.toLowerCase()))
    results.textContent='Mencari…'
    const matches=await search(searchPlaces(q).catch(()=>null))
    if(matches===undefined)return
    if(!matches&&!known.length){results.textContent='Pencarian gagal. Periksa koneksi atau gunakan peta.';return}
    list([...known,...(matches||[])])
  }
}
$('#locate').onclick=()=>{
  modal('Gunakan lokasi saya','<p>Koordinat akan dikirim ke Open-Meteo untuk mengambil prakiraan. Area yang dilihat juga dimuat dari OpenStreetMap. Riwayat lokasi tidak disimpan oleh aplikasi.</p>')
  $('#content').append(button('Gunakan lokasi',()=>{
    $('#modal').close()
    if(!navigator.geolocation) return status('Lokasi perangkat tidak tersedia. Pilih titik di peta.')
    navigator.geolocation.getCurrentPosition(
      p=>addPoint(p.coords.latitude,p.coords.longitude),
      ()=>status('Lokasi tidak tersedia. Gunakan pencarian atau pilih titik di peta.'),{timeout:10000})
  }))
}
$('#close').onclick=()=>$('#modal').close()
$('#modal').onclose=()=>render()
$('#retry').onclick=()=>pending?.()
$('#scope').onchange=e=>refresh(cities.slice(0,+e.target.value),'bandung',true)
$('#city').onchange=e=>choose(e.target.value)
$('#slider').oninput=e=>setTime(day[+e.target.value])
$('#now').onclick=()=>setTime(currentHour())
$('#prev').onclick=()=>setTime(view.atUtc-HOUR)
$('#next').onclick=()=>setTime(view.atUtc+HOUR)
$('#play').onclick=play
$('#speed').onchange=e=>{
  view.speed=+e.target.value
  if(view.playing){stop();play()}
}
$('#layer').replaceChildren(...Object.entries(layers).map(([k,[label]])=>new Option(label,k)))
$('#layer').onchange=e=>{view.layer=e.target.value;render()}
function nav(){
  for(const a of document.querySelectorAll('nav a')) a.classList.toggle('active',a.hash===(location.hash||'#jelajah'))
}
window.addEventListener('hashchange',nav)
nav()
$('#city').replaceChildren(...places.map(p=>new Option(p.name,p.id)))
render()
refresh()

// Keep the map usable if an optional component or its provider is unavailable.
async function mount(id,init) {
  try { await init() }
  catch(err){
    console.error(err)
    $(id).textContent='Bagian ini gagal dimuat. Muat ulang halaman untuk mencoba lagi.'
  }
}
mount('#bandingkan',async()=>{
  const {initCharts}=await import('./src/charts.mjs')
  $('#bandingkan').addEventListener('cx:selection',e=>{
    Object.assign(view,e.detail)
    map(places,hours,view)
  })
  updateCharts=initCharts($('#bandingkan'),$('#insights'),choose)
  if(hours.length) render()
})
mount('#aktivitas',async()=>{
  const {initPlanner}=await import('./src/planner.mjs')
  const plan=initPlanner($('#aktivitas'),$('#perjalanan'),ps=>loadHours(ps,{air:false}).then(rainAhead))
  let raw,ahead
  updatePlanner=s=>{
    if(s.hours!==raw){raw=s.hours;ahead=rainAhead(raw)}
    plan({...s,hours:ahead})
  }
  if(hours.length) render()
})
mount('#evaluasi',async()=>{
  const {initReality}=await import('./src/reality.mjs')
  await initReality($('#evaluasi'))
})
