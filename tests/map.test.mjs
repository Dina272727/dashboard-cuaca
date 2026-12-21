import test from 'node:test'
import assert from 'node:assert/strict'
import {mapPoints} from '../src/map.mjs'
import {themeFor} from '../src/ambient.mjs'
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
