import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { parseArgs } from 'node:util'

const args = process.argv.slice(2).filter(value => value !== '--')
const { values } = parseArgs({
  args,
  options: {
    host: { type: 'string', default: '0.0.0.0' },
    port: { type: 'string', default: process.env.PORT || '3000' },
    strictPort: { type: 'boolean' }
  }
})
const port = Number(values.port)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Porta inválida: ${values.port}. Use um número entre 1 e 65535.`)
}

execFileSync(process.execPath,['scripts/build.mjs','--preview'],{stdio:'inherit'})
const { default: site }=await import('../dist/server/index.js')

const webhookMemory = new Map()
let etagSeq = 0
const webhookStore = {
  async get(key) {
    const entry = webhookMemory.get(key)
    if (!entry) return null
    return {
      etag: entry.etag,
      async json() { return JSON.parse(entry.value) },
      async text() { return entry.value }
    }
  },
  async put(key, value, options) {
    const existing = webhookMemory.get(key)
    if (options?.onlyIf?.etagMatches && existing?.etag !== options.onlyIf.etagMatches) return null
    if (options?.onlyIf?.etagDoesNotMatch === '*' && existing) return null
    const etag = String(++etagSeq).padStart(32, '0')
    webhookMemory.set(key, { value: String(value), etag })
    return { etag }
  }
}

const server=createServer(async(req,res)=>{
  try{
    const headers=new Headers()
    for (const [key, val] of Object.entries(req.headers)) {
      if (val == null || key.toLowerCase() === 'oai-authenticated-user-id') continue
      if (Array.isArray(val)) {
        for (const item of val) headers.append(key, item)
      } else {
        headers.set(key, val)
      }
    }
    const method=req.method||'GET'
    const rawProto=String(req.headers['x-forwarded-proto']||'').split(',')[0].trim().toLowerCase()
    const proto=rawProto==='https'?'https':'http'
    const rawHost=String(req.headers['x-forwarded-host']||req.headers.host||('127.0.0.1:'+port)).split(',')[0].trim()
    const request=new Request(proto+'://'+rawHost+req.url,{method,headers,...(['GET','HEAD'].includes(method)?{}:{body:req,duplex:'half'})})
    const runtimeEnv={
      CASA_GOOGLE_OWNER_EMAIL:process.env.CASA_GOOGLE_OWNER_EMAIL||'',
      PLUGGY_CLIENT_ID:process.env.PLUGGY_CLIENT_ID||'',
      PLUGGY_CLIENT_SECRET:process.env.PLUGGY_CLIENT_SECRET||'',
      PLUGGY_ITEMS:process.env.PLUGGY_ITEMS||'',
      PLUGGY_WEBHOOK_SECRET:process.env.PLUGGY_WEBHOOK_SECRET||'',
      WEBHOOK_STORE:webhookStore
    }
    const response=await site.fetch(request,runtimeEnv)
    res.writeHead(response.status,Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  }catch{res.writeHead(500).end('Erro de prévia')}
})
server.listen(port, values.host, () => console.log(`Casa em Dia ouvindo em ${values.host}:${port}`))
