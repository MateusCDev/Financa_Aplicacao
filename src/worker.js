import { getAsset } from './assets.js'
import { empty, validState, normalize } from './model.js'
const pluggyHost='https://api.pluggy.ai'
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const maxDataBytes=4_000_000
const headers={
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'"
}
const json=(data,status=200)=>Response.json(data,{status,headers:{...headers,'Cache-Control':'private, no-store'}})
class BankError extends Error {}
function bankSettings(env) {
  if(!env.PLUGGY_CLIENT_ID || !env.PLUGGY_CLIENT_SECRET || !env.PLUGGY_ITEMS) return []
  try {
    const items=JSON.parse(env.PLUGGY_ITEMS)
    if(!Array.isArray(items)||!items.length||items.length>12 || items.some(i=>!i||!uuid.test(i.id)||typeof i.person!=='string'||!i.person.trim()||i.person.length>80) || new Set(items.map(i=>i.id)).size!==items.length) return []
    return items
  } catch {return []}
}
async function pluggy(path, apiKey, body) {
  const response=await fetch(pluggyHost+path,{
    method:body?'POST':'GET',
    headers:body?{'Content-Type':'application/json'}:{'X-API-KEY':apiKey},
    body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(12_000)
  })
  if (!response.ok) throw new BankError('A Pluggy respondeu com código '+response.status+'. Verifique a configuração e o consentimento.')
  return response.json()
}
async function bankImport(env, items, from, to) {
  const auth=await pluggy('/auth',null,{clientId:env.PLUGGY_CLIENT_ID,clientSecret:env.PLUGGY_CLIENT_SECRET})
  if(typeof auth.apiKey!=='string'||!auth.apiKey) throw new BankError('A Pluggy não retornou uma chave válida.')
  const result=new Map()
  const pending=[]
  let currencies=0, calls=0
  for(const item of items) {
    const details=await pluggy('/items/'+item.id,auth.apiKey)
    if(details.consentExpiresAt && Date.parse(details.consentExpiresAt)<Date.now()) {
      pending.push(item.person+' · consentimento expirado')
      continue
    }
    if(['LOGIN_ERROR','WAITING_USER_INPUT','WAITING_USER_ACTION','OUTDATED','UPDATING'].includes(details.status)) {
      pending.push(item.person+' · verifique a conexão na Pluggy')
      continue
    }
    const params=new URLSearchParams({itemId:item.id})
    const accounts=await pluggy('/accounts?'+params,auth.apiKey)
    if(!Array.isArray(accounts.results)) throw new BankError('A Pluggy não retornou a lista de contas.')
    if(accounts.totalPages>1) throw new BankError('A conexão retornou contas demais para uma única importação.')
    for(const account of accounts.results) {
      if(!['BANK','CREDIT'].includes(account.type) || !uuid.test(account.id)) continue
      const query=new URLSearchParams({accountId:account.id,dateFrom:from,dateTo:to})
      const seen=new Set()
      let path='/v2/transactions?'+query
      while(path) {
        if(++calls>38 || seen.has(path)) throw new BankError('O período tem muitos lançamentos. Selecione um intervalo menor.')
        seen.add(path)
        const page=await pluggy(path,auth.apiKey)
        if(!Array.isArray(page.results)) throw new BankError('A Pluggy não retornou a lista de lançamentos.')
        for(const tx of page.results) {
          if(tx.status==='PENDING' || tx.accountId!==account.id || !uuid.test(tx.id)) continue
          if((tx.currencyCode??account.currencyCode)!=='BRL') {currencies++;continue}
          if(!['CREDIT','DEBIT'].includes(tx.type) || !Number.isFinite(tx.amount) || !tx.amount) continue
          const description=String(tx.description??'Lançamento bancário').trim().slice(0,250)||'Lançamento bancário'
          const op=tx.operationType
          const bill=(account.type==='CREDIT' && tx.type==='CREDIT' && ['PAGAMENTO','PAGAMENTO_FATURA'].includes(op)) ||
            /^(pagamento (d[ae] )?(fatura|cartao)|pagamento recebido)(\b|$)/.test(normalize(description))
          const refund=tx.type==='CREDIT' && account.type==='CREDIT' && (['ESTORNO','CASHBACK'].includes(op)||/^(estorno|cashback)\b/.test(normalize(description)))
          const entry={
            id:'banco:'+account.id+':'+tx.id,description,date:String(tx.date??'').slice(0,10),
            type:bill?'transferencia':refund?'estorno':tx.type==='DEBIT'?'despesa':'receita',
            category:bill?'Transferências':String(tx.categoryTranslated??tx.category??'Outros').trim().slice(0,250)||'Outros',
            cents:Math.round(Math.abs(tx.amount)*100),
            account:[details.connector?.name,account.name].filter(Boolean).join(' · ').slice(0,180),
            person:item.person.trim(),source:'banco'
          }
          if(entry.date>=from && entry.date<=to && entry.cents>0) result.set(entry.id,entry)
        }
        if (!page.next) {path='';continue}
        const next=new URL(page.next,pluggyHost+path)
        const after=next.searchParams.get('after')
        if(next.origin!==pluggyHost||next.pathname!=='/v2/transactions'||!after) throw new BankError('A Pluggy retornou uma paginação inválida.')
        query.set('after',after)
        path='/v2/transactions?'+query
      }
    }
  }
  return {entries:[...result.values()],pending,currencies}
}
async function readBody(request) {
  if(!request.headers.get('Content-Type')?.startsWith('application/json')) throw new Error('Tipo de conteúdo inválido.')
  if(Number(request.headers.get('Content-Length'))>maxDataBytes || !request.body) throw new Error('Limite de dados excedido.')
  const reader=request.body.getReader()
  const decoder=new TextDecoder()
  let size=0, text=''
  try {
    for (;;) {
      const {value,done}=await reader.read()
      if(done) break
      size+=value.length
      if(size>maxDataBytes) {
        await reader.cancel()
        throw new Error('Limite de dados excedido.')
      }
      text+=decoder.decode(value,{stream:true})
    }
  } finally {reader.releaseLock()}
  return JSON.parse(text+decoder.decode())
}
async function api(request, url, env) {
  const user=request.headers.get('oai-authenticated-user-id')
  if(!user) return json({error:'Entre na sua conta para acessar a sincronização.'},401)
  const {pathname}=url
  const items=bankSettings(env)
  const method=request.method
  if(!['GET','PUT','POST'].includes(method)) return json({error:'Método indisponível.'},405)
  if(method!=='GET' && request.headers.get('Origin')!==url.origin) return json({error:'Origem inválida.'},403)
  if(pathname==='/api/status' && method==='GET') return json({sync:!!env.BUCKET,bank:!!items.length})
  if(pathname==='/api/state') {
    if(!env.BUCKET) return json({error:'Sincronização indisponível.'},503)
    const key='owners/'+encodeURIComponent(user)+'/finance-v1.json'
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
    if(!items.length) return json({error:'Configure a Pluggy antes de importar.'},503)
    let period
    try{period=await readBody(request)}catch{return json({error:'Período inválido.'},400)}
    const {from,to}=period??{}
    const yyyyMmDd=/^\d{4}-\d{2}-\d{2}$/
    if(!yyyyMmDd.test(from) || !yyyyMmDd.test(to) || !Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to)) ||
      from>to || Date.parse(to)-Date.parse(from)>370*86_400_000) return json({error:'Use um intervalo de até 12 meses.'},400)
    try{return json(await bankImport(env,items,from,to))}
    catch(e){return json({error:e instanceof BankError?e.message:'Não foi possível consultar a Pluggy. Tente novamente.'},502)}
  }
  return json({error:'Página indisponível.'},404)
}
export default {
  async fetch(request, env) {
    const url=new URL(request.url)
    if(url.pathname.startsWith('/api/')) {
      try{return await api(request,url,env)}catch{return json({error:'Dados temporariamente indisponíveis.'},503)}
    }
    if(!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405,headers})
    const asset=getAsset(url.pathname)
    if(!asset) return new Response('Página indisponível',{status:404,headers})
    return new Response(request.method==='HEAD'?null:asset.data,{headers:{
      ...headers,'Content-Type':asset.type,'Cache-Control':'private, no-cache',...(url.pathname==='/sw.js'?{'Service-Worker-Allowed':'/'}:{}),...(url.pathname.endsWith('.zip')?{'Content-Disposition':'attachment; filename="Casa_Em_Dia_Codigo.zip"'}:{})
    }})
  }
}
