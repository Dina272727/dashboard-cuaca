export function themeFor(hour) {
  const code=hour?.code
  const dark=hour?.isDay===0
  if (code==null) return {theme:'neutral',label:'Data terbatas'}
  if (code>=95) return {theme:'storm',label:'Hujan petir'}
  if (code>=51) return {theme:'rain',label:code<60?'Gerimis':code>=80?'Hujan lokal':'Hujan'}
  if (code>=45) return {theme:'fog',label:'Berkabut'}
  if (code<=2 && Number.isFinite(hour.sunsetUtc) &&
      Math.round(hour.sunsetUtc/3600000)*3600000===hour.validUtc) {
    return {theme:'dusk',label:code===0?'Senja cerah':'Senja berawan'}
  }
  return {theme:dark?'night':code>=3?'cloudy':'day',label:['Cerah','Cerah berawan','Berawan','Mendung'][code] || 'Berawan'}
}

// Ikon datar bergaya cetak: matahari = cakram berpita (sama dengan logo), tanpa garis tepi.
const SUN='#f2b33d',MOON='#8ea3c2',CLOUD='#c3cfda',BACK='#8c9dae',WET='#a9b8c6',STORM='#5d6e80',RAIN='#3c82d0',FOG='#9aa8b3'
const n=v=>+v.toFixed(2)

// Cakram dipotong pita horizontal; tiap pita = potongan lingkaran di antara dua tali busur.
export function bandedDisc(cx,cy,r,bands=4,gap=.16) {
  const g=r*gap,h=(2*r-(bands-1)*g)/bands
  const half=y=>Math.sqrt(Math.max(0,r*r-(y-cy)**2))
  let d=''
  for(let i=0;i<bands;i++){
    const y1=cy-r+i*(h+g),y2=y1+h,a=half(y1),b=half(y2)
    d+=`M${n(cx-a)} ${n(y1)}H${n(cx+a)}A${r} ${r} 0 0 1 ${n(cx+b)} ${n(y2)}H${n(cx-b)}A${r} ${r} 0 0 1 ${n(cx-a)} ${n(y1)}Z`
  }
  return `<path fill="${SUN}" d="${d}"/>`
}

// Bulan sabit = lingkaran besar dikurangi lingkaran yang digeser ke kanan atas.
function moon(cx,cy,R) {
  const x2=cx+R*.45,y2=cy-R*.3,r=R*.86,dx=x2-cx,dy=y2-cy,d=Math.hypot(dx,dy)
  const a=(R*R-r*r+d*d)/(2*d),h=Math.sqrt(R*R-a*a),px=cx+a*dx/d,py=cy+a*dy/d
  const p1=[px+h*dy/d,py-h*dx/d],p2=[px-h*dy/d,py+h*dx/d]
  return `<path fill="${MOON}" d="M${n(p1[0])} ${n(p1[1])}A${R} ${R} 0 1 0 ${n(p2[0])} ${n(p2[1])}A${n(r)} ${n(r)} 0 0 1 ${n(p1[0])} ${n(p1[1])}Z"/>`
}

const cloud=(x,y,fill)=>`<g fill="${fill}" transform="translate(${x} ${y})"><rect x="0" y="22" width="70" height="26" rx="13"/><circle cx="23" cy="24" r="16"/><circle cx="45" cy="19" r="19"/></g>`

export function art(hour) {
  const {theme}=themeFor(hour)
  if (theme==='neutral') return ''
  const night=hour.isDay===0,clear=hour.code===0
  let body
  if (theme==='fog') body=`<path stroke="${FOG}" stroke-width="7" stroke-linecap="round" fill="none" d="M18 30h62M32 46h62M14 62h56M38 78h48"/>`
  else if (theme==='dusk') body=bandedDisc(56,49,26)+'<path stroke="#823e20" stroke-width="5" stroke-linecap="round" d="M13 53h86M23 66h66M37 79h38"/>'
  else if (clear) body=night?moon(56,48,30):bandedDisc(56,48,31)
  else {
    const sky=hour.code<=2?(night?moon(80,29,20):bandedDisc(74,32,21)):''
    const rain=theme==='rain'||theme==='storm'
    const front=theme==='storm'?STORM:rain?WET:CLOUD
    body=sky
      +(hour.code===3||rain?cloud(34,rain?2:10,BACK):'')
      +cloud(18,rain?14:26,front)
      +(rain?`<path stroke="${RAIN}" stroke-width="5" stroke-linecap="round" d="M36 70l-5 11M56 70l-5 11M76 70l-5 11"/>`:'')
      +(theme==='storm'?`<path fill="${SUN}" d="M58 50h15l-9 14h10L48 92l7-20H45Z"/>`:'')
  }
  return `<svg aria-hidden="true" viewBox="0 0 112 96" class="weather-art">${body}</svg>`
}
