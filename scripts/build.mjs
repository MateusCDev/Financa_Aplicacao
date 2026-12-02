import { build } from 'esbuild'
import { readFile, readdir, mkdir, copyFile, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { zipSync, strToU8 } from 'fflate'

const staticFiles={
  '/':['index.html','text/html; charset=utf-8'],
  '/styles.css':['styles.css','text/css; charset=utf-8'],
  '/app.webmanifest':['app.webmanifest','application/manifest+json'],
  '/icon-192.png':['icon-192.png','image/png'],
  '/icon-512.png':['icon-512.png','image/png'],
  '/sw.js':['sw.js','application/javascript; charset=utf-8']
}
const preview=process.argv.includes('--preview')
async function readBuildMetadata(path){
  try{return await readFile(path)}
  catch(error){if(!preview||error.code!=='ENOENT') throw error}
}

await mkdir('dist/server',{recursive:true})
await mkdir('dist/.openai',{recursive:true})
const clientBuild={bundle:true,write:false,format:'esm',target:'es2022',minify:true}
const [compiled,widget,googleAuth]=await Promise.all([
  build({...clientBuild,entryPoints:['src/app.js'],external:['/pluggy-widget.js','/google-auth.js']}),
  build({...clientBuild,stdin:{contents:"export { PluggyConnect } from 'pluggy-connect-sdk'",resolveDir:process.cwd()}}),
  build({...clientBuild,entryPoints:['src/google-auth.js']})
])
const javascript='application/javascript; charset=utf-8'
const assets={
  '/app.js':{data:compiled.outputFiles[0].text,type:javascript},
  '/pluggy-widget.js':{data:widget.outputFiles[0].text,type:javascript},
  '/google-auth.js':{data:googleAuth.outputFiles[0].text,type:javascript}
}
for(const [route,[file,type]] of Object.entries(staticFiles)){
  const bytes=await readFile('public/'+file)
  assets[route]={type,data:route.endsWith('.png')?bytes.toString('base64'):bytes.toString('utf8'),binary:route.endsWith('.png')}
}
const archiveMetadata=['.env.example','.gitignore','README.md','package-lock.json','firestore.rules']
const archiveInputs=['package.json']
for(const dir of ['public','scripts','src']) {
  for(const file of await readdir(dir,{withFileTypes:true})) {
    if(file.isFile() && !file.name.startsWith('.')) archiveInputs.push(dir+'/'+file.name)
  }
}
const files={}
const archiveDate={mtime:new Date(2020,0,1)}
for(const path of [...archiveInputs,...archiveMetadata].sort()) {
  const bytes=archiveMetadata.includes(path)?await readBuildMetadata(path):await readFile(path)
  if(bytes)files['casa-em-dia/'+path]=[bytes,archiveDate]
}
const hosting=await readBuildMetadata('.openai/hosting.json')
if(hosting){
  const template=JSON.parse(hosting.toString('utf8'))
  delete template.project_id
  files['casa-em-dia/.openai/hosting.json']=[strToU8(JSON.stringify(template,null,2)+'\n'),archiveDate]
}
assets['/casa-em-dia-codigo.zip']={type:'application/zip',data:Buffer.from(zipSync(files,{level:6})).toString('base64'),binary:true}
const buildId=createHash('sha256').update(JSON.stringify(assets)).digest('hex').slice(0,12)
assets['/sw.js'].data=assets['/sw.js'].data.replace('__BUILD_ID__',buildId)
await build({
  entryPoints:['src/worker.js'],outfile:'dist/server/index.js',bundle:true,format:'esm',target:'es2022',
  plugins:[{name:'bundle-site-assets',setup(plugin){
    plugin.onResolve({filter:/^\.\/assets\.js$/},()=>({path:'assets',namespace:'site'}))
    plugin.onLoad({filter:/.*/,namespace:'site'},()=>({contents:'const assets='+JSON.stringify(assets,{})+'; export function getAsset(path) { const asset = Object.hasOwn(assets,path) && assets[path]; return asset && (asset.binary ? {...asset, data:Uint8Array.from(atob(asset.data),ch=>ch.charCodeAt(0))} : asset); }'}))
  }}]
})
if(hosting)await copyFile('.openai/hosting.json','dist/.openai/hosting.json')
else await rm('dist/.openai/hosting.json',{force:true})
console.log('Build',buildId,'pronto.')
