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
export function clusterPoints(points){
  const groups=[]
  for(const point of points){
    const group=groups.find(group=>group.every(other=>
      Math.abs(point.x-other.x)<84 && Math.abs(point.y-other.y)<55))
    if(group) group.push(point)
    else groups.push([point])
  }
  return groups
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
  const markers=new Map(),clusters=new Map()
  const overlay=initOverlay(map,root,layers)
  let last,points=[],active
  function fit(){
    if(points.length) fitPoints(points,10)
  }
  function fitPoints(items,maxZoom){
    const sides=Math.min(80,root.clientWidth*.17)
    map.fitBounds(items.map(p=>[p.lat,p.lon]),{
      paddingTopLeft:[sides,130],
      paddingBottomRight:[sides,Math.min(132,root.clientHeight*.34)],maxZoom,animate:false})
  }
  document.querySelector('#fit').onclick=fit
  map.on('click',({latlng})=>add(latlng.lat,latlng.lng))
  function distribute(){
    if(!map.getSize().x || !points.length) return
    const groups=clusterPoints(points.map(p=>{
      const {x,y}=map.latLngToContainerPoint([p.lat,p.lon])
      return {...p,x,y}
    }))
    const rendered=new Set()
    for(const group of groups){
      if(group.length===1){
        const [p]=group,m=markers.get(p.id)
        if(!m) continue
        if(!map.hasLayer(m)) m.addTo(map)
        const pin=m.getElement()
        const nearTop=p.y<120
        const south=['bandung','yogyakarta','telkom','denpasar'].includes(p.id)
        pin.classList.toggle('below',nearTop || (south&&p.y<root.clientHeight-125))
        const labelWidth=pin.querySelector('.badge').offsetWidth/2
        const offset=Math.max(labelWidth+5,Math.min(root.clientWidth-labelWidth-5,p.x))-p.x
        pin.style.setProperty('--label-offset',Math.abs(offset)<=65?offset+'px':'0px')
        pin.setAttribute('aria-label',p.name+' '+(p.value??'tidak tersedia')+' '+p.unit)
        continue
      }
      for(const p of group) markers.get(p.id)?.remove()
      const id=group.map(p=>p.id).join('|')
      rendered.add(id)
      let marker=clusters.get(id)
      if(!marker){
        const avg=k=>group.reduce((sum,p)=>sum+p[k],0)/group.length
        const title=group.length+' lokasi. Perbesar: '+group.map(p=>p.name).join(', ')
        const icon=L.divIcon({className:'weather-cluster',
          html:'<span aria-hidden="true">'+group.length+'</span>',iconSize:[36,36]})
        marker=L.marker([avg('lat'),avg('lon')],{icon,title,zIndexOffset:1050}).addTo(map)
        marker.getElement().setAttribute('aria-label',title)
        marker.on('click',()=>{
          const zoom=map.getZoom()
          fitPoints(group,Math.min(16,zoom+2))
          if(map.getZoom()<=zoom) document.querySelector('#map-locations').click()
        })
        clusters.set(id,marker)
      }
      marker.getElement().classList.toggle('has-active',group.some(p=>p.id===active))
    }
    for(const [id,marker] of clusters){
      if(!rendered.has(id)){marker.remove();clusters.delete(id)}
    }
  }
  map.on('moveend',distribute)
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
      map.panTo([current.lat,current.lon],{animate:false})
    }
    last=active
    overlay(view)
    document.querySelector('#map-locations').textContent=`Daftar lokasi (${points.length})`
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
        marker=L.marker([p.lat,p.lon],{icon,title:p.name}).on('click',()=>select(p.id))
        markers.set(p.id,marker)
      }else marker.setIcon(icon)
      marker.setZIndexOffset(p.id===active?1000:0)
    }
    distribute()
    const [label,unit,limits]=layers[view.layer]
    const scale=document.querySelector('#scale')
    scale.style.setProperty('--ramp','linear-gradient(90deg,'+colors[view.layer].join(',')+')')
    scale.innerHTML='<strong>'+label+' ('+unit+')</strong><div>'+limits.map((v,i)=>
      '<span>'+(i===0&&v>0?'≤':'')+v+(i===limits.length-1?'+':'')+'</span>').join('')+'</div>'
  }
}
