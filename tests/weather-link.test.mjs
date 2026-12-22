import {test} from 'node:test'
import assert from 'node:assert/strict'
import {pointAt,readWeatherLink,weatherLink} from '../src/weather-link.mjs'

const known=[{id:'makassar',name:'Makassar',lat:-5.15,lon:119.43}]
const layers={tempC:[],rainMm:[]}
const view={scope:10,layer:'rainMm',atUtc:Date.UTC(2026,11,22,3)}
const base='https://example.test/dashboard/'

test('tautan membuka kota, cakupan, lapisan dan jam absolut yang sama',()=>{
  const url=weatherLink(base,known[0],view,known)
  assert.deepEqual(readWeatherLink(url,known,layers),{...view,place:known[0]})
  assert.equal(new URL(url).hash,'#jelajah')
})
test('koordinat titik hanya tercantum atas pilihan eksplisit',()=>{
  const point=pointAt(-6.91751,107.61914)
  assert.equal(new URL(weatherLink(base,point,view,known)).searchParams.has('titik'),false)
  assert.deepEqual(readWeatherLink(weatherLink(base,point,view,known,true),known,layers).place,
    {...point,name:'Titik dibagikan'})
})
test('tautan tidak menerima koordinat kosong, wilayah asing, waktu parsial atau lapisan tidak dikenal',()=>{
  for(const params of ['titik=,110','titik=9,105','titik=-6,1000','titik=NaN,110']){
    const v=readWeatherLink(base+'?'+params+'&jam=2026-12-22T03:30:00Z&lapisan=constructor',known,layers)
    assert.equal(v.place,null)
    assert.equal(v.atUtc,null)
    assert.equal(v.layer,'tempC')
  }
})
