import { createServer } from 'node:http'
import { parseArgs } from 'node:util'
import './build.mjs'

const args=process.argv.slice(2).filter(value=>value!=='--')
const {values}=parseArgs({args,options:{host:{type:'string',default:'127.0.0.1'},port:{type:'string',default:'4173'},strictPort:{type:'boolean'}}})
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
server.listen(Number(values.port),values.host,()=>console.log('Casa em Dia ouvindo em',values.port))
