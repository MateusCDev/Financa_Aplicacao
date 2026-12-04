import { normalize } from './model.js'

const pluggyHost='https://api.pluggy.ai'
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const connectProducts=['ACCOUNTS','TRANSACTIONS','CREDIT_CARDS']

export class BankError extends Error {
  constructor(message, status=502) {
    super(message)
    this.status=status
  }
}
function parseConfiguredItems(env) {
  const raw=typeof env.PLUGGY_ITEMS==='string'?env.PLUGGY_ITEMS.trim():''
  if(!raw) return {items:[],invalid:false}
  const unwrapped=(raw.startsWith("'")&&raw.endsWith("'"))||(raw.startsWith('"')&&raw.endsWith('"'))?raw.slice(1,-1).trim():raw
  let parsed=null
  try {
    const json=JSON.parse(unwrapped)
    if(Array.isArray(json)) parsed=json
    else if(json && typeof json==='object') parsed=[json]
    else if(typeof json==='string') parsed=[json]
  } catch {
    const tokens=unwrapped.split(/[\s,;]+/).map(t=>t.trim()).filter(Boolean)
    if(tokens.length && tokens.every(t=>uuid.test(t))) parsed=tokens
  }
  if(!Array.isArray(parsed)||!parsed.length||parsed.length>12) return {items:[],invalid:true}
  const normalized=[]
  const seen=new Set()
  for(const entry of parsed){
    const id=typeof entry==='string'?entry.trim():typeof entry?.id==='string'?entry.id.trim():''
    const person=typeof entry==='string'?'Casa':typeof entry?.person==='string'&&entry.person.trim()?entry.person.trim():'Casa'
    if(!uuid.test(id)||person.length>80||seen.has(id)) return {items:[],invalid:true}
    seen.add(id)
    normalized.push({id,person})
  }
  return {items:normalized,invalid:false}
}
function configuredItems(env) {
  return parseConfiguredItems(env).items
}
export function hasInvalidConfiguredItems(env) {
  return parseConfiguredItems(env).invalid
}
async function pluggy(path, apiKey, body) {
  let response
  try {
    response=await fetch(pluggyHost+path,{
      method:body?'POST':'GET',
      headers:{...(body?{'Content-Type':'application/json'}:{}),...(apiKey?{'X-API-KEY':apiKey}:{})},
      body:body?JSON.stringify(body):undefined,
      redirect:'manual',
      signal:AbortSignal.timeout(12_000)
    })
  } catch {
    throw new BankError('Não foi possível acessar a Pluggy. Aguarde um momento e tente novamente.')
  }
  // Some Workers do not support redirect: 'error'. Inspect the response without following it.
  if(response.status>=300&&response.status<400){
    throw new BankError('A Pluggy retornou um redirecionamento inesperado.')
  }
  if(path==='/auth'&&[400,401,403].includes(response.status)){
    throw new BankError('A Pluggy recusou a autenticação. Confira o Client ID e o Client Secret do aplicativo.')
  }
  if(!response.ok){
    throw new BankError('A Pluggy respondeu com código '+response.status+'. Verifique a configuração e o consentimento.')
  }
  try {
    const result=await response.json()
    if(result===null||typeof result!=='object'||Array.isArray(result)) throw new Error('Unexpected response shape.')
    return result
  } catch {
    throw new BankError('A Pluggy enviou uma resposta em formato inesperado. Tente novamente.')
  }
}
async function getApiKey(env) {
  const auth=await pluggy('/auth',null,{clientId:env.PLUGGY_CLIENT_ID,clientSecret:env.PLUGGY_CLIENT_SECRET})
  if(typeof auth.apiKey!=='string'||!auth.apiKey) throw new BankError('A Pluggy não retornou uma chave válida.')
  return auth.apiKey
}

function transferIdentity(account) {
  const number=account.bankData?.transferNumber
  return account.type==='BANK'&&typeof number==='string'&&/^\d{3}\/\d+\/\d+(?:-\d+)?$/.test(number)
    ?number.replaceAll('-',''):null
}

async function itemBankAccounts(apiKey,itemId) {
  const payload=await pluggy('/accounts?'+new URLSearchParams({itemId}),apiKey)
  if(!Array.isArray(payload.results)) throw new BankError('A Pluggy não retornou a lista de contas.')
  if(payload.totalPages>1) throw new BankError('A conexão retornou contas demais para uma única importação.')
  return payload.results
}

