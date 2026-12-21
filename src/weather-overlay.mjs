import {javaGrid,fetchField,frame,sample,swatches} from './field.mjs'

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
  let spec=javaGrid,rows=[],gridFrame,previousKey,view,requestId=0
  let enabled=true,motion=true,loading=false,failed=false,started=false,visible=true
  let raf=0,fade,flash,cache=new Map(),lastRequest=0
  const supported=()=>view.layer!=='pm25'
  const active=()=>enabled && supported() && root.clientWidth>0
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
  function message(msg){
    if(status.textContent!==msg) status.textContent=msg
    clearTimeout(flash)
    if(msg&&!loading) flash=setTimeout(()=>{status.textContent=''},4800)
  }
  async function load(next){
    const key=JSON.stringify(next)
    const hit=cache.get(key)
    const now=Date.now()
    if(hit && now-hit.time<900000) {
      requestId++
      spec=next; rows=hit.rows; failed=loading=false
      message(''); draw(false)
      return
    }
    if(now-lastRequest<12000){
      message('Tunggu beberapa detik sebelum memuat area baru.')
      return
    }
    const id=++requestId
    spec=next
    lastRequest=now
    loading=true
    failed=false
    rows=[]
    reset()
    message('Memuat warna peta…')
    caption('Memuat sampel…')
    try{
      const result=await fetchField(next)
      if(id!==requestId) return
      rows=result
      if(cache.size>=4) cache.delete(cache.keys().next().value)
      cache.set(key,{time:now,rows})
    } catch{
      if(id===requestId) failed=true
    }
    if(id===requestId){
      loading=false
      message(failed?'Grid tidak tersedia. Ketuk legenda untuk mencoba lagi.':'')
      draw(false)
    }
  }
  function draw(transition){
    halt()
    if(!view) return
    if(!started && active() && map.getZoom()>=5){
      started=true
      load(javaGrid)
    }
    if(!active()||!rows.length||map.getZoom()<5){
      caption(!enabled || !supported() ? 'Hanya pin' : map.getZoom()<5 ? 'Perbesar untuk gradasi' :
        failed ? 'Grid gagal · coba lagi' : 'Memuat sampel…')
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
    if(transition && !raster.hidden && !calm.matches && raster.width===tw){
      old.width=tw;old.height=th
      old.getContext('2d').drawImage(raster,0,0)
      old.hidden=false
      fade=old.animate([{opacity:1},{opacity:0}],{duration:340,fill:'forwards'})
      fade.onfinish=()=>{old.hidden=true}
      raster.animate([{opacity:0},{opacity:1}],{duration:340})
    }
    raster.width=tw;raster.height=th
    particles.width=w;particles.height=h
    const ctx=raster.getContext('2d')
    const image=ctx.createImageData(tw,th)
    const {layer,atUtc}=view
    const color=swatches(layer,layers[layer][2])
    gridFrame=frame(rows,atUtc,layer)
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
        const value=sample(spec,gridFrame.values,lon,lat)
        if(value===null) continue
        count++
        const rgb=color(value)
        // Feather the sampled boundary without extrapolating beyond it.
        const u=(lon-spec.west)/spec.step,v=(spec.north-lat)/spec.step
        const edge=Math.min(1,Math.min(u,v,spec.cols-1-u,spec.rows-1-v)*2)
        const opacity=rain ? Math.min(.75,value*.48) : wind ? .48 : .54
        image.data.set([...rgb,255*opacity*edge],i*4)
        if(wind){
          vx[i]=sample(spec,gridFrame.east,lon,lat)??0
          vy[i]=sample(spec,gridFrame.south,lon,lat)??0
        }else if(rain) vy[i]=value
      }
    }
    raster.hidden=!count
    caption(count?'Interpolasi · '+rows.length+' sampel':'Hanya pin · muat area')
    ctx.putImageData(image,0,0)
    if(count && visible && !document.hidden && (wind||rain) && !calm.matches && motion){
      animate(w,h,tw,th,vx,vy,wind)
    }
  }
  function animate(w,h,tw,th,vx,vy,wind){
    particles.hidden=false
    const ctx=particles.getContext('2d')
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
  map.on('moveend resize',refresh)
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
    const center=map.getCenter()
    const covered=map.getZoom()>=5 && center.lat>-12 && center.lat<7 && center.lng>93 && center.lng<142
    const info=supported()? `<p>Warna di antara titik adalah estimasi bilinear dari ${spec.cols*spec.rows} sampel Open-Meteo dengan jarak sekitar ${Math.round(spec.step*111)} km. Angka pin dihitung langsung untuk koordinat pilihan.</p>
      <p>Area tanpa warna berada di luar grid, terlalu luas, atau datanya belum tersedia. Perbesar peta untuk melihat detail wilayah.</p>
      <label><input type="checkbox" id="shading" ${enabled?'checked':''}> Tampilkan warna peta</label>
      <label><input type="checkbox" id="motion" ${motion&&!calm.matches?'checked':''} ${calm.matches?'disabled':''}> Gerakan angin dan hujan</label>
      <p>Panah dan partikel mengikuti arah tujuan angin. Kecepatan animasi bersifat ilustratif. Lapisan curah hujan memakai jumlah hujan satu jam sebelumnya.</p>
      <button id="resample" ${covered&&!loading?'':'disabled'}>Muat grid di tengah peta</button>
      <button id="restore-grid" ${loading?'disabled':''}>${failed?'Coba lagi':'Kembali ke grid Jawa'}</button>`:
      '<p>PM2.5 ditampilkan per titik dalam µg/m³ dari model CAMS dengan grid global sekitar 45 km. Warna menunjukkan konsentrasi, tanpa kategori kesehatan.</p>'
    content.innerHTML='<div class="field-settings">'+info+'</div>'
    if(supported()){
      content.querySelector('#shading').onchange=e=>{
        enabled=e.target.checked
        refresh()
      }
      content.querySelector('#motion').onchange=e=>{motion=e.target.checked;refresh()}
      content.querySelector('#resample').onclick=()=>{
        const step=map.getZoom()>=9 ? .25 : map.getZoom()>=7 ? .5 : .9
        const west=+(center.lng-5*step).toFixed(3),north=+(center.lat+3*step).toFixed(3)
        dialog.close()
        enabled=true
        load({west,north,step,cols:11,rows:7})
      }
      content.querySelector('#restore-grid').onclick=()=>{
        dialog.close()
        enabled=true
        load(failed?spec:javaGrid)
      }
    }
    dialog.showModal()
  }
  return next=>{
    view={layer:next.layer,atUtc:next.atUtc}
    const key=view.layer+':'+view.atUtc
    if(previousKey!==key){
      draw(previousKey?.split(':')[0]!==view.layer)
      previousKey=key
    }
  }
}
