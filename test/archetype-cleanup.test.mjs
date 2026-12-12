import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {cleanup} from '../archetype/cleanup.mjs'

function fixture(t){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(readFileSync(new URL('../archetype/schema.sql',import.meta.url),'utf8'))
  const end=Date.UTC(2024,2,1)
  let now=Date.UTC(2024,7,28)
  db.function('unixepoch',()=>Math.floor(now/1000))
  function add(id,until=end){
    db.prepare('INSERT INTO accounts(uid) VALUES(?)').run(id)
    db.prepare("INSERT INTO draws VALUES(?,?,1,'event',?,?,'{}',0,'magician',0,20,0)")
      .run(id,id,end-20*86400000,until)
  }
  const query=async sql=>{
    const stmt=db.prepare(sql)
    if(stmt.columns().length) return {results:stmt.all()}
    return {meta:stmt.run()}
  }
  return {db,add,query,setTime:v=>now=v}
}
test('default and explicit dry-run count only, even with eligible records',async t=>{
  const {db,add,query}=fixture(t)
  add('expired')
  add('later',Date.UTC(2024,3,1))
  for(const args of [[],['--dry-run']]){
    const n=await cleanup(args,sql=>{
      assert.match(sql,/^SELECT COUNT/i)
      return query(sql)
    })
    assert.equal(n,1)
  }
  await assert.rejects(cleanup(['--apply','--dry-run'],query))
  await assert.rejects(cleanup(['--now=2099'],query))
  assert.equal(db.prepare('SELECT count(*) n FROM draws').get().n,2)
})
test('180 days from end across leap year, one ms before, exact, after',async t=>{
  const {db,add,query,setTime}=fixture(t)
  const due=Date.UTC(2024,7,28)
  add('exact')
  add('later',Date.UTC(2024,3,1))
  setTime(due-1)
  assert.equal(await cleanup([],query),0)
  assert.equal(await cleanup(['--apply'],query),0)
  setTime(due)
  assert.equal(await cleanup(['--apply'],query),1)
  assert.equal(db.prepare('SELECT uid FROM draws').get().uid,'later')
  add('older')
  setTime(due+1000)
  assert.equal(await cleanup(['--apply'],query),1)
  assert.equal(await cleanup(['--apply'],query),0)
  assert.equal(db.prepare('SELECT count(*) n FROM accounts').get().n,3)
})
test('one apply is bounded and resumable',async t=>{
  const {add,query}=fixture(t)
  for(let i=0;i<1001;i++) add(String(i))
  assert.equal(await cleanup(['--apply'],query),1000)
  assert.equal(await cleanup([],query),1)
})

test('extensions, immutable floor, freeze and open-ended events protect both delete paths',async t=>{
  const {db,add,query,setTime}=fixture(t)
  add('old')
  db.exec("UPDATE events SET end_ms=end_ms+86400000 WHERE event='event'")
  assert.throws(()=>db.exec('UPDATE events SET end_ms=end_ms-1'))
  assert.equal(await cleanup(['--apply'],query),0)
  assert.throws(()=>db.exec('DELETE FROM draws'))
  setTime(Date.UTC(2024,8,1))
  db.exec('UPDATE events SET frozen=1')
  assert.equal(await cleanup([],query),0)
  assert.throws(()=>db.exec('DELETE FROM draws'))
  db.exec('UPDATE events SET frozen=0')
  assert.equal(await cleanup([],query),1)
  db.exec('UPDATE events SET end_ms=NULL')
  assert.throws(()=>db.exec('UPDATE events SET end_ms=1'))
  assert.equal(await cleanup(['--apply'],query),0)
  assert.throws(()=>db.exec('DELETE FROM draws'))
})
test('monthly demo is perpetual even after the snapshot deadline',async t=>{
  const {db,query,setTime}=fixture(t)
  db.exec("INSERT INTO accounts(uid) VALUES('a')")
  db.exec("INSERT INTO draws VALUES('a','k',1,'demo-v1-2024-02',2000,3000,'{}',0,'magician',0,20,0)")
  setTime(Date.UTC(2030,0,1))
  assert.equal(db.prepare('SELECT end_ms FROM events').get().end_ms,null)
  assert.equal(await cleanup([],query),0)
  assert.throws(()=>db.exec('DELETE FROM draws'))
})

test('event replacement cannot erase a freeze or shorten protection',t=>{
  const {db,add}=fixture(t)
  add('frozen')
  db.exec('UPDATE events SET frozen=1')
  assert.throws(()=>db.exec("INSERT OR REPLACE INTO events VALUES('event',1,0)"))
})
test('cutover preserves only the newest live legacy run and protects historical demo draws',()=>{
  const db=new DatabaseSync(':memory:')
  try{
    const [base,upgrade]=readFileSync(new URL('../archetype/schema.sql',import.meta.url),'utf8').split('-- R5 CUTOVER')
    db.exec(base)
    db.exec("INSERT INTO accounts(uid) VALUES('a'),('b')")
    db.exec("INSERT INTO draws VALUES('a','k',1,'demo-v1-2024-02',2000,3000,'{}',0,'magician',0,20,0)")
    const put=db.prepare("INSERT INTO runs(uid,seed,version,team,mode,tier,expires) VALUES(?,?,'930ad101-1db645df','[]',0,1,?)")
    put.run('a',1,Date.now()+100000)
    put.run('a',2,Date.now()+200000)
    put.run('b',3,Date.now()-10000)
    db.exec(upgrade)
    assert.deepEqual(db.prepare('SELECT seed FROM legacy_runs').all().map(r=>r.seed),[2])
    assert.equal(db.prepare('SELECT count(*) n FROM runs WHERE clear=0').get().n,2)
    assert.equal(db.prepare('SELECT count(*) n FROM expired_draws').get().n,0)
  }finally{db.close()}
})

test('expiry count and batch use an event + deadline range lookup',t=>{
  const {db}=fixture(t)
  for(const sql of ['SELECT COUNT(*) FROM expired_draws','SELECT draw_id FROM expired_draws LIMIT 1000']){
    const plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all().map(r=>r.detail).join('\n')
    assert.match(plan,/SEARCH d USING (?:COVERING )?INDEX draws_event_end .*event=\? AND end_ms</)
    assert.doesNotMatch(plan,/SCAN (?:d|draws)\b/)
  }
})
test('unfreeze audits only committed 1 to 0 transitions',t=>{
  const {db,add}=fixture(t)
  add('u')
  const rows=()=>db.prepare('SELECT * FROM event_unfreeze_audit ORDER BY id').all()
  db.exec('UPDATE events SET frozen=0; UPDATE events SET frozen=1; UPDATE events SET frozen=1')
  assert.equal(rows().length,0)
  db.exec('BEGIN; UPDATE events SET frozen=0; ROLLBACK')
  assert.equal(rows().length,0)
  db.exec('UPDATE events SET frozen=0; UPDATE events SET frozen=0')
  assert.deepEqual({...rows()[0]},{id:1,event:'event',old_frozen:1,new_frozen:0,at_ms:Date.UTC(2024,7,28)})
  db.exec('UPDATE events SET frozen=1; UPDATE events SET frozen=0')
  assert.equal(rows().length,2)
})
