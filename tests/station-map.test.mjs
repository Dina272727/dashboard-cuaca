import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compareStations} from '../src/verification.mjs'

const samples = (stationId,error) => Array.from({length:25},(_,i)=>({
  stationId,validUtc:i*3*3600000,forecastC:25+error,observedC:25
}))
test('bandingkan hanya jam bersama, keluarkan stasiun tanpa data, pertahankan seri',()=>{
  const a=samples('A',1)
  a[0].forecastC=40
  const result=compareStations([...a,...samples('B',-1).slice(1),...samples('C',2)],['A','B','C','D'])
  assert.deepEqual(result.map(r=>[r.id,r.n,r.rank,r.mae]),[['A',24,1,1],['B',24,1,1],['C',24,3,2]])
})
test('tanpa irisan yang cukup atau stasiun kedua, jangan beri peringkat',()=>{
  const a=samples('A',0)
  assert.deepEqual(compareStations(a,['A','B']),[])
  assert.deepEqual(compareStations([...a.slice(1),...samples('B',2).slice(0,24)],['A','B']),[])
})
