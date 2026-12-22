const fields = {
  tempC:'temperature_2m', feelsC:'apparent_temperature', rhPct:'relative_humidity_2m',
  rainPct:'precipitation_probability', rainMm:'precipitation', windKmh:'wind_speed_10m',
  windDeg:'wind_direction_10m', code:'weather_code', isDay:'is_day', cloudPct:'cloud_cover'
}
const sources = {
  weather:['https://api.open-meteo.com/v1/forecast',Object.values(fields).join(',')],
  air:['https://air-quality-api.open-meteo.com/v1/air-quality','pm2_5']
}

function hoursByTime(data) {
  const index = new Map()
  data?.hourly?.time?.forEach((t,i) => {
    if (Number.isFinite(t)) index.set(t*1000,i)
  })
  return index
}
function read(data,key,i) {
  const v=data?.hourly?.[key]?.[i]
  return Number.isFinite(v) ? v : null
}

export function mergeHours(place,weather,air,fetchedUtc) {
  const w=hoursByTime(weather), a=hoursByTime(air)
  return [...new Set([...w.keys(),...a.keys()])].sort((x,y)=>x-y).map(validUtc=>{
    const dayIndex=weather?.daily?.time?.findIndex(start=>validUtc>=start*1000 && validUtc<(start+86400)*1000)
    const sunset=weather?.daily?.sunset?.[dayIndex]
    const row={
      sunsetUtc:Number.isFinite(sunset)?sunset*1000:null,
      placeId:place.id, validUtc, fetchedUtc:weather?.received ?? air?.received ?? fetchedUtc,
      airFetchedUtc:air?.received ?? null,
      source:'Open-Meteo', kind:'model', zone:weather?.timezone || air?.timezone || place.zone,
      gridLat:weather?.latitude, gridLon:weather?.longitude,
      airGridLat:air?.latitude, airGridLon:air?.longitude,
      pm25:read(air,'pm2_5',a.get(validUtc))
    }
    for (const [key,field] of Object.entries(fields)) row[key]=read(weather,field,w.get(validUtc))
    return row
  })
}

export const selectHour=(hours,id,t)=>hours.find(h=>h.placeId===id && h.validUtc===t) ?? null

// Open-Meteo stores rain at T for the hour ending at T. Planners look forward,
// so re-key it to the hour starting at T: rain for [T, T+1h) comes from row T+1h.
export function rainAhead(hours) {
  const at=new Map(hours.map(h=>[h.placeId+'@'+h.validUtc,h]))
  return hours.map(h=>{
    const next=at.get(h.placeId+'@'+(h.validUtc+3600000))
    return {...h,rainPct:next?.rainPct ?? null,rainMm:next?.rainMm ?? null}
  })
}

// Only the last request may publish UI changes, even if a previous one fails.
export function latestOnly() {
  let ticket=0
  return async promise=>{
    const myTicket=++ticket
    try {
      const value=await promise
      if (ticket===myTicket) return value
    } catch (err) {
      if (ticket===myTicket) throw err
    }
  }
}

export function createLoader(request=fetch) {
  const cache=new Map()
  async function batch(places,source,past,days,cellSelection) {
    const [base,variables]=sources[source]
    const key=p=>[source,p.lat,p.lon,past,days,cellSelection].join(':')
    const now=Date.now()
    for (const [k,data] of cache) if (now-data.received>=900000) cache.delete(k)
    const missing=places.filter(p=>!cache.has(key(p)))
    if (missing.length) {
      const params=new URLSearchParams({
        latitude:missing.map(p=>p.lat).join(','),longitude:missing.map(p=>p.lon).join(','),
        timezone:'auto', timeformat:'unixtime', hourly:variables, past_days:past,forecast_days:days
      })
      if (source==='weather') params.set('daily','sunset')
      if (cellSelection) params.set('cell_selection',cellSelection)
      const response=await request(base+'?'+params,{signal:AbortSignal.timeout(12000)})
      if (!response.ok) throw Error(source)
      const body=await response.json()
      const list=Array.isArray(body)?body:[body]
      if (list.length!==missing.length) throw Error('Jumlah lokasi tidak cocok')
      list.forEach((item,i)=>{
        if (item?.hourly?.time?.length) cache.set(key(missing[i]),{...item,received:Date.now()})
      })
    }
    return places.map(p=>cache.get(key(p)))
  }
  return async (places,{past=1,days=3,air=true,cellSelection}={})=>{
    const [w,a]=await Promise.allSettled([batch(places,'weather',past,days,cellSelection),air?batch(places,'air',past,days):[]])
    const rows=places.flatMap((p,i)=>mergeHours(p,w.value?.[i],a.value?.[i],Date.now()))
    if (!rows.length) throw Error('Tidak ada data yang dapat dimuat')
    return rows
  }
}
export const loadHours=createLoader()
