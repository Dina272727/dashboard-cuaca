import test from 'node:test'
import assert from 'node:assert/strict'
import {lattice,sample,frame,windVector,fetchField} from '../src/field.mjs'

const spec={west:105,north:-5,step:1,cols:2,rows:2}
test('grid timur dan selatan, interpolasi bilinear tanpa menebak lokasi di luar cakupan',()=>{
  assert.deepEqual(lattice(spec),[[105,-5],[106,-5],[105,-6],[106,-6]])
  const values=[20,24,26,30]
  assert.equal(sample(spec,values,105.5,-5.5),25)
  assert.equal(sample(spec,values,106,-6),30)
  assert.equal(sample(spec,values,107,-5),null)
  assert.equal(sample(spec,[20,24,null,30],105.5,-5.5),null)
})
test('angin dari utara bergerak ke selatan dan arah yang mengapit utara diinterpolasi sebagai vektor',()=>{
  const [dx,dy]=windVector(0,10)
  assert.equal(Math.abs(dx),0)
  assert.equal(dy,10)
  assert.ok(windVector(350,10)[1]>9)
  assert.ok(windVector(10,10)[1]>9)
  assert.deepEqual(windVector(null,0),[0,0])
  assert.deepEqual(windVector(null,1),[null,null])
})
test('selaraskan jam lewat waktu absolut meski urutannya berbeda dan anggap 0 mm valid',()=>{
  const data=[{hourly:{time:[0,3600],precipitation:[0,1]}},{hourly:{time:[3600,0],precipitation:[1,2]}}]
  assert.deepEqual(frame(data,0,'rainMm').values,[0,2])
  assert.deepEqual(frame(data,7200000,'rainMm').values,[null,null])
})
test('tolak batch yang jumlah atau posisi titiknya keliru',async()=>{
  const bad=async()=>({ok:true,json:async()=>[{},{}]})
  await assert.rejects(fetchField(spec,bad))
  const swapped=async()=>({ok:true,json:async()=>lattice(spec).reverse().map(([longitude,latitude])=>({longitude,latitude,hourly:{time:[0]}}))})
  await assert.rejects(fetchField(spec,swapped))
})
