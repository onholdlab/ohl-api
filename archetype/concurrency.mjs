import assert from 'node:assert/strict'
import {record} from './replay.mjs'

export async function concurrent(mf,token,second){
  const send=async(path,data,key=crypto.randomUUID())=>{
    const r=await mf.dispatchFetch('https://localhost/'+path,{
      method:data?'POST':'GET',body:JSON.stringify(data),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,'Idempotency-Key':key}})
    return {status:r.status,body:await r.json()}
  }
  const burst=fn=>Promise.all(Array.from({length:12},(_,i)=>fn(i)))
  const {seq,event}=(await send('odds')).body
  const key=crypto.randomUUID()
  const receipts=await burst(()=>send('draw',{event,seq},key))
  assert.equal(receipts[0].status,200)
  for(const r of receipts) assert.deepEqual(r,receipts[0])
  assert.equal((await send('me')).body.tickets,19)
  const original=token
  token=second
  const competing=await burst(()=>send('draw',{event,seq}))
  assert.equal(competing.filter(r=>r.status===200).length,1)
  assert.equal(competing.filter(r=>r.status===409).length,11)
  assert.equal((await send('me')).body.tickets,19)
  assert.equal((await send('draws')).body.items.length,1)
  token=original
  const starts=await burst(()=>send('start',{tier:1}))
  assert.equal(starts.filter(r=>r.status===429).length,7)
  const good=starts.filter(r=>r.status===200)
  assert.equal(good.length,5)
  const finishes=await Promise.all(good.flatMap(({body:{seed,team,tier,mode}})=>{
    const cfg={seed,team,tier,mode},log=record(cfg)
    return [send('finish',{...cfg,log}),send('finish',{...cfg,log})]
  }))
  assert.equal(finishes.filter(r=>r.status===200).length,1)
  assert.equal(finishes.filter(r=>r.status===409).length,9)
  console.log('D1 concurrent draw/start/finish OK')
}
