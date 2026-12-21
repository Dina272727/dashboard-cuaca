const hour=3600000
export const inIndonesia=(lat,lon)=>Number.isFinite(lat) && Number.isFinite(lon) &&
  lat>=-11.5 && lat<=6.5 && lon>=94 && lon<=141.5

export function pointAt(lat,lon,name='Titik pilihan'){
  if(!inIndonesia(lat,lon)) return null
  lat=+lat.toFixed(4)
  lon=+lon.toFixed(4)
  return {id:'pin'+lat+','+lon,name,lat,lon,zone:'Asia/Jakarta'}
}

export function readWeatherLink(url,known,layers){
  const params=new URL(url).searchParams
  const scope=params.get('wilayah')==='indonesia'?10:5
  const layer=params.get('lapisan')
  const time=params.get('jam')
  const ms=time?Date.parse(time):NaN
  let place=known.find(p=>p.id===params.get('kota'))
  if(!place && params.get('titik')){
    const parts=params.get('titik').split(',')
    if(parts.length===2 && parts.every(p=>p.trim())){
      place=pointAt(...parts.map(Number),'Titik dibagikan')
    }
  }
  return {scope,layer:Object.hasOwn(layers,layer)?layer:'tempC',
    atUtc:Number.isFinite(ms)&&ms%hour===0?ms:null,place:place??null}
}

export function weatherLink(url,place,view,known,includePoint=false){
  const result=new URL(url)
  result.search=''
  result.hash='jelajah'
  result.searchParams.set('wilayah',view.scope===10?'indonesia':'jawa')
  if(known.some(p=>p.id===place.id)) result.searchParams.set('kota',place.id)
  else if(includePoint && inIndonesia(place.lat,place.lon)){
    result.searchParams.set('titik',place.lat.toFixed(4)+','+place.lon.toFixed(4))
  }
  result.searchParams.set('jam',new Date(view.atUtc).toISOString())
  result.searchParams.set('lapisan',view.layer)
  return result.href
}