export async function bankImport(env, items, from, to, ownerKey = '') {
  const apiKey=await getApiKey(env)
  const expectedReference=ownerKey?await userReference(ownerKey):''
  const result=new Map()
  const pending=[]
  const seenBankAccounts=new Map()
  let currencies=0, calls=0
  for(const item of items) {
    const details=await pluggy('/items/'+item.id,apiKey)
    if(!item.fromEnv){
      if(details?.id!==item.id || details.connector?.isSandbox===true){
        throw new BankError('Esta conexão não é válida ou pertence ao ambiente de testes (Sandbox) da Pluggy.',403)
      }
    }
    if(details.consentExpiresAt && Date.parse(details.consentExpiresAt)<Date.now()) {
      pending.push(item.person+' · consentimento expirado')
      continue
    }
    if(['LOGIN_ERROR','WAITING_USER_INPUT','WAITING_USER_ACTION','OUTDATED','UPDATING'].includes(details.status)) {
      pending.push(item.person+' · verifique a conexão na Pluggy')
      continue
    }
    const accounts=await itemBankAccounts(apiKey,item.id)
    for(const account of accounts) {
      if(!['BANK','CREDIT'].includes(account.type) || !uuid.test(account.id)) continue
      const identity=transferIdentity(account)
      if(identity){
        if(seenBankAccounts.has(identity)&&seenBankAccounts.get(identity)!==item.id) continue
        seenBankAccounts.set(identity,item.id)
      }
      const query=new URLSearchParams({accountId:account.id,dateFrom:from,dateTo:to})
      const seen=new Set()
      let path='/v2/transactions?'+query
      while(path) {
        if(++calls>38 || seen.has(path)) throw new BankError('O período tem muitos lançamentos. Selecione um intervalo menor.')
        seen.add(path)
        const page=await pluggy(path,apiKey)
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
            person:item.person.trim(),source:'banco',
            ...(account.type==='CREDIT'?{payment:'cartao'}:op==='PIX'?{payment:'pix'}:{})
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
export const bankAvailable=env=>Boolean(env.PLUGGY_CLIENT_ID && env.PLUGGY_CLIENT_SECRET)
const connectionKey=ownerKey=>ownerKey+'/pluggy-connections-v1.json'
const writeOptions=previous=>({onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'}})
const memoryRateSlots=new Map()

async function userReference(ownerKey) {
  const input=new TextEncoder().encode('casa-em-dia/pluggy/v1/'+ownerKey)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',input)),byte=>byte.toString(16).padStart(2,'0')).join('')
}

export function sanitizeClientItems(rawItems) {
  if(!Array.isArray(rawItems)) return []
  const cleaned=[]
  const seen=new Set()
  for(const item of rawItems){
    if(!item || typeof item.id!=='string' || !uuid.test(item.id)) continue
    const person=typeof item.person==='string'?item.person.trim():''
    if(!person || person.length>80) continue
    if(seen.has(item.id)) continue
    seen.add(item.id)
    cleaned.push({id:item.id,person,fromEnv:false})
    if(cleaned.length>=12) break
  }
  return cleaned
}

export async function bankItems(env,ownerKey,clientItems=[]) {
  if(!bankAvailable(env)) return []
  const configured=configuredItems(env).map(item=>({...item,fromEnv:true}))
  const stored=env.BUCKET && await env.BUCKET.get(connectionKey(ownerKey))
  const linked=(stored?await stored.json():[]).map(item=>({...item,fromEnv:false}))
  const fromClient=sanitizeClientItems(clientItems)
  const items=new Map(configured.map(item=>[item.id,item]))
  for(const item of linked) if(!items.has(item.id)) items.set(item.id,item)
  for(const item of fromClient) if(!items.has(item.id)) items.set(item.id,item)
  return [...items.values()].slice(0,12)
}

function isMeuPluggy(connector) {
  return normalize(connector?.name).replace(/\s/g,'')==='meupluggy'
}

function eligibleConnector(connector) {
  return connector?.isSandbox!==true && (connector?.isOpenFinance===true || isMeuPluggy(connector))
}

async function consumeTokenSlot(bucket,ownerKey) {
  const slot=String(Math.floor(Date.now()/15_000))
  if(!bucket){
    if(memoryRateSlots.get(ownerKey)===slot) return false
    memoryRateSlots.set(ownerKey,slot)
    return true
  }
  const key=ownerKey+'/pluggy-connect-rate-v1'
  const previous=await bucket.get(key)
  if(previous&&await previous.text()===slot) return false
  return Boolean(await bucket.put(key,slot,writeOptions(previous)))
}

export async function createConnectToken(env,ownerKey,mode) {
  if(!bankAvailable(env)) throw new BankError('Configure os segredos da Pluggy para vincular uma conta.',503)
  if(!await consumeTokenSlot(env.BUCKET,ownerKey)) throw new BankError('Aguarde alguns segundos antes de abrir uma nova conexão.',429)
  const apiKey=await getApiKey(env)
  const meuPluggy=mode==='meu-pluggy'
  const [personal,openFinance]=await Promise.all([
    pluggy('/connectors?name=MeuPluggy&sandbox=false',apiKey),
    meuPluggy?null:pluggy('/connectors?isOpenFinance=true&types=PERSONAL_BANK&sandbox=false',apiKey)
  ])
  const providers=meuPluggy?(personal.results??[]).filter(isMeuPluggy):
    [...(personal.results??[]),...(openFinance?.results??[])]
  const connectorIds=[...new Set(providers.filter(eligibleConnector).map(connector=>connector.id)
    .filter(id=>Number.isInteger(id)&&id>0))]
  if(!connectorIds.length) throw new BankError('Habilite o conector MeuPluggy ou Open Finance no painel da Pluggy.',422)
  // MeuPluggy lets the same user authorize a different institution after sign-in.
  // It does not have connector credentials that distinguish those institutions.
  const token=await pluggy('/connect_token',apiKey,{options:{
    clientUserId:await userReference(ownerKey),avoidDuplicates:false,products:connectProducts
  }})
  if(typeof token.accessToken!=='string'||!token.accessToken) throw new BankError('A Pluggy não retornou um token de conexão.')
  return {accessToken:token.accessToken,connectorIds}
}

export async function saveConnection(env,ownerKey,body) {
  if(!bankAvailable(env)) throw new BankError('Conexões da Pluggy estão indisponíveis.',503)
  const id=typeof body?.itemId==='string'?body.itemId.trim():'', person=typeof body?.person==='string'?body.person.trim():''
  if(!id||!uuid.test(id)||!person||person.length>80) throw new BankError('Identificador de conexão (UUID) ou pessoa inválido.',400)
  const apiKey=await getApiKey(env)
  const details=await pluggy('/items/'+id,apiKey)
  if(details?.id!==id || details.connector?.isSandbox===true) {
    throw new BankError('Esta conexão não foi encontrada na sua aplicação da Pluggy ou pertence ao Sandbox.',403)
  }
  const connectorName=String(details.connector?.name??'').trim().slice(0,120)
  const accountKeys=new Map()
  function identities(itemId) {
    if(!accountKeys.has(itemId)){
      accountKeys.set(itemId,itemBankAccounts(apiKey,itemId).then(accounts=>accounts.map(transferIdentity).filter(Boolean),()=>[]))
    }
    return accountKeys.get(itemId)
  }
  const configured=configuredItems(env)
  if(!env.BUCKET){
    const clientExistingIds=Array.isArray(body?.existingItemIds)
      ? body.existingItemIds.filter(itemId=>typeof itemId==='string'&&uuid.test(itemId)&&itemId!==id).slice(0,12)
      : []
    const otherIds=[...new Set([...configured.map(item=>item.id),...clientExistingIds])].filter(itemId=>itemId!==id)
    const count=otherIds.length+1
    if(count>12) {
      throw new BankError('O aplicativo aceita até 12 conexões.',409)
    }
    if(body.mode==='meu-pluggy'&&otherIds.length>0&&!configured.some(item=>item.id===id)&&!clientExistingIds.includes(id)){
      const incoming=new Set(await identities(id))
      if(incoming.size){
        const existing=await Promise.all(otherIds.map(identities))
        if(existing.some(numbers=>numbers.some(number=>incoming.has(number)))){
          throw new BankError('Já existe uma conexão para essa conta. Selecione o outro banco no MeuPluggy.',409)
        }
      }
    }
    return {saved:true,count,connection:{id,person,connectorName}}
  }
  const key=connectionKey(ownerKey)
  for(let attempt=0;attempt<3;attempt++){
    const previous=await env.BUCKET.get(key)
    const links=previous?await previous.json():[]
    const remaining=links.filter(item=>item.id!==id)
    const otherIds=[...new Set([...configured,...remaining].map(item=>item.id))].filter(itemId=>itemId!==id)
    const count=otherIds.length+1
    if(count>12) {
      throw new BankError('O aplicativo aceita até 12 conexões.',409)
    }
    if(body.mode==='meu-pluggy'&&otherIds.length>0&&!links.some(item=>item.id===id)&&!configured.some(item=>item.id===id)){
      const incoming=new Set(await identities(id))
      if(incoming.size){
        const existing=await Promise.all(otherIds.map(identities))
        if(existing.some(numbers=>numbers.some(number=>incoming.has(number)))){
          throw new BankError('Já existe uma conexão para essa conta. Selecione o outro banco no MeuPluggy.',409)
        }
      }
    }
    const saved=await env.BUCKET.put(key,JSON.stringify([...remaining,{id,person}]),writeOptions(previous))
    if(saved) return {saved:true,count,connection:{id,person,connectorName}}
  }
  throw new BankError('A lista de conexões mudou. Tente salvar novamente.',409)
}
