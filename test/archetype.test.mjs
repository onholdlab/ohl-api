import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import worker,{provision} from '../archetype/worker.mjs'
import {record,replay} from '../archetype/replay.mjs'
import {prize} from '../archetype/pool.mjs'

const cfg={team:['hermit','traveler','merchant'],tier:1,mode:0}
async function setup(t){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(readFileSync(new URL('../archetype/schema.sql',import.meta.url),'utf8'))
  const DB={prepare(sql){
    const s=db.prepare(sql)
    return {bind(...args){return {async first(){return s.get(...args)},async run(){return {meta:s.run(...args)}}}}}
  }}
  const token=await provision(DB,'u')
  async function call(path,data,status=200,key=crypto.randomUUID(),auth=token){
    const req=new Request('https://example.org/'+path,{method:data?'POST':'GET',
      headers:{authorization:'Bearer '+auth,'Idempotency-Key':key,'Content-Type':'application/json'},
      body:JSON.stringify(data)})
    const res=await worker.fetch(req,{DB})
    const body=await res.json()
    assert.equal(res.status,status,JSON.stringify(body))
    return body
  }
  return {call,db}
}
test('concurrent requests settle once, even on recovery',async t=>{
  const {call,db}=await setup(t)
  const quote=await call('odds')
  const key=crypto.randomUUID()
  const draw=()=>call('draw',{event:quote.event,seq:quote.seq},200,key)
  const [a,b]=await Promise.all([draw(),draw()])
  assert.deepEqual(a,b)
  assert.equal(db.prepare('SELECT tickets FROM accounts').get().tickets,19)
  await call('draw',{event:quote.event,seq:quote.seq+1},409,key)
  await call('draw',{event:'expired',seq:quote.seq+1},409)
  const {seed}=await call('start',cfg)
  const body={...cfg,seed,log:record({...cfg,seed})}
  db.exec('UPDATE runs SET expires=0')
  await call('finish',body,409)
})
test('session and cosmetic ownership',async t=>{
  const {call,db}=await setup(t)
  await call('me',undefined,401,undefined,'fake')
  await call('face',{hero:'magician',face:'F'},409)
  await call('face',{hero:'hermit',face:'F'})
  assert.equal((await call('me')).heroes.hermit,'F')
  db.exec('DELETE FROM sessions')
  await call('me',undefined,401)
})
test('pool boundaries, pity, atomic issuance and retention',async t=>{
  assert.deepEqual([0,4,5,49,50,99].map(x=>prize(x,0)),['magician','magician','gatekeeper','gatekeeper','messenger','messenger'])
  const {call,db}=await setup(t)
  db.exec('UPDATE accounts SET pity=9')
  const {seq,event,current}=await call('odds')
  assert.equal(current.magician,100)
  const key=crypto.randomUUID()
  const r=await call('draw',{seq,event},200,key)
  assert.equal(r.hero,'magician')
  assert.deepEqual(await call('draw',{seq,event},200,key),r)
  await call('draw',{seq,event},409)
  await call('draw',{seq:seq+1,event},429)
  let me=await call('me')
  assert.equal(me.tickets,19)
  assert.equal(me.pity,0)
  assert.equal(me.heroes.magician,'M')
  assert.throws(()=>db.exec('UPDATE draws SET seq=42'))
  assert.throws(()=>db.exec('DELETE FROM draws'))
  db.exec('UPDATE accounts SET pity=9,last_ms=0')
  await call('draw',{seq:seq+1,event})
  assert.equal((await call('me')).collection.magician,1)
  db.exec('UPDATE accounts SET tickets=0,last_ms=0')
  await call('draw',{seq:seq+2,event},409)
  assert.equal(db.prepare('SELECT count(*) n FROM draws').get().n,2)
})
test('runs bound to configuration, exact trace and single finish',async t=>{
  const {call}=await setup(t)
  await call('start',{...cfg,team:['hermit','merchant','magician']},409)
  const {seed}=await call('start',cfg)
  const log=record({...cfg,seed})
  const body={...cfg,seed,log}
  await call('finish',{...body,mode:1},409)
  await call('finish',{...body,log:log.slice(1)},400)
  await call('finish',{...body,log:[...log,['play',0]]},400)
  await call('finish',{...body,log:[...log.slice(0,-1),['result',[1,18,99]]]},400)
  const r=await call('finish',body)
  assert.equal(r.clear,log.at(-1)[1][0]===1)
  await call('finish',body,409)
})
test('both modes, wins and losses, illegal moves and drafts',()=>{
  const outcomes=new Set()
  for(let i=0;i<100;i++){
    const c={...cfg,mode:i%2,tier:i%4<2?1:8,seed:i}
    const log=record(c)
    outcomes.add(replay(c,log).clear)
    for(const kind of ['play','draft','spend','edits']){
      const bad=structuredClone(log), step=bad.find(x=>x[0]===kind)
      if(step){step[1]=9999;assert.throws(()=>replay(c,bad))}
    }
  }
  assert.equal(outcomes.size,2)
})

