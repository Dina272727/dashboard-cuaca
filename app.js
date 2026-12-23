import {loadHours,selectHour,latestOnly,rainAhead} from './src/data.mjs'
import {HOUR,dayHours,local,clock,dateLabel,zoneLabel} from './src/time.mjs'
import {initMap,layers,mapPoints} from './src/map.mjs'
import {cities,campus,searchPlaces} from './src/places.mjs'
import {themeFor,art} from './src/ambient.mjs'
import {pointAt,readWeatherLink,weatherLink} from './src/weather-link.mjs'

const $=s=>document.querySelector(s)
const currentHour=()=>Math.floor(Date.now()/HOUR)*HOUR
const fmt=(n,d=1)=>Number.isFinite(n)?n.toLocaleString('id-ID',{maximumFractionDigits:d}):'—'
const known=[campus,...cities]
const linked=readWeatherLink(location.href,known,layers)
const view={placeId:linked.place?.id??'bandung',atUtc:currentHour(),layer:linked.layer,scope:linked.scope,speed:1,playing:false}
let places=cities.slice(0,view.scope), hours=[], timer, day=[], lastStrip, updateCharts, updatePlanner
if(linked.place && !places.some(p=>p.id===linked.place.id)) places.push(linked.place)
let linkedHour=linked.atUtc
const active=()=>places.find(p=>p.id===view.placeId)
const rowAt=t=>selectHour(hours,view.placeId,t)
const hourLabel=(t,zone)=>clock(t,zone)+' '+zoneLabel(t,zone)
const latest=latestOnly()
let map, page, pinOpen=false
const titles={jelajah:'Peta cuaca',bandingkan:'Bandingkan kota',aktivitas:'Aktivitas',perjalanan:'Perjalanan',evaluasi:'Evaluasi',sumber:'Tentang Langit'}
const explorer=$('#explorer')
const expanded=()=>explorer.classList.contains('expanded')
const needsWeather=()=>page!=='sumber' && page!=='evaluasi'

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
  $('#notice').hidden=!message || !needsWeather()
  $('#notice span').textContent=message
  $('#retry').hidden=!retry
}
function stop(){
  clearInterval(timer)
  view.playing=false
  $('#play use').setAttribute('href','#i-play')
  $('#play').setAttribute('aria-label','Putar')
}
function choose(id,fromMap=false) {
  if(!places.some(p=>p.id===id)) return
  if(loading && hours.length) {
    latest(Promise.resolve())
    loading=false
    $('#scope').value=String(view.scope)
    status()
  }
  stop()
  view.placeId=id
  pinOpen=fromMap
  render(false,{centerPlace:fromMap})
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

function render(refit=false,{centerPlace=false}={}) {
  const {zone}=active(),t=view.atUtc,h=rowAt(t)
  const state={hours,places,view:{...view}}
  if(page!=='jelajah'){
    if(!$('#context').hidden) renderContext(zone,t)
    if(hours.length && page==='bandingkan') updateCharts?.(state)
    if(hours.length && (page==='aktivitas'||page==='perjalanan')) updatePlanner?.(state)
    return
  }
  $('#city').value=view.placeId
  $('#date').textContent=dateLabel(t,zone)+' · '+hourLabel(t,zone)
  $('#kind').textContent=t<currentHour()?'Model masa lalu':'Prakiraan'
  const wx=themeFor(h)
  const card=$('#conditions')
  const wet=['rain','storm'].includes(wx.theme)
  card.style.setProperty('--rain-alpha',wet?Math.min(.58,.13+(h.rainMm??0)*.085):0)
  card.style.setProperty('--rain-duration',(1.6-Math.min(1.1,(h?.rainMm??0)*.18))+'s')
  card.style.setProperty('--light',h?.isDay===0?'.15':h?.isDay===1?'0':'.04')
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
  map??=initMap($('#map'),id=>choose(id,true),addPoint)
  map(places,hours,view,refit,centerPlace)
  renderProbe(h)
  $('#list div').replaceChildren(...mapPoints(places,hours,view).map(p=>
    button(p.name+' · '+fmt(p.value)+' '+p.unit+' · '+hourLabel(t,p.zone),()=>choose(p.id))))
}
function renderProbe(h){
  const detail=$('#map-detail'),opening=detail.hidden && pinOpen
  detail.hidden=!pinOpen
  if(!pinOpen) return
  const p=active(),t=view.atUtc
  $('#probe-place').textContent=p.name
  $('#probe-reading').textContent=hourLabel(t,p.zone)+' · '+themeFor(h).label+' · '+fmt(h?.tempC)+' °C · Hujan '+fmt(h?.rainPct)+'%'
  const items=hours.filter(r=>r.placeId===p.id && r.validUtc>t && r.validUtc<=t+3*HOUR)
  $('#probe-hours').replaceChildren(...items.map(r=>{
    const item=document.createElement('div'),label=document.createElement('dt'),data=document.createElement('dd')
    label.textContent=clock(r.validUtc,p.zone)
    data.textContent=fmt(r.tempC)+' °C'
    item.append(label,data)
    return item
  }))
  if(opening) {
    detail.focus({preventScroll:true})
    detail.scrollIntoView({block:'nearest'})
  }
}
let contextKey=''
function renderContext(zone,t){
  $('#context .tools').hidden=page==='perjalanan'
  if(page==='perjalanan'){
    $('#page-date').textContent='Jam acuan dasbor · '+dateLabel(t,zone)+' · '+hourLabel(t,zone)
    return
  }
  $('#page-date').textContent=active().name+' · '+dateLabel(t,zone)+' · '+hourLabel(t,zone)
  const key=view.placeId+':'+hours.length+':'+hours[0]?.validUtc+':'+places.map(p=>p.id).join()
  if(key!==contextKey){
    contextKey=key
    $('#page-city').replaceChildren(...places.map(p=>new Option(p.name,p.id)))
    const date=new Intl.DateTimeFormat('id-ID',{day:'numeric',month:'short',timeZone:zone})
    $('#page-hour').replaceChildren(...hours.filter(r=>r.placeId===view.placeId).map(r=>
      new Option(date.format(r.validUtc)+' · '+hourLabel(r.validUtc,zone),r.validUtc)))
  }
  $('#page-city').value=view.placeId
  $('#page-hour').value=String(t)
}
let pending,loading=false
async function refresh(next=places,id=view.placeId,refit=false,scope=view.scope) {
  stop()
  loading=true
  pending=()=>refresh(next,id,refit,scope)
  status('Memuat prakiraan untuk '+next.find(p=>p.id===id).name+'…')
  const rows=await latest(loadHours(next).catch(()=>null))
  if(rows===undefined) return
  loading=false
  if(!rows){
    $('#scope').value=String(view.scope)
    status('Data baru gagal dimuat. '+(hours.length?'Masih menampilkan '+active().name+' dari pemuatan terakhir.':'Periksa koneksi Anda.'),true)
    return
  }
  places=next.map(p=>({...p,zone:rows.find(r=>r.placeId===p.id)?.zone||p.zone}))
  hours=rows
  view.scope=scope
  $('#scope').value=String(scope)
  if(refit || !places.some(p=>p.id===view.placeId) || id!==next[0].id) view.placeId=id
  const expired=linkedHour!==null && !rowAt(linkedHour)
  if(linkedHour!==null && !expired) view.atUtc=linkedHour
  linkedHour=null
  if(!rowAt(view.atUtc)) view.atUtc=currentHour()
  $('#city').replaceChildren(...places.map(p=>new Option(p.name,p.id)))
  lastStrip=null
  const incomplete=places.some(p=>{
    const h=selectHour(hours,p.id,view.atUtc)
    return h?.tempC==null || h?.pm25==null
  })
  status([
    expired?'Jam dalam tautan berada di luar data yang tersedia. Menampilkan jam saat ini.':'',
    incomplete?'Sebagian data belum tersedia. Nilai yang hilang ditandai —.':''
  ].filter(Boolean).join(' '),incomplete)
  pending=()=>refresh()
  render(refit)
}

function addPlace(p){
  $('#modal').close()
  pinOpen=true
  if(places.some(q=>q.id===p.id)) return choose(p.id,true)
  refresh([...cities.slice(0,view.scope),p],p.id)
}
function addPoint(lat,lon) {
  const p=pointAt(lat,lon)
  if(!p){
    status('Pilih titik di sekitar Indonesia.')
    return
  }
  addPlace(p)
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
$('#share').onclick=()=>{
  const place=active()
  const saved=known.some(p=>p.id===place.id)
  modal('Bagikan tampilan cuaca',`<div class="field-settings">
    ${saved?'':'<label><input id="share-point" type="checkbox"> Sertakan koordinat titik pilihan</label><p>Tanpa koordinat, tautan membuka Bandung pada jam dan lapisan yang sama.</p>'}
    <label for="share-url">Tautan peta</label><input id="share-url" type="url" readonly>
    <button id="copy-share">Salin tautan</button><p id="share-status" role="status"></p>
  </div>`)
  const url=$('#share-url'), feedback=$('#share-status')
  function showLink(){
    url.value=weatherLink(location.href,place,view,known,$('#share-point')?.checked)
    feedback.textContent=''
  }
  $('#share-point')?.addEventListener('change',showLink)
  $('#copy-share').onclick=async()=>{
    try{
      await navigator.clipboard.writeText(url.value)
      feedback.textContent='Tautan disalin.'
    }catch{
      url.focus()
      url.select()
      feedback.textContent='Salin tautan dari kolom ini.'
    }
  }
  showLink()
}
$('#map-locations').onclick=()=>{
  modal('Lokasi pada peta','<div class="map-location-list"></div>')
  const list=$('#content .map-location-list')
  for(const p of mapPoints(places,hours,view)){
    list.append(button(p.name+' · '+fmt(p.value)+' '+p.unit+' · '+hourLabel(view.atUtc,p.zone),()=>{
      $('#modal').close()
      choose(p.id,true)
    }))
  }
}
$('#close').onclick=()=>$('#modal').close()
$('#modal').onclose=()=>render()
$('#page-city').onchange=e=>choose(e.target.value)
$('#page-hour').onchange=e=>setTime(Number(e.target.value))
$('#pin-info').onclick=()=>$('#detail').click()
$('#scale').addEventListener('click',stop)
$('#pin-close').onclick=()=>{
  pinOpen=false
  $('#map-detail').hidden=true
  $('#map-locations').focus()
}
function expand(on){
  explorer.classList.toggle('expanded',on)
  document.body.classList.toggle('map-open',on)
  for(const el of document.querySelectorAll('.top, [data-page=jelajah]>.heading, #list, .colophon')) el.inert=on
  const ctl=$('#expand')
  ctl.setAttribute('aria-pressed',String(on))
  ctl.title=on?'Tutup layar penuh':'Peta layar penuh'
  ctl.setAttribute('aria-label',ctl.title)
  ctl.querySelector('use').setAttribute('href',on?'#i-close':'#i-fit')
  ctl.focus({preventScroll:true})
}
$('#expand').onclick=()=>expand(!expanded())
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && expanded() && !$('#modal').open) expand(false)
})
$('#retry').onclick=()=>pending?.()
$('#scope').onchange=e=>{
  const scope=+e.target.value
  pinOpen=false
  refresh(cities.slice(0,scope),'bandung',true,scope)
}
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
const started=new Set()
function nav(){
  const key=location.hash.slice(1)
  page=Object.hasOwn(titles,key)?key:'jelajah'
  stop()
  if(expanded()) expand(false)
  if($('#modal').open) $('#modal').close()
  document.title='Langit · '+titles[page]
  document.body.dataset.pageName=page
  for(const a of document.querySelectorAll('nav a,.source-link')){
    const selected=a.hash==='#'+page
    a.classList.toggle('active',selected)
    if(selected) a.setAttribute('aria-current','page')
    else a.removeAttribute('aria-current')
  }
  for(const item of document.querySelectorAll('[data-page]')) item.hidden=item.dataset.page!==page
  $('#context').hidden=!['bandingkan','aktivitas','perjalanan'].includes(page)
  $('#notice').hidden=!needsWeather() || !$('#notice span').textContent
  if(needsWeather() && !started.has('forecast')){
    started.add('forecast')
    refresh()
  }
  $('#page-title').textContent=titles[page]
  if(!started.has(page)){
    started.add(page)
    if(page==='bandingkan') mount('#bandingkan',startCharts)
    if(page==='evaluasi') mount('#evaluasi',startReality)
    if((page==='aktivitas'||page==='perjalanan')&&!started.has('planner')){
      started.add('planner')
      mount('#aktivitas',startPlanner)
    }
  }
  render()
  window.dispatchEvent(new CustomEvent('langit:page',{detail:{page}}))
  window.scrollTo(0,0)
  if(key) $('main').focus({preventScroll:true})
}

