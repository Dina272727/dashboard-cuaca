import test from 'node:test'
import assert from 'node:assert/strict'
import {mapPoints} from '../src/map.mjs'
import {themeFor} from '../src/ambient.mjs'
import {mergeHours} from '../src/data.mjs'
test('senja memakai jam terdekat ke terbenam dan tidak menutupi hujan atau kabut',()=>{
 const rows=mergeHours({id:'x'},{hourly:{time:[3600,7200],weather_code:[1,0],is_day:[1,0]},
   daily:{time:[0],sunset:[4800]}},null,1)
 assert.equal(rows[0].sunsetUtc,4800000)
 assert.equal(themeFor(rows[0]).theme,'dusk')
 assert.equal(themeFor(rows[1]).theme,'night')
 for(const [code,theme] of [[45,'fog'],[61,'rain'],[95,'storm'],[3,'cloudy']])
   assert.equal(themeFor({...rows[0],code}).theme,theme)
})
test('grid sama dan data hilang',()=>{
 const pts=mapPoints([{id:1},{id:2},{id:3}],[1,2].map(placeId=>({placeId,tempC:24,validUtc:7})),{layer:'tempC',atUtc:7})
 assert.deepEqual(pts.map(x=>x.value),[24,24,null])
})
test('siang malam hujan dan kosong',()=>{
 assert.equal(themeFor({code:0,isDay:0}).theme,'night')
 assert.equal(themeFor({code:0,isDay:1}).theme,'day')
 assert.equal(themeFor({code:61,isDay:1}).theme,'rain')
 assert.equal(themeFor({code:null}).theme,'neutral')
})
