import {record,replay} from './replay.mjs'
import {cpus} from 'node:os'
console.log(process.version,cpus()[0].model)
for(const mode of [0,1]){
  const cases=[]
  for(let seed=0;cases.length<256;seed++){
    const cfg={seed,team:['hermit','traveler','merchant'],mode,tier:1}
    const log=record(cfg)
    if(log.at(-1)[1][1]===18) cases.push([cfg,log])
  }
  for(let i=0;i<2048;i++) replay(...cases[i%256])
  const times=new Float64Array(20000)
  const cpu=process.cpuUsage()
  for(let i=0;i<times.length;i++){
    const pair=cases[i%256]
    const start=performance.now()
    replay(...pair)
    times[i]=performance.now()-start
  }
  const {user,system}=process.cpuUsage(cpu)
  times.sort()
  console.log({mode,ms:times.reduce((a,b)=>a+b)/times.length,
    p50:times[10000],p95:times[19000],cpuMs:(user+system)/1000/times.length})
}
