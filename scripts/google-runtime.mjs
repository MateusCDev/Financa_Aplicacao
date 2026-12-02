import { applicationDefault, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { firestoreBucket } from './firestore-bucket.mjs'

const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})

export function googleConfig(env){
  const projectId=env.CASA_GOOGLE_PROJECT_ID?.trim()
  const apiKey=env.CASA_GOOGLE_API_KEY?.trim()
  const owner=env.CASA_GOOGLE_OWNER_EMAIL?.trim().toLowerCase()
  if(!/^[a-z][a-z\d-]{4,29}$/.test(projectId??'')||!/^[A-Za-z\d_-]{20,100}$/.test(apiKey??'')||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(owner??'')){
    throw new Error('Configure CASA_GOOGLE_PROJECT_ID, CASA_GOOGLE_API_KEY e CASA_GOOGLE_OWNER_EMAIL antes de publicar.')
  }
  const config={projectId,apiKey,authDomain:projectId+'.firebaseapp.com'}
  if(env.CASA_GOOGLE_APP_ID?.trim())config.appId=env.CASA_GOOGLE_APP_ID.trim()
  return {owner,config}
}

export function googleRequest(site,env,settings,verifyIdToken){
  const {owner,config}=settings
  return async request=>{
    const {pathname}=new URL(request.url)
    if(pathname==='/api/google-config'&&request.method==='GET')return json(config)
    if(pathname.startsWith('/api/')&&pathname!=='/api/webhooks/pluggy'){
      const token=request.headers.get('Authorization')?.match(/^Bearer ([\w.-]{1,8192})$/i)?.[1]
      if(!token)return json({error:'Entre com sua conta Google.'},401)
      let identity
      try{identity=await verifyIdToken(token)}catch{return json({error:'Sua sessão expirou. Entre novamente.'},401)}
      if(identity.email_verified!==true||identity.firebase?.sign_in_provider!=='google.com'||identity.email?.toLowerCase()!==owner||!identity.uid){
        return json({error:'Esta conta Google não tem acesso ao Casa em Dia.'},403)
      }
      request.headers.set('oai-authenticated-user-id',identity.uid)
      request.headers.delete('Authorization')
    }
    const response=await site.fetch(request,env)
    if(pathname!=='/'||request.method!=='GET'||!response.ok)return response
    const headers=new Headers(response.headers)
    const authOrigin='https://'+config.authDomain
    const csp=headers.get('Content-Security-Policy')
      .replace("script-src 'self'","script-src 'self' https://apis.google.com")
      .replace("frame-src 'self'","frame-src 'self' "+authOrigin)
      .replace("connect-src 'self'","connect-src 'self' "+authOrigin+" https://www.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://apis.google.com")
    headers.set('Content-Security-Policy',csp+"; frame-ancestors 'none'")
    headers.set('Cross-Origin-Opener-Policy','same-origin-allow-popups')
    headers.set('Cache-Control','no-store')
    const body=(await response.text()).replace('<html lang="pt-BR">','<html lang="pt-BR" data-host="google">')
    return new Response(body,{status:response.status,headers})
  }
}

export function googleHandler(site,settings,env){
  const app=initializeApp({projectId:settings.config.projectId,credential:applicationDefault()})
  const database=getFirestore(app)
  const auth=getAuth(app)
  const runtime={BUCKET:firestoreBucket(database)}
  for(const key of ['PLUGGY_CLIENT_ID','PLUGGY_CLIENT_SECRET','PLUGGY_ITEMS','PLUGGY_WEBHOOK_SECRET'])runtime[key]=env[key]
  return googleRequest(site,runtime,settings,token=>auth.verifyIdToken(token))
}
