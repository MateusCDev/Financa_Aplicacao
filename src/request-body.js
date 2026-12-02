export async function readRequestBytes(request,limit) {
  const mime=request.headers.get('Content-Type')?.split(';',1)[0].trim().toLowerCase()
  if(mime!=='application/json' || !request.body || Number(request.headers.get('Content-Length'))>limit) {
    throw new Error('Corpo da solicitação inválido.')
  }
  const reader=request.body.getReader()
  const chunks=[]
  let size=0
  try {
    for(;;){
      const {value,done}=await reader.read()
      if(done) break
      size+=value.length
      if(size>limit){
        void reader.cancel().catch(()=>{})
        throw new Error('Limite de dados excedido.')
      }
      chunks.push(value)
    }
  } finally {reader.releaseLock()}
  const bytes=new Uint8Array(size)
  let offset=0
  for(const chunk of chunks){
    bytes.set(chunk,offset)
    offset+=chunk.length
  }
  return bytes
}