import {odds} from '../archetype/pool.mjs'
test('public odds match every roll and the pity threshold',async()=>{
  const res=await worker.fetch(new Request('https://example.org/odds'),{})
  const q=await res.json()
  assert.equal(res.status,200)
  assert.equal(q.seq,undefined)
  assert.equal(q.pityRule.misses,9)
  for(let n=0;n<=q.pityRule.misses;n++){
    const table=n===q.pityRule.misses?q.guaranteed:q.base
    const counts=Object.fromEntries(Object.keys(table).map(k=>[k,0]))
    for(let i=0;i<100;i++) counts[prize(i,n)]++
    assert.deepEqual(counts,table)
    assert.deepEqual(odds({pity:n}).current,table)
  }
  assert.equal(q.guaranteed[q.pityRule.target],100)
  assert.equal(q.pityRule.resetTo,0)
  for(const k of ['start','end']){
    assert.equal(Date.parse(q.utc[k]),q[k])
    assert.equal(Date.parse(q.taiwan[k]),q[k])
  }
})
test('UTC month boundary is 08:00 Taiwan, including year rollover',()=>{
  const t=Date.UTC(2027,0,1)
  const q=odds(undefined,t-1)
  assert.equal(q.utc.start,'2026-12-01T00:00:00.000Z')
  assert.equal(q.taiwan.end,'2027-01-01T08:00:00.000+08:00')
  assert.equal(odds(undefined,t).taiwan.start,q.taiwan.end)
  assert.notEqual(odds(undefined,t).event,q.event)
})

test('history uses saved odds, balance deltas and stable exclusive pagination',async t=>{
  const {call,db}=await setup(t)
  const {event}=await call('odds')
  async function draw(seq){
    db.exec('UPDATE accounts SET last_ms=0,pity=9')
    return call('draw',{event,seq})
  }
  await draw(1)
  const r=await draw(2)
  const page=await call('draws?limit=1')
  assert.equal(page.nextBefore,2)
  assert.deepEqual(page.items,[{seq:2,event,at:r.at,hero:r.hero,duplicate:true,
    probabilities:{magician:100,gatekeeper:0,messenger:0},
    pity:{before:9,after:0},tickets:{before:19,after:18}}])
  await draw(3)
  const last=await call('draws?before='+page.nextBefore)
  assert.deepEqual(last.items.map(i=>i.seq),[1])
  assert.equal(last.nextBefore,null)
  for(const q of ['limit=0','limit=51','before=-1','before=1.2','limit=2&limit=3'])
    await call('draws?'+q,undefined,400)
})
test('history isolates sessions even with another player cursor or uid',async t=>{
  const {call,db}=await setup(t)
  await call('draw',await call('odds'))
  const other='a'.repeat(64)
  const hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(other))).toString('hex')
  db.exec("INSERT INTO accounts(uid) VALUES('other')")
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash,'other',Date.now()+60000)
  await call('draws',undefined,401,undefined,'bad')
  await call('draws?uid=u',undefined,400,undefined,other)
  assert.deepEqual(await call('draws?before=2',undefined,200,undefined,other),{items:[],nextBefore:null})
  assert.equal((await call('draws')).items.length,1)
})

