import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {replay,version} from '../archetype/replay.mjs'
import engine from '../archetype/engine.js'
import bots from '../archetype/bots.js'
import flags from '../archetype/play-flags.json' with {type:'json'}
import content from '../archetype/content.json' with {type:'json'}

test('bfbbc01 Git blobs and replay digest',()=>{
  const hash=createHash('sha256')
  for(const [file,sha] of Object.entries({
    'engine.js':'55c2b59563dbcaeaa8353607a77ab0d3dddbdcf4',
    'content.json':'ec64972f0ef7428643cfd33025d943c489a5d106',
    'play-flags.json':'7fcbe4fdfed9ec0838b89406fcb965527dda9a4f',
    'bots.js':'0c0ed6dbb33b4ddc1df35bbed4fa052c245cd2a4'
  })){
    const bytes=readFileSync(new URL('../archetype/'+file,import.meta.url))
    assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),sha)
    if(file!=='bots.js') hash.update(bytes)
  }
  assert.equal(version,hash.digest('hex'))
})

test('200 independent rules bot logs including P3 pushes',()=>{
  const source=structuredClone(content)
  Object.assign(source.rules,flags)
  const E=engine.create(source),B=bots.create(E),V=E.V
  let pushes=0
  for(let seed=0;seed<200;seed++){
    const team=E.defaultTeam(),mode=seed%5===0?0:1,tier=1+seed%8
    const bot=B[mode?'6b':4],s=E.makeState(),log=[]
    const wrap=(kind,fn)=>(...args)=>{
      const x=fn(...args)
      log.push([kind??args[1],x])
      if(kind==='spendAct'&&x>=2) pushes++
      return x
    }
    const clear=E.runGame(s,{team,mode,tier,seed},{
      choosePlay:wrap('play',bot.choosePlay),pick:wrap(null,bot.pick),
      spendEnd:wrap('spend',bot.spendEnd),spendAct:wrap('spendAct',bot.spendAct),
      draft:wrap('draft',bot.draft)
    })
    log.push(['result',[s.v[V.STATUS],s.v[V.TURN],s.v[V.BL_COUNT]]])
    const cfg={team:team.map(i=>source.chars[i].id),mode,tier,seed}
    assert.deepEqual(replay(cfg,log),{clear,turn:s.v[V.TURN],blank:s.v[V.BL_COUNT]})
    if(mode){
      const step=log.find(x=>x[0]==='spendAct')
      step[1]=8
      assert.throws(()=>replay(cfg,log))
    }
  }
  assert.ok(pushes>0)
})

test('three different teams replay both modes with preview and push bots across tiers',()=>{
  const source=structuredClone(content)
  Object.assign(source.rules,flags)
  const E=engine.create(source),B=bots.create(E),V=E.V
  let count=0
  for(const team of [[1,2,4],[0,3,5],[5,4,0]]){
    for(const id of ['6b',7]) for(const mode of [0,1]) for(let tier=1;tier<=8;tier++){
      const bot=B[id],s=E.makeState(),log=[],seed=1000+count++
      const wrap=(name,fn)=>(...args)=>{
        const choice=fn(...args)
        log.push([name??args[1],choice])
        return choice
      }
      const clear=E.runGame(s,{team,mode,tier,seed},{
        choosePlay:wrap('play',bot.choosePlay),pick:wrap(null,bot.pick),
        spendEnd:wrap('spend',bot.spendEnd),spendAct:wrap('spendAct',bot.spendAct),
        draft:wrap('draft',bot.draft)
      })
      const turn=s.v[V.TURN],blank=s.v[V.BL_COUNT]
      log.push(['result',[s.v[V.STATUS],turn,blank]])
      const cfg={team:team.map(i=>source.chars[i].id),mode,tier,seed}
      assert.deepEqual(replay(cfg,log),{clear,turn,blank},JSON.stringify({id,...cfg}))
    }
  }
  assert.equal(count,96)
})
