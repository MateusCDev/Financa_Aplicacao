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
const server=createServer(async(req,res)=>{
  try{
    const headers=new Headers(req.headers)
    headers.set('oai-authenticated-user-id','preview')
    const method=req.method||'GET'
    const request=new Request('http://'+req.headers.host+req.url,{method,headers,...(['GET','HEAD'].includes(method)?{}:{body:req,duplex:'half'})})
    const response=await site.fetch(request,{})
    res.writeHead(response.status,Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  }catch{res.writeHead(500).end('Erro de prévia')}
})
server.listen(port, values.host, () => console.log(`Casa em Dia ouvindo em ${values.host}:${port}`))
