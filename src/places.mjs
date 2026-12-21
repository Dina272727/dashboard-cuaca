const points=[
 ['Bandung',-6.9175,107.6191],['Jakarta',-6.2088,106.8456],['Surabaya',-7.2575,112.7521],
 ['Yogyakarta',-7.7956,110.3695],['Semarang',-6.9667,110.4167],['Medan',3.59,98.67],
 ['Pontianak',-.03,109.34],['Denpasar',-8.65,115.216,'Asia/Makassar'],
 ['Makassar',-5.15,119.43,'Asia/Makassar'],['Jayapura',-2.53,140.72,'Asia/Jayapura']
]
export const cities=points.map(([name,lat,lon,zone='Asia/Jakarta'])=>({id:name.toLowerCase(),name,lat,lon,zone}))
export const campus={id:'telkom',name:'Telkom University',lat:-6.96877,lon:107.62833,zone:'Asia/Jakarta'}
export async function searchPlaces(query) {
  const params=new URLSearchParams({name:query,countryCode:'ID',count:6,language:'id'})
  const res=await fetch('https://geocoding-api.open-meteo.com/v1/search?'+params,{signal:AbortSignal.timeout(8000)})
  if(!res.ok) throw Error()
  const {results=[]}=await res.json()
  return results.map(x=>({id:'geo'+x.id,name:x.name,lat:x.latitude,lon:x.longitude,
    zone:x.timezone||'Asia/Jakarta',region:[x.admin2,x.admin1].filter(Boolean).join(', ')}))
}
