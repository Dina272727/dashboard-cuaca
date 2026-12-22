import test from 'node:test'
import assert from 'node:assert/strict'
import {mergeHours,createLoader,latestOnly,selectHour,rainAhead} from '../src/data.mjs'
const place={id:'bdg',lat:-6.9,lon:107.6}
const weather={latitude:-7,longitude:107.5,hourly:{time:[3600,7200],temperature_2m:[0,null]}}
const air={latitude:-7.1,longitude:107.3,hourly:{time:[7200,3600],pm2_5:[10,0]}}
test('join UTC dan grid berbeda, nol berbeda dengan kosong',()=>{
 const rows=mergeHours(place,weather,air,1)
 assert.equal(selectHour(rows,'bdg',3600000).tempC,0)
 assert.equal(rows[0].pm25,0)
 assert.equal(rows[1].tempC,null)
 assert.equal(rows[1].pm25,10)
 assert.equal(rows[0].gridLat,-7)
 assert.equal(rows[0].airGridLat,-7.1)
 assert.equal(selectHour(rows,'lain',3600000),null)
 assert.deepEqual(mergeHours(place,null,null,1),[])
})
test('kegagalan parsial, percobaan ulang dan cache per sumber',async()=>{
 let n=0
 const load=createLoader(async url=>{
   n++
   if(url.includes('air-quality') && n<=2) throw Error()
   return {ok:true,json:async()=>url.includes('air-quality')?air:weather}
 })
 const rows=await load([place])
 assert.equal(rows[0].tempC,0)
 assert.equal(rows[0].pm25,null)
 assert.equal((await load([place]))[0].pm25,0)
 await load([place])
 assert.equal(n,3)
})
test('respons lama tidak boleh mengganti kota terbaru',async()=>{
 const run=latestOnly()
 let resolve
 const slow=run(new Promise(r=>resolve=r))
 assert.equal(await run(Promise.resolve('Surabaya')),'Surabaya')
 resolve('Bandung')
 assert.equal(await slow,undefined)
})
test('prakiraan rute memakai sel terdekat dengan cache terpisah dari prakiraan darat',async()=>{
 const requests=[]
 const load=createLoader(async url=>{
   requests.push(new URL(url).searchParams.get('cell_selection'))
   return {ok:true,json:async()=>weather}
 })
 await load([place],{air:false})
 await load([place],{air:false,cellSelection:'nearest'})
 await load([place],{air:false,cellSelection:'nearest'})
 assert.deepEqual(requests,[null,'nearest'])
})
test('rainAhead: hujan jam T diambil dari baris T+1 jam (Open-Meteo = jam sebelumnya)',()=>{
 const H=3600000
 const rows=[{placeId:'a',validUtc:H,rainPct:10,rainMm:0,tempC:20},{placeId:'b',validUtc:2*H,rainPct:90,rainMm:5},
  {placeId:'a',validUtc:2*H,rainPct:40,rainMm:1.2,tempC:21}]
 const out=rainAhead(rows)
 assert.deepEqual([out[0].rainPct,out[0].rainMm,out[0].tempC],[40,1.2,20])
 assert.equal(out[2].rainPct,null)
 assert.equal(out[1].rainPct,null)
 assert.equal(rows[0].rainPct,10)
})
