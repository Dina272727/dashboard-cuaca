// Requested lattice, not the resolution of Open-Meteo's underlying model.
// Index order is west to east, then north to south.
export const javaGrid={west:104.7,north:-4.8,step:.9,cols:13,rows:6}
export const indonesiaGrid={west:92.5,north:8.5,step:3,cols:18,rows:8}

export function localGrid(zoom,{lat,lng},minimumZoom=6.5){
  if(zoom<minimumZoom || lat<-11.5 || lat>6.5 || lng<94 || lng>141.5) return null
  const step=zoom>=9?.25:zoom>=7.5?.5:.9
  const nearest=n=>Math.round(n/(2*step))*2*step
  return {
    west:+(nearest(lng)-5*step).toFixed(3),
    north:+(nearest(lat)+3*step).toFixed(3),
    step,cols:11,rows:7
  }
}
export function lattice({west,north,step,cols,rows}){
  return Array.from({length:cols*rows},(_,i)=>[
    +(west+step*(i%cols)).toFixed(4),+(north-step*Math.floor(i/cols)).toFixed(4)
  ])
}
const vars={tempC:'temperature_2m',rhPct:'relative_humidity_2m',rainPct:'precipitation_probability',
  rainMm:'precipitation',windKmh:'wind_speed_10m',windDeg:'wind_direction_10m'}
export async function fetchField(spec,request=fetch){
  const grid=lattice(spec)
  const batches=[]
  for(let i=0;i<grid.length;i+=78) batches.push(grid.slice(i,i+78))
  return (await Promise.all(batches.map(points=>fetchBatch(points,request)))).flat()
}

async function fetchBatch(grid,request){
  const params=new URLSearchParams({
    longitude:grid.map(p=>p[0]).join(','),latitude:grid.map(p=>p[1]).join(','),
    hourly:Object.values(vars).join(','),cell_selection:'nearest',timeformat:'unixtime',
    timezone:'Asia/Jakarta',past_days:1,forecast_days:3
  })
  const response=await request('https://api.open-meteo.com/v1/forecast?'+params,{signal:AbortSignal.timeout(18000)})
  if(!response.ok) throw Error('Grid HTTP '+response.status)
  const data=await response.json()
  if(!Array.isArray(data)||data.length!==grid.length) throw Error('Jumlah titik grid tidak cocok')
  for(const [i,row] of data.entries()){
    const [lon,lat]=grid[i]
    if(!row.hourly?.time?.length || !Number.isFinite(row.longitude) || !Number.isFinite(row.latitude) ||
      Math.abs(row.longitude-lon)>.2 || Math.abs(row.latitude-lat)>.2) throw Error('Posisi titik grid tidak cocok')
  }
  return data
}

export function windVector(degrees,speed){
  if(speed===0) return [0,0]
  if(!Number.isFinite(degrees)||!Number.isFinite(speed)) return [null,null]
  // Meteorological direction is the origin, screen Y increases toward the south.
  const r=degrees*Math.PI/180
  return [-Math.sin(r)*speed,Math.cos(r)*speed]
}
export function frame(rows,atUtc,layer){
  const values=[],east=[],south=[]
  for(const {hourly} of rows){
    const i=hourly.time.indexOf(atUtc/1000)
    const read=k=>hourly[vars[k]]?.[i]??null
    values.push(read(layer))
    if(layer==='windKmh'){
      const [x,y]=windVector(read('windDeg'),read('windKmh'))
      east.push(x)
      south.push(y)
    }
  }
  return {values,east,south}
}
export function sample({west,north,step,cols,rows},values,lon,lat){
  const x=(lon-west)/step,y=(north-lat)/step
  if(x<0||y<0||x>cols-1||y>rows-1) return null
  const col=Math.min(Math.floor(x),cols-2),row=Math.min(Math.floor(y),rows-2)
  const i=row*cols+col, u=x-col,v=y-row
  const a=values[i],b=values[i+1],c=values[i+cols],d=values[i+cols+1]
  if(a==null||b==null||c==null||d==null) return null
  return (1-v)*(a*(1-u)+b*u)+v*(c*(1-u)+d*u)
}

export const colors={
  tempC:['#3769ce','#16abb0','#f3c84c','#f77a37','#cd3657'],
  rainMm:['#d6ecff','#73cbff','#1582e5','#5354c9','#a1369c'],
  rainPct:['#d6ecff','#73cbff','#1582e5','#5354c9','#a1369c'],
  windKmh:['#c1e9dd','#63cbbf','#15888e','#255495','#623fae'],
  rhPct:['#e9b765','#82d7c3','#299bba','#2766c9','#4a42ad'],
  pm25:['#008679','#65ac65','#dda215','#dd6721','#ac3655']
}
export function swatches(layer,limits){
  const stops=colors[layer].map(hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)))
  return value=>{
    const k=Math.max(0,Math.min(3,limits.findLastIndex(x=>x<=value)))
    const t=Math.max(0,Math.min(1,(value-limits[k])/(limits[k+1]-limits[k])))
    return stops[k].map((v,i)=>v+(stops[k+1][i]-v)*t)
  }
}