// Keep the map usable if an optional component or its provider is unavailable.
async function mount(id,init) {
  try { await init() }
  catch(err){
    console.error(err)
    $(id).textContent='Bagian ini gagal dimuat. Muat ulang halaman untuk mencoba lagi.'
  }
}
async function startCharts(){
  const {initCharts}=await import('./src/charts.mjs')
  $('#bandingkan').addEventListener('cx:selection',e=>{
    Object.assign(view,e.detail)
    if(page==='jelajah') map?.(places,hours,view)
  })
  updateCharts=initCharts($('#bandingkan'),$('#insights'),id=>{choose(id,true);location.hash='jelajah'})
  if(hours.length) render()
}
async function startPlanner(){
  const {initPlanner}=await import('./src/planner.mjs')
  const plan=initPlanner($('#aktivitas'),$('#perjalanan'),ps=>
    loadHours(ps,{air:false,days:5,cellSelection:'nearest'}).then(rainAhead))
  let raw,ahead
  updatePlanner=s=>{
    if(s.hours!==raw){raw=s.hours;ahead=rainAhead(raw)}
    plan({...s,hours:ahead})
  }
  if(hours.length) render()
}
async function startReality(){
  const {initReality}=await import('./src/reality.mjs')
  await initReality($('#evaluasi'))
}
window.addEventListener('hashchange',nav)
window.addEventListener('langit:show-weather',({detail})=>{
  if(!detail || !selectHour(hours,detail.placeId,detail.atUtc)) return
  choose(detail.placeId,true)
  setTime(detail.atUtc)
  location.hash='jelajah'
})
$('#scope').value=String(view.scope)
$('#layer').value=view.layer
$('#city').replaceChildren(...places.map(p=>new Option(p.name,p.id)))
nav()
