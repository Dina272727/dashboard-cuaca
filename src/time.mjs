export const HOUR=3600000
const formatters=new Map()
export function local(t,zone) {
  if (!formatters.has(zone)) formatters.set(zone,new Intl.DateTimeFormat('sv-SE',{
    timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'
  }))
  return formatters.get(zone).format(t).replace(' ','T')
}
export function dayHours(t,zone,offset=0) {
  const start=Math.floor(t/HOUR)-Number(local(t,zone).slice(-2))+24*offset
  return Array.from({length:24},(_,i)=>(start+i)*HOUR)
}
export const frameAt=(hours,view)=>hours.filter(h=>h.validUtc===view.atUtc)
export const clock=(t,zone)=>local(t,zone).slice(-2)+'.00'
export const dateLabel=(t,zone)=>new Date(t).toLocaleDateString('id-ID',{weekday:'long',day:'numeric',month:'long',timeZone:zone})
export const zoneLabel=(t,zone)=>({7:'WIB',8:'WITA',9:'WIT'})[(Number(local(t,zone).slice(-2))-new Date(t).getUTCHours()+24)%24] || zone
