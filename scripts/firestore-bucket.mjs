import { createHash, randomBytes } from 'node:crypto'

const maxBytes=4_000_000
const chunkSize=256_000
const maxChunks=Math.ceil(maxBytes/chunkSize)

export function firestoreBucket(db){
  const collection=db.collection('casaEmDiaObjects')
  const reference=key=>collection.doc(createHash('sha256').update(key).digest('hex'))
  const chunk=(ref,index)=>ref.collection('parts').doc(String(index))
  const countOf=meta=>{
    if(!Number.isInteger(meta?.count)||meta.count<1||meta.count>maxChunks) throw new Error('Registro de armazenamento inválido.')
    return meta.count
  }
  return {
    get(key){
      const ref=reference(key)
      return db.runTransaction(async transaction=>{
        const meta=(await transaction.get(ref)).data()
        if(!meta) return null
        const refs=Array.from({length:countOf(meta)},(_,index)=>chunk(ref,index))
        const parts=await transaction.getAll(...refs)
        const body=Buffer.concat(parts.map(part=>part.get('body'))).toString('utf8')
        return {etag:meta.etag,text:async()=>body,json:async()=>JSON.parse(body)}
      },{readOnly:true})
    },
    put(key,value,{onlyIf}={}){
      const body=Buffer.from(value,'utf8')
      if(body.length>maxBytes) throw new Error('Registro acima do limite de armazenamento.')
      const ref=reference(key)
      const etag=randomBytes(16).toString('hex')
      const count=Math.max(1,Math.ceil(body.length/chunkSize))
      return db.runTransaction(async transaction=>{
        const previous=(await transaction.get(ref)).data()
        if(onlyIf?.etagMatches&&previous?.etag!==onlyIf.etagMatches) return null
        if(onlyIf?.etagDoesNotMatch==='*'&&previous) return null
        const previousCount=previous?countOf(previous):0
        transaction.set(ref,{count,etag})
        for(let index=0;index<count;index++){
          transaction.set(chunk(ref,index),{body:body.subarray(index*chunkSize,(index+1)*chunkSize)})
        }
        for(let index=count;index<previousCount;index++)transaction.delete(chunk(ref,index))
        return {etag}
      })
    }
  }
}