import {version,previousVersion} from '../archetype/replay.mjs'
import {expireRuns} from '../archetype/worker.mjs'
const starter=['traveler','merchant','gatekeeper']
test('default team, fusion, replacement and rolling limit',async t=>{
  const {call,db}=await setup(t)
  assert.deepEqual((await call('me')).defaultTeam,starter)
  const start=()=>call('start',{tier:1})
  const first=await start()
  assert.equal(first.mode,1)
  assert.equal(first.version,version)
  assert.deepEqual(first.team,starter)
  for(let i=1;i<5;i++) await start()
  await call('start',{tier:1},429)
  assert.equal(db.prepare('SELECT clear FROM runs WHERE seed=?').get(first.seed).clear,0)
  assert.equal(db.prepare('SELECT count(*) n FROM runs WHERE clear=0').get().n,4)
  assert.equal(db.prepare('SELECT count(*) n FROM runs WHERE finished IS NULL').get().n,1)
  db.exec('UPDATE runs SET started=started-61000')
  await start()
})
test('collision does not forfeit active run',async t=>{
  const {call,db}=await setup(t)
  t.mock.method(crypto,'getRandomValues',buf=>buf.fill(123))
  await call('start',cfg)
  await call('start',cfg,409)
  assert.equal(db.prepare('SELECT finished FROM runs').get().finished,null)
})
test('expiry blocks submission and settles inactive users',async t=>{
  const {call,db}=await setup(t)
  const {seed}=await call('start',cfg)
  db.exec('UPDATE runs SET expires=1')
  await call('finish',{...cfg,seed,log:record({...cfg,seed})},409)
  assert.equal(db.prepare('SELECT clear FROM runs').get().clear,0)
  await call('start',cfg)
  db.exec('UPDATE runs SET expires=1 WHERE finished IS NULL')
  await expireRuns({prepare(sql){return {bind(...args){return {run:()=>db.prepare(sql).run(...args)}}}}})
  assert.equal(db.prepare('SELECT count(*) n FROM runs WHERE clear=0').get().n,2)
})
test('only live pre-cutover runs can use legacy replay',async t=>{
  const {call,db}=await setup(t)
  const old=await import('../archetype/previous/engine.js')
  const content=JSON.parse(readFileSync(new URL('../archetype/previous/content.json',import.meta.url)))
  const game=old.default.create(content)
  const seed=71,log=[],s=game.makeState(),moves=[]
  function take(k,x){log.push([k,x]);return x}
  game.runGame(s,{...cfg,team:[0,1,2],seed},{
    choosePlay(s){game.legalPlays(s,moves);return take('play',moves[0])},
    pick(s,k){return take(k,0)},draft(){return take('draft',-1)},spendEnd(){return take('spend',0)}
  })
  log.push(['result',[s.v[game.V.STATUS],s.v[game.V.TURN],s.v[game.V.BL_COUNT]]])
  const insert=db.prepare("INSERT INTO runs(uid,seed,version,team,mode,tier,expires,started) VALUES('u',?,?,?,0,1,?,?)")
  const now=Date.now()
  insert.run(seed,previousVersion,JSON.stringify(cfg.team),now+3600000,now-1000)
  db.exec("INSERT INTO legacy_runs(uid,seed) VALUES('u',71)")
  await call('finish',{...cfg,seed,log})
  insert.run(seed+1,previousVersion,JSON.stringify(cfg.team),now+3600000,now)
  await call('finish',{...cfg,seed:seed+1,log},409)
  await call('start',cfg)
})

test('SQL defaults match the R5 starter lineup',async t=>{
  const {db}=await setup(t)
  db.exec("INSERT INTO accounts(uid) VALUES('direct')")
  const row=db.prepare("SELECT heroes FROM accounts WHERE uid='direct'").get()
  assert.deepEqual(Object.keys(JSON.parse(row.heroes)),starter)
})
test('implicit team explains missing heroes without replacing an active game',async t=>{
  const {db,call}=await setup(t)
  const {seed}=await call('start',cfg)
  const change=db.prepare("UPDATE accounts SET heroes=? WHERE uid='u'")
  change.run(JSON.stringify({hermit:'M',traveler:'M',merchant:'F'}))
  const error=await call('start',{tier:1},409)
  assert.deepEqual(error.missingHeroes,['gatekeeper'])
  change.run(JSON.stringify({merchant:'M'}))
  assert.deepEqual((await call('start',{tier:1},409)).missingHeroes,['traveler','gatekeeper'])
  assert.equal(db.prepare('SELECT seed FROM runs WHERE finished IS NULL').get().seed,seed)
})
