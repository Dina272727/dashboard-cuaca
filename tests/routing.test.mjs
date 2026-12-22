import test from 'node:test'
import assert from 'node:assert/strict'
import {decodeRouteShape,normalizeDrivingRoute,fetchDrivingRoute} from '../src/routing.mjs'

const origin={id:'a',name:'Pelabuhan Ketapang',lat:-8.142,lon:114.400,zone:'Asia/Jakarta'}
const middle={lat:-8.148,lon:114.429}
const destination={id:'b',name:'Pelabuhan Gilimanuk',lat:-8.161,lon:114.437,zone:'Asia/Makassar'}
function encode(points) {
  const previous=[0,0]
  let out=''
  for(const point of points){
    for(const [i,key] of ['lat','lon'].entries()){
      const coordinate=Math.round(point[key]*1e6)
      const delta=coordinate-previous[i]
      previous[i]=coordinate
      let v=delta<0?-2*delta-1:2*delta
      while(v>=32){
        out+=String.fromCharCode(v%32+95)
        v=Math.floor(v/32)
      }
      out+=String.fromCharCode(v+63)
    }
  }
  return out
}
const shape=encode([origin,middle,destination])
const result = () => ({
  trip:{
    status:0,units:'kilometers',summary:{time:1200,length:5.6,has_ferry:true},
    legs:[{shape,maneuvers:[
      {begin_shape_index:0,end_shape_index:1,time:900},
      {begin_shape_index:1,end_shape_index:2,time:300,street_names:['Jalan Pelabuhan']}
    ]}]
  }
})
test('menangani polyline6 yang memiliki pergeseran lintang negatif',()=>{
  assert.deepEqual(decodeRouteShape(shape),[
    {lat:origin.lat,lon:origin.lon},middle,{lat:destination.lat,lon:destination.lon}
  ])
  assert.throws(()=>decodeRouteShape(shape.slice(0,-1)),/geometri/i)
})
test('menggunakan waktu manuver untuk titik sampel, mempertahankan feri dan zona tujuan',()=>{
  const route=normalizeDrivingRoute(result(),origin,destination)
  assert.equal(route.hasFerry,true)
  assert.equal(route.source.provider,'valhalla')
  assert.deepEqual(route.points.map(p=>p.cumDurationS),[0,900,1200])
  assert.equal(route.points.at(-1).cumDistanceM,5600)
  assert.equal(route.destination.zone,'Asia/Makassar')
})
test('menolak lokasi yang tidak dapat ditautkan ke jalan dalam jarak wajar',()=>{
  assert.throws(()=>normalizeDrivingRoute(result(),{...origin,lon:115},destination),/terlalu jauh/)
})
test('membedakan batas jarak layanan dari hasil rute',async()=>{
  await assert.rejects(fetchDrivingRoute(origin,destination,{request:async url=>{
    const payload=JSON.parse(new URL(url).searchParams.get('json'))
    assert.equal(payload.costing_options.auto.use_ferry,1)
    assert.equal(payload.locations.length,2)
    return {ok:false,status:400,json:async()=>({error_code:154})}
  }}),/batas jarak/)
})
