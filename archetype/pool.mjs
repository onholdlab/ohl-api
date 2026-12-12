const base={magician:5,gatekeeper:45,messenger:50}
const pityRule={misses:9,target:'magician',resetTo:0}
const guaranteed=Object.fromEntries(Object.keys(base).map(id=>[id,id===pityRule.target?100:0]))
const names={magician:'魔術師',gatekeeper:'守門人',messenger:'信使'}
const weights=pity=>pity===pityRule.misses?guaranteed:base
const utcTime=ms=>new Date(ms).toISOString()
const taiwanTime=ms=>utcTime(ms+8*3600000).replace('Z','+08:00')
export function odds(account,now=Date.now()){
  const d=new Date(now),y=d.getUTCFullYear(),m=d.getUTCMonth()
  const start=Date.UTC(y,m,1),end=Date.UTC(y,m+1,1)
  const event='demo-v1-'+d.toISOString().slice(0,7)
  return {event,start,end,base,guaranteed,seq:account?.seq,pity:account?.pity,
    utc:{start:utcTime(start),end:utcTime(end)},
    taiwan:{start:taiwanTime(start),end:taiwanTime(end)},
    current:account ? weights(account.pity) : undefined,
    names,pityRule,
    rules:`單抽一票。數字為百分比。連${pityRule.misses}抽未得${names[pityRule.target]}，下抽必得，抽中重置為${pityRule.resetTo}。重複角色記入收藏，不改外觀。`,
    warning:'此為機會中獎商品，消費者購買或參與活動不代表即可獲得特定商品'}
}
export function prize(roll,pity){
  for(const [id,weight] of Object.entries(weights(pity))){
    if(roll<weight) return id
    roll-=weight
  }
  throw new Error('invalid roll')
}
export function roll100(){
  const buf=new Uint8Array(1)
  do{crypto.getRandomValues(buf)}while(buf[0]>=200)
  return buf[0]%100
}
