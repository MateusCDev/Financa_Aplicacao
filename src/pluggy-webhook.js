import { readRequestBytes } from './request-body.js'

const events=new Set(['item/created','item/updated','item/error'])
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const secretFormat=/^whsec_[a-f0-9]{64}$/i
const textEncoder=new TextEncoder()
const noticeKey=itemId=>'pluggy/notices/v1/'+itemId.toLowerCase()+'.json'
const reply=(status,body)=>({status,body})

async function signatureMatches(body,header,secret) {
  const parts=header?.split(',').map(part=>part.trim())??[]
  const timestamps=parts.filter(part=>part.startsWith('t='))
  const hashes=parts.filter(part=>part.startsWith('v1='))
  if(timestamps.length!==1 || hashes.length!==1) return false
  const timestamp=timestamps[0].slice(2)
  const hex=hashes[0].slice(3)
  if(!/^\d{1,12}$/.test(timestamp) || !/^[0-9a-f]{64}$/.test(hex)) return false
  if(Math.abs(Math.floor(Date.now()/1000)-Number(timestamp))>300) return false
  const prefix=textEncoder.encode(timestamp+'.')
  const signed=new Uint8Array(prefix.length+body.length)
  signed.set(prefix)
  signed.set(body,prefix.length)
  const digest=Uint8Array.from(hex.match(/../g),pair=>parseInt(pair,16))
  const key=await crypto.subtle.importKey('raw',textEncoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify'])
  return crypto.subtle.verify('HMAC',key,digest,signed)
}

async function rememberNotice(bucket,{itemId,eventId,event},receivedAt) {
  const key=noticeKey(itemId)
  for(let attempt=0;attempt<3;attempt++){
    const object=await bucket.get(key)
    const previous=object?await object.json():null
    const recentIds=previous?.recentIds??[]
    if(recentIds.includes(eventId)) return true
    const mostRecent=previous?.receivedAt>receivedAt?previous:{event,receivedAt}
    const next={
      event:mostRecent.event,
      receivedAt:mostRecent.receivedAt,
      recentIds:[...recentIds,eventId].slice(-64)
    }
    const saved=await bucket.put(key,JSON.stringify(next),{
      onlyIf:object?{etagMatches:object.etag}:{etagDoesNotMatch:'*'}
    })
    if(saved) return true
  }
  return false
}

export async function latestBankNotice(env,items) {
  const store=env.WEBHOOK_STORE||env.BUCKET
  if(!store || !secretFormat.test(env.PLUGGY_WEBHOOK_SECRET??'') || !items.length) return null
  const notices=await Promise.all(items.map(async item=>{
    const object=await store.get(noticeKey(item.id))
    return object?{...await object.json(),person:item.person}:null
  }))
  const latest=notices.filter(Boolean).sort((a,b)=>b.receivedAt.localeCompare(a.receivedAt))[0]
  return latest?{event:latest.event,receivedAt:latest.receivedAt,person:latest.person}:null
}

export async function receivePluggyWebhook(request,env) {
  if(request.method!=='POST') return reply(405,{error:'Use POST para enviar notificações.'})
  const store=env.WEBHOOK_STORE||env.BUCKET
  if(!store || !env.PLUGGY_CLIENT_ID || !secretFormat.test(env.PLUGGY_WEBHOOK_SECRET??'')) {
    return reply(503,{error:'Webhook da Pluggy indisponível.'})
  }
  const receivedAt=new Date().toISOString()
  const signature=request.headers.get('X-Pluggy-Signature')
  if(!signature) return reply(401,{error:'Assinatura inválida.'})
  let raw
  try{raw=await readRequestBytes(request,64_000)}
  catch{return reply(400,{error:'Corpo da notificação inválido.'})}
  if(!await signatureMatches(raw,signature,env.PLUGGY_WEBHOOK_SECRET)){
    return reply(401,{error:'Assinatura inválida.'})
  }
  let data
  try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))}
  catch{return reply(400,{error:'JSON inválido.'})}
  if(!data || typeof data.event!=='string') return reply(400,{error:'Evento inválido.'})
  if(data.clientId!=null&&data.clientId!==env.PLUGGY_CLIENT_ID){
    return reply(401,{error:'Notificação de outro aplicativo.'})
  }
  if(!events.has(data.event)) return reply(200,{received:true})
  if(typeof data.itemId!=='string'||!uuid.test(data.itemId)||typeof data.eventId!=='string'||!uuid.test(data.eventId)){
    return reply(400,{error:'Identificador de evento ou conexão inválido.'})
  }
  let timeout
  try {
    const saved=await Promise.race([
      rememberNotice(store,data,receivedAt),
      new Promise(resolve=>{timeout=setTimeout(()=>resolve(false),3_500)})
    ])
    if(saved) return reply(200,{received:true})
    return reply(503,{error:'Registro temporariamente indisponível.'})
  } finally {clearTimeout(timeout)}
}
