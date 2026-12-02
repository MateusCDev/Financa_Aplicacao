import { build } from 'esbuild'
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const output='docs'
await mkdir(output,{recursive:true})

const files=['styles.css','icon-192.png','icon-512.png']
await Promise.all(files.map(file=>copyFile('public/'+file,output+'/'+file)))

const sourceHtml=await readFile('public/index.html','utf8')
const html=sourceHtml
  .replace('<html lang="pt-BR">','<html lang="pt-BR" data-host="pages">')
  .replace(/(href|src)="\/(?!\/)/g,'$1="./')
  .replace('<meta name="theme-color"',`<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'">\n  <meta name="theme-color"`)
await writeFile(output+'/index.html',html)

const manifest=JSON.parse(await readFile('public/app.webmanifest','utf8'))
for(const key of ['id','start_url','scope']) manifest[key]='./'
for(const icon of manifest.icons) icon.src='.'+icon.src
await writeFile(output+'/app.webmanifest',JSON.stringify(manifest,null,2)+'\n')

await build({entryPoints:['src/app.js'],outfile:output+'/app.js',bundle:true,format:'esm',target:'es2022',minify:true,external:['/pluggy-widget.js','/google-auth.js']})
const worker=await readFile('public/sw.js','utf8')
const checksum=createHash('sha256').update(worker)
for(const file of [...files,'index.html','app.webmanifest','app.js']){
  checksum.update(await readFile(output+'/'+file))
}
const id=checksum.digest('hex').slice(0,12)
await writeFile(output+'/sw.js',worker.replace('__BUILD_ID__',id))
await writeFile(output+'/.nojekyll','')
console.log('GitHub Pages gerado em '+output+'/ ('+id+').')
