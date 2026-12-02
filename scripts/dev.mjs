import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { parseArgs } from 'node:util'

const args = process.argv.slice(2).filter(value => value !== '--')
const { values } = parseArgs({
  args,
  options: {
    host: { type: 'string', default: '0.0.0.0' },
    port: { type: 'string', default: process.env.PORT || '3000' },
    strictPort: { type: 'boolean' },
    production: { type: 'boolean' }
  }
})
const port = Number(values.port)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Porta inválida: ${values.port}. Use um número entre 1 e 65535.`)
}

const isGoogle=values.production||process.env.CASA_GOOGLE_DEPLOYMENT==='true'
const google=isGoogle?await import('./google-runtime.mjs'):null
const settings=google?.googleConfig(process.env)
execFileSync(process.execPath,['scripts/build.mjs','--preview'],{stdio:'inherit'})
const { default: site }=await import('../dist/server/index.js')
const handle=google?google.googleHandler(site,settings,process.env):request=>site.fetch(request,{})
const server=createServer(async(req,res)=>{
  try{
    const headers=new Headers(req.headers)
    headers.delete('oai-authenticated-user-id')
    if(!isGoogle)headers.set('oai-authenticated-user-id','preview')
    const method=req.method||'GET'
    const scheme=isGoogle?'https':'http'
    const request=new Request(scheme+'://'+req.headers.host+req.url,{method,headers,...(['GET','HEAD'].includes(method)?{}:{body:req,duplex:'half'})})
    const response=await handle(request)
    res.writeHead(response.status,Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  }catch{res.writeHead(500).end('Erro de inicialização da solicitação')}
})
server.listen(port, values.host, () => console.log(`Casa em Dia ouvindo em ${values.host}:${port}`))
