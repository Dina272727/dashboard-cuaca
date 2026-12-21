import test from 'node:test'
import assert from 'node:assert/strict'
import {local,frameAt,dayHours} from '../src/time.mjs'
const t=Date.UTC(2026,11,21,16)
test('satu waktu di tiga zona',()=>{
 assert.equal(local(t,'Asia/Jakarta'),'2026-12-21T23')
 assert.equal(local(t,'Asia/Makassar'),'2026-12-22T00')
 assert.equal(local(t,'Asia/Jayapura'),'2026-12-22T01')
 const rows=[{validUtc:t},{validUtc:t-3600000}]
 assert.equal(frameAt(rows,{atUtc:t}).length,1)
 assert.equal(dayHours(t,'Asia/Jakarta',1).at(0),t+3600000)
})
