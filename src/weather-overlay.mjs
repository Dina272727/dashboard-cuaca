import {indonesiaGrid,javaGrid,localGrid,fetchField,frame,sample,swatches} from './field.mjs'
import {indonesiaLand} from '../data/indonesia-land.mjs'

function landPath(map){
  const path=new Path2D()
  for(const polygon of indonesiaLand){
    for(const ring of polygon){
      for(const [i,[lon,lat]] of ring.entries()){
        const {x,y}=map.latLngToContainerPoint([lat,lon])
        if(i===0) path.moveTo(x,y)
        else path.lineTo(x,y)
      }
      path.closePath()
    }
  }
  return path
}

function edgeWeight(spec,lon,lat){
  const x=(lon-spec.west)/spec.step,y=(spec.north-lat)/spec.step
  return Math.max(0,Math.min(1,Math.min(x,y,spec.cols-1-x,spec.rows-1-y)*2))
}

function blend(local,background,weight){
  if(local===null) return background
  if(background===null) return local
  return background+(local-background)*weight
}

// Use a low-resolution raster in the overlay pane. Leaflet moves it with the
// tiles during panning. Reproject only when the viewport or forecast changes.
export function initOverlay(map,root,layers){
  const L=window.L
  const scale=document.querySelector('#scale')
  const status=document.querySelector('#grid-status')
  const calm=matchMedia('(prefers-reduced-motion: reduce)')
  const small=matchMedia('(max-width: 790px)')
  const pane=map.getPane('overlayPane')
  const canvases=['field-old','field-new','particles'].map(name=>{
    const el=document.createElement('canvas')
    el.className=name+' leaflet-zoom-hide'
    el.setAttribute('aria-hidden','true')
    el.style.cssText='pointer-events:none;position:absolute;top:0;left:0'
    pane.append(el)
    return el
  })
  const [old,raster,particles]=canvases
  const fieldBuffer=document.createElement('canvas')
  const detailButton=document.querySelector('#field-detail')
  const records=new Map()
  const freshness=15*60*1000
  let baseline=javaGrid,local=null,previousKey,view
  let enabled=true,motion=true,visible=true,autoDetail=true
  let raf=0,fade,detailTimer,lastLocal=0
  const supported=()=>view?.layer!=='pm25'
  const active=()=>view && enabled && supported() && root.clientWidth>0
  const keyFor=spec=>spec && JSON.stringify(spec)
  const recordFor=spec=>records.get(keyFor(spec))
  const ready=spec=>{
    const r=recordFor(spec)
    return r?.rows && Date.now()-r.time<freshness?r.rows:null
  }
  function halt(){
    cancelAnimationFrame(raf)
    particles.getContext('2d').clearRect(0,0,particles.width,particles.height)
  }
  function reset(){
    halt()
    old.hidden=raster.hidden=particles.hidden=true
  }
  function caption(text){
    scale.dataset.coverage=text
    scale.setAttribute('aria-description',text)
  }
  async function load(spec,retry=false){
    const key=keyFor(spec)
    const existing=records.get(key)
    if(ready(spec)||existing?.loading||(!retry&&existing?.failed&&Date.now()-existing.time<freshness)) return
    for(const [k,r] of records){
      if(!r.loading && r.time<Date.now()-freshness) records.delete(k)
    }
    if(records.size>=8){
      const oldest=[...records.keys()].find(k=>k!==keyFor(baseline) && !records.get(k).loading)
      if(oldest) records.delete(oldest)
    }
    const record={loading:true,time:Date.now()}
    records.set(key,record)
    draw(false)
    try{
      record.rows=await fetchField(spec)
    }catch{
      record.failed=true
    }finally{
      record.loading=false
      // Responses for a viewport that has since changed only warm the cache.
      if(key===keyFor(local) || key===keyFor(baseline)) draw(false)
    }
  }
  function syncViewport(delay=650){
    clearTimeout(detailTimer)
    if(!active()) return
    load(baseline)
    if(autoDetail) local=localGrid(map.getZoom(),map.getCenter())
    if(!local || ready(local) || recordFor(local)?.loading || recordFor(local)?.failed) return
    const requested=local
    detailTimer=setTimeout(()=>{
      if(!active() || keyFor(local)!==keyFor(requested)) return
      lastLocal=Date.now()
      load(requested)
    }, Math.max(delay,12000-(Date.now()-lastLocal)))
  }
  function requestDetail(){
    const next=localGrid(map.getZoom(),map.getCenter(),5)
    if(!next) return
    enabled=true
    autoDetail=false
    local=next
    const wait=Math.max(0,12000-(Date.now()-lastLocal))
    clearTimeout(detailTimer)
    if(ready(next)) draw(false)
    else {
      detailTimer=setTimeout(()=>{
        if(!active() || keyFor(local)!==keyFor(next)) return
        lastLocal=Date.now()
        load(next,true)
      },wait)
      draw(false)
    }
  }
  function draw(transition){
    halt()
    if(!view) return
    const base=ready(baseline), detail=ready(local)
    const selected=detail?local:baseline
    const rows=detail||base
    const show=active()
    const available=!!localGrid(map.getZoom(),map.getCenter(),5)
    const failure=Boolean(recordFor(local)?.failed || recordFor(baseline)?.failed)
    const loading=Boolean(recordFor(local)?.loading || recordFor(baseline)?.loading)
    detailButton.hidden=!supported() || !enabled || (!available && !failure)
    detailButton.textContent=failure?'Coba lagi':'Muat detail area'
    detailButton.disabled=loading
    status.textContent=!show?'':loading?'Memuat sampel cuaca…':failure?'Sebagian gradasi gagal dimuat. Pin tetap tersedia.':''
    if(!show||!rows){
      caption(!enabled || !supported()?'Hanya pin':failure?'Grid gagal · coba lagi':'Memuat sampel…')
      reset()
      return
    }
    const {x:w,y:h}=map.getSize()
    // A previously hidden page can briefly retain Leaflet's zero-sized viewport.
    if(w<=0||h<=0){reset();return}
    const origin=map.containerPointToLayerPoint([0,0])
    const tw=Math.ceil(w/4),th=Math.ceil(h/4)
    for(const el of canvases){
      L.DomUtil.setPosition(el,origin)
      el.style.width=w+'px'
      el.style.height=h+'px'
    }
    fade?.cancel()
    old.hidden=true
    if(transition && !raster.hidden && !calm.matches && raster.width===w && raster.height===h){
      old.width=w;old.height=h
      old.getContext('2d').drawImage(raster,0,0)
      old.hidden=false
      fade=old.animate([{opacity:1},{opacity:0}],{duration:340,fill:'forwards'})
      fade.onfinish=()=>{old.hidden=true}
      raster.animate([{opacity:0},{opacity:1}],{duration:340})
    }
    raster.width=w;raster.height=h
    fieldBuffer.width=tw;fieldBuffer.height=th
    particles.width=w;particles.height=h
    const ctx=raster.getContext('2d')
    const bufferCtx=fieldBuffer.getContext('2d')
    const image=bufferCtx.createImageData(tw,th)
    const {layer,atUtc}=view
    const color=swatches(layer,layers[layer][2])
    const grids=[]
    if(base && detail) grids.push({spec:baseline,...frame(base,atUtc,layer)})
    grids.push({spec:selected,...frame(rows,atUtc,layer)})
    const rain=layer==='rainMm'
    const wind=layer==='windKmh'
    const longitudes=Array.from({length:tw},(_,i)=>map.containerPointToLatLng([(i+.5)*w/tw,0]).lng)
    const latitudes=Array.from({length:th},(_,i)=>map.containerPointToLatLng([0,(i+.5)*h/th]).lat)
    const vx=new Float32Array(tw*th),vy=new Float32Array(tw*th)
    let count=0
    for(let y=0;y<th;y++){
      const lat=latitudes[y]
      for(let x=0;x<tw;x++){
        const lon=longitudes[x],i=y*tw+x
        let gridFrame=grids.at(-1)
        let value=sample(gridFrame.spec,gridFrame.values,lon,lat)
        if(value===null && grids.length>1){
          gridFrame=grids[0]
          value=sample(gridFrame.spec,gridFrame.values,lon,lat)
        }
        if(value===null) continue
        const {spec}=gridFrame
        const edge=edgeWeight(spec,lon,lat)
        const background=grids.length>1 && gridFrame!==grids[0] && edge<1?grids[0]:null
        const backgroundValue=background?sample(background.spec,background.values,lon,lat):null
        // Where both grids cover the pixel, fade into the broader forecast.
        value=blend(value,backgroundValue,edge)
        const alpha=backgroundValue===null?edge:blend(1,edgeWeight(background.spec,lon,lat),edge)
        count++
        const rgb=color(value)
        const opacity=rain ? Math.min(.75,value*.48) : wind ? .48 : .54
        image.data.set([...rgb,255*opacity*alpha],i*4)
        if(wind){
          vx[i]=blend(sample(spec,gridFrame.east,lon,lat),
            background?sample(background.spec,background.east,lon,lat):null,edge)??0
          vy[i]=blend(sample(spec,gridFrame.south,lon,lat),
            background?sample(background.spec,background.south,lon,lat):null,edge)??0
        }else if(rain) vy[i]=value
      }
    }
    raster.hidden=!count
    caption(count?(detail?'Area':'Interpolasi')+' · '+rows.length+' sampel · ≈'+Math.round(selected.step*111)+' km':'Hanya pin · di luar grid')
    // Interpolate on a small canvas, then clip at viewport resolution so thin
    // coastlines and small islands are not reduced to a quarter-size pixel.
    bufferCtx.putImageData(image,0,0)
    ctx.drawImage(fieldBuffer,0,0,w,h)
    const land=landPath(map)
    ctx.save()
    ctx.globalCompositeOperation='destination-in'
    ctx.fill(land,'evenodd')
    ctx.restore()
    if(count && visible && !document.hidden && (wind||rain) && !calm.matches && motion){
      animate(w,h,tw,th,vx,vy,wind,land)
    }
  }
  function animate(w,h,tw,th,vx,vy,wind,land){
    particles.hidden=false
    const ctx=particles.getContext('2d')
    ctx.clip(land,'evenodd')
    const population=Math.min(small.matches?90:410,Math.round(w*h/920))
    const seeds=Array.from({length:population},()=>({life:0}))
    let previous=0
    function loop(time){
      raf=requestAnimationFrame(loop)
      if(time-previous<(small.matches?50:33))return
      const dt=Math.min(65,time-previous)/1000
      previous=time
      ctx.globalCompositeOperation='destination-out'
      ctx.fillStyle=wind?'rgba(0,0,0,.14)':'rgba(0,0,0,.45)'
      ctx.fillRect(0,0,w,h)
      ctx.globalCompositeOperation='source-over'
      ctx.lineWidth=wind?1.4:1.65
      ctx.strokeStyle=wind?'rgba(9,59,79,.65)':'rgba(24,78,158,.78)'
      ctx.beginPath()
      for(const p of seeds){
        if(p.life<=0 || p.x<0 || p.x>=w || p.y<0 || p.y>=h){
          p.x=Math.random()*w;p.y=Math.random()*h
          p.life=.7+Math.random()*1.6
        }
        const index=Math.floor(p.y*th/h)*tw+Math.floor(p.x*tw/w)
        const dx=vx[index],dy=vy[index]
        if((!dx&&!dy)||(!wind&&dy<=0)){p.life=0;continue}
        ctx.moveTo(p.x,p.y)
        p.x+=wind?dx*dt*4:-dt*26
        p.y+=wind?dy*dt*4:dt*(65+Math.min(180,dy*42))
        ctx.lineTo(p.x,p.y)
        p.life-=dt
      }
      ctx.stroke()
    }
    raf=requestAnimationFrame(loop)
  }
  const refresh=()=>draw(false)
  map.on('movestart',halt)
  map.on('moveend resize',()=>{
    if(!view) return
    if(!autoDetail && keyFor(local)!==keyFor(localGrid(map.getZoom(),map.getCenter(),5))){
      autoDetail=true
      local=null
    }
    syncViewport()
    refresh()
  })
  detailButton.onclick=()=>{
    if(recordFor(baseline)?.failed) load(baseline,true)
    if(localGrid(map.getZoom(),map.getCenter(),5)) requestDetail()
  }
  calm.addEventListener('change',refresh)
  document.addEventListener('visibilitychange',refresh)
  new IntersectionObserver(entries=>{
    visible=entries[0].isIntersecting
    if(visible) refresh()
    else halt()
  }).observe(root)
  const dialog=document.querySelector('#modal'),content=document.querySelector('#content')
  scale.onclick=()=>{
    const [label,unit]=layers[view.layer]
    document.querySelector('#dialog-title').textContent=label+' ('+unit+')'
    const spec=ready(local)?local:baseline
    const info=supported()? `<p>Warna merupakan estimasi interpolasi dari sampel Open-Meteo dengan jarak sekitar ${Math.round(spec.step*111)} km. Jam data mengikuti penggeser waktu. Angka pada pin berasal dari koordinat yang diminta.</p>
      ${spec===indonesiaGrid?'<p>Sebagian titik grid nasional berada di laut. Untuk kondisi setempat, perbesar wilayah atau lihat angka pada pin.</p>':''}
      <p>Perbesar peta untuk memuat grid area yang lebih rapat. Warna lokal mengikuti area yang terlihat. Area tanpa warna berada di luar grid atau belum memiliki data.</p>
      <label><input type="checkbox" id="shading" ${enabled?'checked':''}> Tampilkan warna peta</label>
      <label><input type="checkbox" id="motion" ${motion&&!calm.matches?'checked':''} ${calm.matches?'disabled':''}> Gerakan angin dan hujan</label>
      <p>Partikel mengikuti arah tujuan angin. Kecepatannya bersifat ilustratif. Curah hujan dihitung untuk satu jam sebelumnya.</p>
      <button id="restore-grid">${recordFor(baseline)?.failed?'Coba lagi':'Tampilkan grid wilayah'}</button>`:
      '<p>PM2.5 ditampilkan per titik dalam µg/m³ dari model CAMS dengan grid global sekitar 45 km.</p>'
    content.innerHTML='<div class="field-settings">'+info+'</div>'
    if(supported()){
      content.querySelector('#shading').onchange=e=>{
        enabled=e.target.checked
        syncViewport()
        refresh()
      }
      content.querySelector('#motion').onchange=e=>{motion=e.target.checked;refresh()}
      content.querySelector('#restore-grid').onclick=()=>{
        dialog.close()
        enabled=true
        autoDetail=false
        local=null
        clearTimeout(detailTimer)
        load(baseline,true)
        refresh()
      }
    }
    dialog.showModal()
  }
  return next=>{
    const base=next.scope===10?indonesiaGrid:javaGrid
    const changed=baseline!==base || !view || view.layer!==next.layer
    if(baseline!==base){
      baseline=base
      local=null
      autoDetail=true
    }
    view={layer:next.layer,atUtc:next.atUtc}
    const key=next.scope+':'+view.layer+':'+view.atUtc
    if(previousKey!==key){
      if(changed || showingExpiredGrid()) syncViewport()
      draw(previousKey?.split(':')[1]!==view.layer)
      previousKey=key
    }
  }

  function showingExpiredGrid(){
    const record=recordFor(baseline)
    return record && !record.loading && Date.now()-record.time>=freshness
  }
}
