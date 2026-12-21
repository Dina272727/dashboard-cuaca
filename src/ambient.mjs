export function themeFor(hour) {
  const code=hour?.code
  const dark=hour?.isDay===0
  if (code==null) return {theme:'neutral',label:'Data terbatas'}
  if (code>=95) return {theme:'storm',label:'Hujan petir'}
  if (code>=51) return {theme:'rain',label:code<60?'Gerimis':code>=80?'Hujan lokal':'Hujan'}
  if (code>=45) return {theme:'fog',label:'Berkabut'}
  return {theme:dark?'night':code>=3?'cloudy':'day',label:['Cerah','Cerah berawan','Berawan','Mendung'][code] || 'Berawan'}
}

// Original vector icons share one cloud silhouette at both sizes.
export function art(hour) {
  const {theme}=themeFor(hour)
  if (theme==='neutral') return ''
  const night=hour.isDay===0
  const rain=['rain','storm'].includes(theme)
  const clear=hour.code===0
  const light=night
    ? '<path fill="#ffe39b" d="M43 5a28 28 0 1 0 31 36A29 29 0 0 1 43 5Z"/><path fill="#fff" d="m69 6 3 8 8 3-8 3-3 8-3-8-8-3 8-3Z"/>'
    : '<circle cx="43" cy="37" r="26" fill="#ffb432"/><circle cx="41" cy="34" r="23" fill="#ffcd53"/><path stroke="#ffb437" stroke-linecap="round" stroke-width="5" d="M43 3v3M43 68v3M9 37h3M74 37h3M19 13l3 3M64 58l3 3M19 61l3-3M64 16l3-3"/>'
  return `<svg aria-hidden="true" viewBox="0 0 112 96" class="weather-art">
    <g transform="translate(${clear?'13 10':'0 0'})">${hour.code<=3?light:''}</g>
    ${clear?'':`<g transform="translate(0 ${rain?-9:0})"><path fill="${rain?'#abc6df':'#d5e7f5'}" d="M32 83a17 17 0 0 1 0-34 28 28 0 0 1 55 2 16 16 0 0 1 0 32Z"/><path fill="${rain?'#e4eff9':'#fff'}" d="M31 78a15 15 0 0 1 2-30 26 26 0 0 1 51 0 15 15 0 0 1 1 30Z"/></g>`}
    ${rain?'<path stroke="#279be1" stroke-linecap="round" stroke-width="5" d="M36 79l-5 9M57 79l-6 12M78 79l-5 9"/>':''}
    ${theme==='storm'?'<path fill="#ffb325" d="M57 55h14L58 71h11L44 95l9-20H43Z"/>':''}
    ${theme==='fog'?'<path stroke="#8daec2" stroke-width="4" stroke-linecap="round" d="M15 68h64M34 79h69M13 90h54"/>':''}
  </svg>`
}
