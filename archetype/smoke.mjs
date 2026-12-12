// After Wrangler dry-run. Miniflare uses an isolated, ephemeral D1 database.
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {provision} from './worker.mjs'
import {record} from './replay.mjs'
import assert from 'node:assert/strict'
import {concurrent} from './concurrency.mjs'
const {Miniflare,convertV4MiniflareOptions}=createRequire(import.meta.url)('miniflare')
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:'.wrangler/check/worker.js',
  compatibilityDate:'2026-11-01',d1Databases:['DB']}))
try{
  const db=await mf.getD1Database('DB')
  const schema=readFileSync('schema.sql','utf8')
  for(const stmt of schema.replace(/^--.*$/gm,'').trim().split(/;\s*\n(?=CREATE |INSERT INTO |DROP |ALTER |UPDATE )/)) await db.prepare(stmt).run()
  const token=await provision(db,'local')
  async function call(path,data,auth=true){
    const r=await mf.dispatchFetch('https://localhost/'+path,{
      method:data?'POST':'GET',body:JSON.stringify(data),
      headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID(),
        ...(auth?{Authorization:'Bearer '+token}:{})}})
    const body=await r.json()
    assert.equal(r.status,200,path+' '+JSON.stringify(body))
    return body
  }
  assert.equal((await call('odds',undefined,false)).base.magician,5)
  const {seq,event}=await call('odds')
  const receipt=await call('draw',{seq,event})
  assert.equal(receipt.tickets,19)
  await call('face',{hero:receipt.hero,face:'F'})
  assert.equal((await call('me')).heroes[receipt.hero],'F')
  const config={team:['hermit','traveler','merchant'],mode:1,tier:1}
  const {seed}=await call('start',config)
  const log=record({...config,seed})
  const result=await call('finish',{...config,seed,log})
  assert.equal(result.clear,log.at(-1)[1][0]===1)
  console.log('Local Worker + D1 OK',result)
  await concurrent(mf,await provision(db,'parallel'),await provision(db,'competing'))
}finally{await mf.dispose()}
