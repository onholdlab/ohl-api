import engine from './engine.js'
import content from './content.json' with {type:'json'}

import flags from './play-flags.json' with {type:'json'}
import oldEngine from './previous/engine.js'
import oldContent from './previous/content.json' with {type:'json'}

// SHA-256(engine.js || content.json || play-flags.json), checked against raw files in CI.
export const version='19916941a7110e55d4111f4929a904a3d854227b15f2dda67f25f943db54d32c'
export const previousVersion='930ad101-1db645df'
export const ids=content.chars.map(c=>c.id)
const current=engine.create({...content,rules:{...content.rules,...flags}})
const previous=oldEngine.create(oldContent)
export const defaultTeam=current.defaultTeam().map(i=>ids[i])
export function check(ok,status=400){
  if(!ok) throw Object.assign(new Error('invalid request'),{status})
}
export function validate({team,mode,tier}){
  check(Array.isArray(team)&&team.length===3&&new Set(team).size===3&&team.every(id=>ids.includes(id)))
  check([0,1].includes(mode)&&Number.isInteger(tier)&&tier>=1&&tier<=8)
}
function run(cfg,log,writing,revision=version){
  check(revision===version||revision===previousVersion,409)
  const game=revision===version?current:previous, {V}=game
  validate(cfg)
  check(Number.isInteger(cfg.seed)&&cfg.seed>=0&&cfg.seed<=0xffffffff)
  check(Array.isArray(log)&&log.length<=1024)
  const s=game.makeState(), moves=[]
  let cursor=0
  function choose(kind,allowed){
    if(writing) log.push([kind,allowed[0]])
    const pair=log[cursor++]
    check(Array.isArray(pair)&&pair.length===2&&pair[0]===kind&&allowed.includes(pair[1]))
    return pair[1]
  }
  const team=cfg.team.map(id=>game.chars.findIndex(c=>c.id===id))
  check(!team.includes(-1))
  const clear=game.runGame(s,{...cfg,team},{
    choosePlay(state){
      moves.length=game.legalPlays(state,moves)
      return choose('play',moves)
    },
    pick(_,kind,options){return choose(kind,options.map((_,i)=>i))},
    spendEnd(){return choose('spend',[0,1])},
    spendAct(state){
      const v=state.v, allowed=[]
      if(v[V.BL_COUNT]>0&&(v[V.LIGHT]>0||v[V.FREE]>0)) allowed.push(0,1)
      if(v[V.LIGHT]>=game.R.pushCost){
        for(let j=0;j<3;j++) for(const dir of [1,-1]){
          if(game.canPush(state,j,dir)) allowed.push(2+2*j+Number(dir<0))
        }
      }
      return choose('spendAct',[...allowed,-1])
    },
    draft(state,offer){
      const draw=state.draw.subarray(0,state.v[V.DRAW_LEN])
      const discard=state.disc.subarray(0,state.v[V.DISC_LEN])
      return choose('draft',[-1,...offer,...[...draw,...discard].map(id=>-2-id)])
    }
  })
  const result=['result',[s.v[V.STATUS],s.v[V.TURN],s.v[V.BL_COUNT]]]
  if(writing) log.push(result)
  check(cursor+1===log.length&&JSON.stringify(log[cursor])===JSON.stringify(result))
  return {clear,turn:s.v[V.TURN],blank:s.v[V.BL_COUNT]}
}
export function record(cfg){
  const log=[]
  run(cfg,log,true)
  return log
}
export function replay(cfg,log,revision=version){return run(cfg,log,false,revision)}
