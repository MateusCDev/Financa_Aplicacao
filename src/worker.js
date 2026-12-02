import { getAsset } from './assets.js'
import { empty, validState } from './model.js'
import { readRequestBytes } from './request-body.js'
import { latestBankNotice, receivePluggyWebhook } from './pluggy-webhook.js'
import { BankError, bankAvailable, bankItems, bankImport, createConnectToken, saveConnection } from './pluggy.js'
const maxDataBytes=4_000_000
const headers={
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'self' https://connect.pluggy.ai; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'"
}
const json=(data,status=200)=>Response.json(data,{status,headers:{...headers,'Cache-Control':'private, no-store'}})
async function readBody(request, limit=maxDataBytes) {
  const bytes=await readRequestBytes(request,limit)
  return JSON.parse(new TextDecoder().decode(bytes))
}
async function api(request, url, env) {
  const user=request.headers.get('oai-authenticated-user-id')
  if(!user) return json({error:'Entre na sua conta para acessar a sincronização.'},401)
  const {pathname}=url
  const ownerKey='owners/'+encodeURIComponent(user)
  const method=request.method
  if(!['GET','PUT','POST'].includes(method)) return json({error:'Método indisponível.'},405)
  if(method!=='GET' && request.headers.get('Origin')!==url.origin) return json({error:'Origem inválida.'},403)
  if(pathname==='/api/status' && method==='GET') {
    const items=await bankItems(env,ownerKey)
    const bankNotice=await latestBankNotice(env,items).catch(()=>null)
    return json({sync:!!env.BUCKET,bank:items.length>0,bankCount:items.length,bankConnect:bankAvailable(env)&&!!env.BUCKET,...(bankNotice?{bankNotice}:{})})
  }
  if(pathname==='/api/connect-token' && method==='POST') {
    const contentType=request.headers.get('Content-Type')
    let mode
    if(request.body&&contentType?.toLowerCase().startsWith('application/json')){
      try{mode=(await readBody(request,2_048))?.mode}catch{return json({error:'Modo de conexão inválido.'},400)}
    }
    return json(await createConnectToken(env,ownerKey,mode))
  }
  if(pathname==='/api/bank/connections' && method==='POST') {
    let body
    try{body=await readBody(request,2_048)}catch{return json({error:'Conexão inválida.'},400)}
    return json(await saveConnection(env,ownerKey,body))
  }
  if(pathname==='/api/state') {
    if(!env.BUCKET) return json({error:'Sincronização indisponível.'},503)
    const key=ownerKey+'/finance-v1.json'
    if(method==='GET') {
      const stored=await env.BUCKET.get(key)
      return stored?json({state:await stored.json(),revision:stored.etag}):json({state:empty(),revision:null})
    }
    if(method==='PUT') {
      let body
      try{body=await readBody(request)}catch{return json({error:'Dados inválidos ou acima do limite.'},400)}
      if(!validState(body?.state) || !(body.revision===null || typeof body.revision==='string' && /^[0-9a-f]{32}$/i.test(body.revision))) return json({error:'Dados ou revisão inválidos.'},400)
      const saved=await env.BUCKET.put(key,JSON.stringify(body.state),{
        onlyIf:body.revision?{etagMatches:body.revision}:{etagDoesNotMatch:'*'},
        httpMetadata:{contentType:'application/json'}
      })
      if(!saved) return json({error:'Há uma versão mais recente em outro aparelho.'},409)
      return json({revision:saved.etag})
    }
  }
  if(pathname==='/api/bank/import'&&method==='POST') {
    const items=await bankItems(env,ownerKey)
    if(!items.length) return json({error:'Vincule pelo menos uma conta na Pluggy antes de importar.'},503)
    let period
    try{period=await readBody(request)}catch{return json({error:'Período inválido.'},400)}
    const {from,to}=period??{}
    const yyyyMmDd=/^\d{4}-\d{2}-\d{2}$/
    if(!yyyyMmDd.test(from) || !yyyyMmDd.test(to) || !Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to)) ||
      from>to || Date.parse(to)-Date.parse(from)>370*86_400_000) return json({error:'Use um intervalo de até 12 meses.'},400)
    return json(await bankImport(env,items,from,to))
  }
  return json({error:'Página indisponível.'},404)
}
export default {
  async fetch(request, env) {
    const url=new URL(request.url)
    if(url.pathname.startsWith('/api/')) {
      try{
        if(url.pathname==='/api/webhooks/pluggy'){
          const outcome=await receivePluggyWebhook(request,env)
          return json(outcome.body,outcome.status)
        }
        return await api(request,url,env)
      }
      catch(error){
        if(error instanceof BankError) return json({error:error.message},error.status)
        return json({error:'Dados temporariamente indisponíveis.'},503)
      }
    }
    if(!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405,headers})
    const asset=getAsset(url.pathname)
    if(!asset) return new Response('Página indisponível',{status:404,headers})
    return new Response(request.method==='HEAD'?null:asset.data,{headers:{
      ...headers,...(url.pathname==='/'?{'Referrer-Policy':'strict-origin'}:{}),'Content-Type':asset.type,'Cache-Control':'private, no-cache',...(url.pathname==='/sw.js'?{'Service-Worker-Allowed':'/'}:{}),...(url.pathname.endsWith('.zip')?{'Content-Disposition':'attachment; filename="Casa_Em_Dia_Codigo.zip"'}:{})
    }})
  }
}
