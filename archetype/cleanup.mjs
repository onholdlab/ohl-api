import {pathToFileURL} from 'node:url'

export async function cleanup(args,query){
  if(args.length>1 || (args.length && !['--dry-run','--apply'].includes(args[0])))
    throw new Error('Usage: node cleanup.mjs [--dry-run | --apply]')
  const apply=args[0]==='--apply'
  const sql=apply
    ? 'DELETE FROM draws WHERE rowid IN (SELECT draw_id FROM expired_draws LIMIT 1000)'
    : 'SELECT COUNT(*) AS eligible FROM expired_draws'
  const result=await query(sql)
  const count=apply?result.meta?.changes:result.results?.[0]?.eligible
  if(!Number.isSafeInteger(count)||count<0) throw new Error('Invalid D1 count')
  return count
}

async function d1Query(sql){
  const {CLOUDFLARE_ACCOUNT_ID:account,D1_DATABASE_ID:db,CLOUDFLARE_API_TOKEN:token}=process.env
  if(!account||!db||!token||!/^[a-f0-9]{32}$/i.test(account)||
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(db))
    throw new Error('Missing or invalid D1 configuration')
  const url=`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${db}/query`
  const res=await fetch(url,{method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({sql})})
  if(!res.ok) throw new Error('D1 HTTP '+res.status)
  const body=await res.json()
  if(!body.success||body.result?.length!==1||!body.result[0].success)
    throw new Error('D1 query failed')
  return body.result[0]
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  console.log(await cleanup(process.argv.slice(2),d1Query))
}
