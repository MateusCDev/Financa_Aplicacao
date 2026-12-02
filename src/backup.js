const format='casa-em-dia-backup'
const version=1
const encoder=new TextEncoder()
const associatedData=encoder.encode(format+':'+version)
export const maxBackupBytes=14_000_000

function toBase64(bytes) {
  let text=''
  for(let offset=0;offset<bytes.length;offset+=8192){
    text+=String.fromCharCode(...bytes.subarray(offset,offset+8192))
  }
  return btoa(text)
}

function fromBase64(value,limit) {
  if(typeof value!=='string'||value.length>4*Math.ceil(limit/3)) throw new Error('Backup protegido inválido.')
  return Uint8Array.from(atob(value),character=>character.charCodeAt(0))
}

async function backupKey(password,salt) {
  const material=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey(
    {name:'PBKDF2',salt,iterations:600_000,hash:'SHA-256'},
    material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']
  )
}

export function isProtectedBackup(input) {
  return input?.format===format
}

export async function protectBackup(state,password) {
  if(!globalThis.crypto?.subtle) throw new Error('Abra o aplicativo em uma conexão segura para proteger o backup.')
  if(typeof password!=='string'||password.length<8||password.length>256) throw new Error('Escolha uma senha de 8 a 256 caracteres.')
  const plaintext=encoder.encode(JSON.stringify(state))
  if(plaintext.length>10_000_000) throw new Error('Este backup excede o limite de 10 MB de dados.')
  const salt=crypto.getRandomValues(new Uint8Array(16))
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const key=await backupKey(password,salt)
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:associatedData},key,plaintext)
  return {format,version,salt:toBase64(salt),iv:toBase64(iv),data:toBase64(new Uint8Array(ciphertext))}
}

export async function openBackup(envelope,password) {
  if(!globalThis.crypto?.subtle) throw new Error('Abra o aplicativo em uma conexão segura para ler o backup.')
  if(typeof password!=='string'||!password.length||password.length>256) throw new Error('Informe a senha do backup.')
  if(!isProtectedBackup(envelope)||envelope.version!==version) throw new Error('Esta versão do backup protegido é incompatível.')
  try{
    const salt=fromBase64(envelope.salt,16)
    const iv=fromBase64(envelope.iv,12)
    const data=fromBase64(envelope.data,10_000_016)
    if(salt.length!==16||iv.length!==12||data.length<16) throw new Error('Invalid backup envelope.')
    const key=await backupKey(password,salt)
    const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:associatedData},key,data)
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plaintext))
  }catch{
    throw new Error('Use a senha original do backup. Um arquivo alterado também pode impedir a restauração.')
  }
}
