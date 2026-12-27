import {check,replay,validate,version,previousVersion,defaultTeam} from './replay.mjs'
import {odds,prize,roll100} from './pool.mjs'

const json=JSON.stringify
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
async function digest(token){
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))))
}
// Trusted identity adapter only. Never accept a user-selected uid from HTTP.
export async function provision(db,uid){
  const token=hex(crypto.getRandomValues(new Uint8Array(32)))
  const heroes=Object.fromEntries(['hermit',...defaultTeam].map(id=>[id,'M']))
  await db.prepare('INSERT INTO accounts(uid,heroes) VALUES(?,?) ON CONFLICT(uid) DO NOTHING').bind(uid,json(heroes)).run()
  await db.prepare('INSERT INTO sessions VALUES(?,?,?)').bind(await digest(token),uid,Date.now()+3600000).run()
  return token
}
async function payload(req){
  check(req.headers.get('Content-Type')?.split(';')[0]==='application/json'&&req.body)
  const reader=req.body.getReader(),decoder=new TextDecoder()
  let size=0,str=''
  while(true){
    const {done,value}=await reader.read()
    if(done) break
    size+=value.length
    check(size<=16384,413)
    str+=decoder.decode(value,{stream:true})
  }
  let body
  try{body=JSON.parse(str+decoder.decode())}catch{check(false)}
  check(body&&typeof body==='object'&&!Array.isArray(body))
  return body
}
function afterPity(row){
  const rule=JSON.parse(row.snapshot).pityRule
  // Original demo receipts predate the structured pity rule.
  return row.hero===(rule?.target??'magician') ? (rule?.resetTo??0) : row.pity+1
}
async function history(sql,uid,params){
  for(const key of params.keys()) check(['limit','before'].includes(key))
  function number(key,fallback){
    const values=params.getAll(key)
    if(!values.length) return fallback
    check(values.length===1&&/^[1-9]\d*$/.test(values[0])&&Number.isSafeInteger(+values[0]))
    return +values[0]
  }
  const limit=number('limit',20),before=number('before',Number.MAX_SAFE_INTEGER)
  check(limit<=50)
  // Bound the ordered index scan before aggregating the page into one D1 result.
  const page=await sql(`SELECT json_group_array(json_object(
    'event',event,'seq',seq,'at',at_ms,'hero',hero,'duplicate',duplicate,
    'snapshot',snapshot,'pity',pity,'tickets',tickets)) AS rows_json
    FROM (SELECT event,seq,at_ms,hero,duplicate,snapshot,pity,tickets FROM draws
          WHERE uid=? AND seq<? ORDER BY seq DESC LIMIT ?)`,uid,before,limit+1).first()
  const rows=JSON.parse(page.rows_json)
  const items=rows.slice(0,limit).map(row=>({
    event:row.event,seq:row.seq,at:row.at,hero:row.hero,duplicate:!!row.duplicate,
    probabilities:JSON.parse(row.snapshot).current,
    pity:{before:row.pity,after:afterPity(row)},
    tickets:{before:row.tickets,after:row.tickets-1}
  }))
  return {items,nextBefore:rows.length>limit?items.at(-1).seq:null}
}
export async function expireRuns(db,uid){
  const now=Date.now()
  const filter=uid===undefined
    ? 'rowid IN (SELECT rowid FROM runs WHERE finished IS NULL AND expires<=? ORDER BY expires LIMIT 1000)'
    : 'uid=? AND finished IS NULL AND expires<=?'
  return db.prepare('UPDATE runs SET finished=expires,clear=0 WHERE '+filter)
    .bind(...(uid===undefined?[now]:[uid,now])).run()
}
async function route(req,db){
  const path=req.method+' '+new URL(req.url).pathname
  const auth=req.headers.get('authorization')
  if(path==='GET /odds'&&!auth) return odds()
  check(/^Bearer [a-f0-9]{64}$/.test(auth),401)
  const sql=(query,...args)=>db.prepare(query).bind(...args)
  const a=await sql('SELECT a.* FROM accounts a JOIN sessions s ON a.uid=s.uid WHERE s.hash=? AND s.expires>?',
    await digest(auth.slice(7)),Date.now()).first()
  check(a,401)
  const {uid,seq,tickets,pity}=a,heroes=JSON.parse(a.heroes)
  if(path==='GET /odds') return odds(a)
  if(path==='GET /draws') return history(sql,uid,new URL(req.url).searchParams)
  if(path==='GET /me'||path==='POST /finish') await expireRuns(db,uid)
  if(path==='GET /me') return {uid,heroes,collection:JSON.parse(a.collection),tickets,pity,defaultTeam}
  check(req.method==='POST',404)
  const b=await payload(req), now=Date.now()
  if(path==='POST /face'){
    check(typeof b.hero==='string'&&['M','F'].includes(b.face))
    check(Object.hasOwn(heroes,b.hero),409)
    await sql('UPDATE accounts SET heroes=json_replace(heroes,?,?) WHERE uid=?','$.'+b.hero,b.face,uid).run()
    return {face:b.face}
  }
  if(path==='POST /draw'){
    const key=req.headers.get('Idempotency-Key')
    check(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key))
    const prior=()=>sql('SELECT * FROM draws WHERE uid=? AND idem=?',uid,key).first()
    function receipt(row){
      check(row.seq===b.seq&&row.event===b.event,409)
      return {event:row.event,seq:row.seq,hero:row.hero,duplicate:!!row.duplicate,
        tickets:row.tickets-1,pity:afterPity(row),at:row.at_ms}
    }
    const old=await prior()
    if(old) return receipt(old)
    const quote=odds(a,now), {event,end}=quote
    check(b.event===event&&seq===b.seq&&tickets>0,409)
    check(now-a.last_ms>=1000,429)
    const roll=roll100(),hero=prize(roll,pity)
    const row={uid,idem:key,seq,event,at_ms:now,end_ms:end,snapshot:json(quote),roll,hero,
      pity,tickets,duplicate:Number(Object.hasOwn(heroes,hero))}
    try{
      await sql('INSERT INTO draws(uid,idem,seq,event,at_ms,end_ms,snapshot,roll,hero,pity,tickets,duplicate) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        ...Object.values(row)).run()
    }catch(err){
      const retry=await prior()
      if(retry) return receipt(retry)
      if(/UNIQUE|stale draw/.test(err.message)) check(false,409)
      throw err
    }
    return receipt(row)
  }
  check(['POST /start','POST /finish'].includes(path),404)
  if(path==='POST /start'){
    if(b.team===undefined) b.team=defaultTeam
    if(b.mode===undefined) b.mode=1
  }
  validate(b)
  const missingHeroes=b.team.filter(id=>!Object.hasOwn(heroes,id))
  if(path==='POST /start'&&missingHeroes.length){
    return {error:409,missingHeroes}
  }
  check(!missingHeroes.length,409)
  const team=json(b.team)
  if(path==='POST /start'){
    const seed=crypto.getRandomValues(new Uint32Array(1))[0],expires=now+7200000
    try{
      await sql('INSERT INTO runs(uid,seed,version,team,mode,tier,expires,started) VALUES(?,?,?,?,?,?,?,?)',
        uid,seed,version,team,b.mode,b.tier,expires,now).run()
    }catch(err){
      if(/start limit/.test(err.message)) check(false,429)
      if(/seed collision|UNIQUE/.test(err.message)) check(false,409)
      throw err
    }
    return {seed,version,expires,team:b.team,mode:b.mode,tier:b.tier}
  }
  check(Object.keys(b).length===5&&Number.isInteger(b.seed)&&Array.isArray(b.log))
  const where=`uid=? AND seed=? AND team=? AND mode=? AND tier=? AND finished IS NULL AND expires>?
    AND (version=? OR (version=? AND EXISTS
      (SELECT 1 FROM legacy_runs l WHERE l.uid=runs.uid AND l.seed=runs.seed)))`
  const args=at=>[uid,b.seed,team,b.mode,b.tier,at,version,previousVersion]
  const run=await sql('SELECT version FROM runs WHERE '+where,...args(now)).first()
  check(run,409)
  const result=replay(b,b.log,run.version)
  const at=Date.now()
  const out=await sql('UPDATE runs SET log=?,clear=?,finished=? WHERE '+where,
    json(b.log),Number(result.clear),at,...args(at)).run()
  check(out.meta.changes===1,409)
  return result
}
export default {
  async scheduled(_event,env){await expireRuns(env.DB)},
  async fetch(req,env){
    const headers={'Cache-Control':'no-store'}
    try{
      const body=await route(req,env.DB)
      return Response.json(body,{headers,status:body.error??200})
    }
    catch(e){
      const status=[400,401,404,409,413,429].includes(e.status)?e.status:500
      return Response.json({error:status},{status,headers})
    }
  }
}
