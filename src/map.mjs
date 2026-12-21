import {frameAt} from './time.mjs'
import {colors,swatches} from './field.mjs'
import {initOverlay} from './weather-overlay.mjs'

export const layers={
  tempC:['Suhu','°C',[18,22,26,30,34]],
  rainPct:['Peluang hujan','%',[0,20,40,60,80]],
  rainMm:['Curah hujan','mm',[0,1,3,5,10]],
  windKmh:['Angin','km/j',[0,5,10,20,30]],
  rhPct:['Kelembapan','%',[20,40,60,80,90]],
  pm25:['PM2.5','µg/m³',[0,10,20,30,40]]
}
export function mapPoints(places,hours,view) {
  const frame=frameAt(hours,view)
  const [,unit,limits]=layers[view.layer]
  const color=swatches(view.layer,limits)
  return places.map(place=>{
    const h=frame.find(h=>h.placeId===place.id)
    const value=h?.[view.layer]??null
    return {...place,unit,value,wind:h?.windDeg,
      color:value===null?'#8190a0':'rgb('+color(value).join(',')+')'}
  })
}
export function initMap(root,select,add) {
  const L=window.L
  const notice=document.querySelector('#map-error')
  if(!L){
    notice.textContent='Peta tidak dimuat. Pilih lokasi dari daftar.'
    return ()=>{}
  }
  const map=L.map(root,{scrollWheelZoom:false,zoomSnap:.1,zoomDelta:1,minZoom:3,maxZoom:17,
    zoomControl:false,zoomAnimation:!matchMedia('(prefers-reduced-motion: reduce)').matches})
  L.control.zoom({position:'bottomright'}).addTo(map)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
    maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).on('tileerror',()=>notice.textContent='Sebagian peta gagal dimuat. Daftar lokasi tetap tersedia.').addTo(map)
  const markers=new Map()
  const overlay=initOverlay(map,root,layers)
  let last,points=[],active
  function fit(){
    if(points.length) map.fitBounds(points.map(p=>[p.lat,p.lon]),{
      paddingTopLeft:[Math.min(72,root.clientWidth*.15),100],
      paddingBottomRight:[Math.min(72,root.clientWidth*.15),root.clientWidth<500?140:90],maxZoom:10,animate:false})
  }
  document.querySelector('#fit').onclick=fit
  map.on('click',({latlng})=>add(latlng.lat,latlng.lng))
  function declutter(){
    const shown=[]
    for(const p of [...points].sort((a,b)=>Number(b.id===active)-Number(a.id===active))){
      const xy=map.latLngToContainerPoint([p.lat,p.lon])
      const pin=markers.get(p.id)?.getElement()
      const overlaps=y=>shown.some(v=>Math.abs(xy.x-v.x)<90 && Math.abs(y-v.y)<61)
      const south=['bandung','yogyakarta','telkom','denpasar'].includes(p.id)
      let below=south || xy.y<100
      if(overlaps(xy.y+(below?36:-36))) below=!below
      const y=xy.y+(below?36:-36)
      const small=overlaps(y) && p.id!==active
      pin?.classList.toggle('below',below)
      pin?.classList.toggle('compact',small)
      if(!small) shown.push({x:xy.x,y})
    }
  }
  map.on('zoomend',declutter)
  let width=root.clientWidth
  new ResizeObserver(()=>{
    if(!root.clientWidth) return
    map.invalidateSize({pan:true,animate:false})
    if(width!==root.clientWidth) fit()
    width=root.clientWidth
  }).observe(root)
  return (places,hours,view,refit=false)=>{
    if(root.clientWidth && !map.getSize().x) map.invalidateSize({pan:false,animate:false})
    points=mapPoints(places,hours,view)
    active=view.placeId
    if (!last || refit) fit()
    const current=points.find(p=>p.id===active)
    if(last && last!==active && current && !refit) {
      const xy=map.latLngToContainerPoint([current.lat,current.lon])
      const size=map.getSize()
      if(xy.x<60||xy.y<85||xy.x>size.x-60||xy.y>size.y-55) map.panTo([current.lat,current.lon],{animate:false})
    }
    last=active
    overlay(view)
    for(const [id,m] of markers) if(!points.some(p=>p.id===id)){m.remove();markers.delete(id)}
    for(const p of points){
      const html=document.createElement('div')
      html.className='badge'+(p.id===active?' selected':'')
      html.style.setProperty('--spot',p.color)
      const name=document.createElement('span'),value=document.createElement('b')
      name.textContent=p.name
      const suffix=view.layer==='tempC'?'°':view.layer==='rainPct'||view.layer==='rhPct'?'%':''
      value.textContent=p.value===null?'–':Number(p.value.toFixed(1)).toLocaleString('id-ID')+suffix
      if(view.layer==='windKmh'&&p.wind!=null&&p.value>0){
        const arrow=document.createElement('i')
        arrow.textContent='↑'
        arrow.style.setProperty('--bearing',(p.wind+180)+'deg')
        arrow.style.transform='rotate(var(--bearing))'
        arrow.title='Angin dari '+p.wind+'°'
        value.prepend(arrow)
      }
      html.append(value,name)
      const order=view.selectedIds?.indexOf(p.id)??-1
      if(order>=0){
        const tag=document.createElement('em')
        tag.textContent=order+1
        tag.title='Urutan pada grafik perbandingan'
        tag.style.background=view.colors[order]
        name.prepend(tag)
      }
      const icon=L.divIcon({className:'weather-pin',html,iconSize:[0,0]})
      let marker=markers.get(p.id)
      if(!marker){
        marker=L.marker([p.lat,p.lon],{icon,title:p.name}).addTo(map).on('click',()=>select(p.id))
        markers.set(p.id,marker)
      }else marker.setIcon(icon)
      marker.setZIndexOffset(p.id===active?1000:0)
      marker.getElement().setAttribute('aria-label',p.name+' '+(p.value??'tidak tersedia')+' '+p.unit)
    }
    declutter()
    const [label,unit,limits]=layers[view.layer]
    const scale=document.querySelector('#scale')
    scale.style.setProperty('--ramp','linear-gradient(90deg,'+colors[view.layer].join(',')+')')
    scale.innerHTML='<strong>'+label+' ('+unit+')</strong><div>'+limits.map((v,i)=>
      '<span>'+(i===0&&v>0?'≤':'')+v+(i===limits.length-1?'+':'')+'</span>').join('')+'</div>'
  }
}
