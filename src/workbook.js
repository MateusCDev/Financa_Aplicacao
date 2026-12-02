import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate'
import { inspectWorkbook } from './legacy.js'
import { utils } from 'xlsx'
const worksheetType='application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'
const sheetNS='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const relNS='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const xmlAttr=(name,value)=>name+'="'+esc(value)+'"'
const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]))
const xmlStart='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const col=n=>utils.encode_col(n-1)
const source=n=>"'"+n.replace(/'/g,"''")+"'!"
const total=values=>values.reduce((s,v)=>s+v,0)
function appendStyles(xml) {
  const blocks={
    fonts:[
      '<font><b/><sz val="23"/><color rgb="FFFFFFFF"/><name val="Aptos"/></font>',
      '<font><sz val="11"/><color rgb="FF425A50"/><name val="Aptos"/></font>',
      '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Aptos"/></font>',
      '<font><b/><sz val="18"/><color rgb="FF126648"/><name val="Aptos"/></font>',
      '<font><b/><sz val="11"/><color rgb="FF192D25"/><name val="Aptos"/></font>',
      '<font><sz val="11"/><color rgb="FF192D25"/><name val="Aptos"/></font>'
    ],
    fills:['18392D','ECF6F0','126648','F4F8F6','FFFFFF'].map(c=>'<fill><patternFill patternType="solid"><fgColor rgb="FF'+c+'"/><bgColor indexed="64"/></patternFill></fill>')
  }
  const add=(name,items)=>{
    const re=new RegExp('<'+name+' count="(\\d+)">([\\s\\S]*?)</'+name+'>')
    const existing=xml.match(re)
    if(!existing) throw new Error('O formato de estilos desta pasta do Excel não é compatível.')
    const first=Number(existing[1])
    xml=xml.replace(re,(_,n,contents)=>'<'+name+' count="'+(first+items.length)+'">'+contents+items.join('')+'</'+name+'>')
    return first
  }
  const f=add('fonts',blocks.fonts), b=add('fills',blocks.fills)
  const numberIds=[...xml.matchAll(/<numFmt numFmtId="(\d+)"/g)].map(m=>Number(m[1]))
  const currencyId=Math.max(163,...numberIds)+1
  add('numFmts',['<numFmt numFmtId="'+currencyId+'" formatCode="'+esc('"R$" #,##0.00;[Red]("R$" #,##0.00);"-"')+'"/>'])
  const specs=[
    [0,0,0],[1,1,0],[2,2,0],[3,1,currencyId],
    [4,3,0],[5,3,currencyId],[5,4,0],[5,4,currencyId],[4,1,currencyId],[4,1,0]
  ]
  const first=add('cellXfs',specs.map(([font,fill,num])=>'<xf numFmtId="'+num+'" fontId="'+(f+font)+'" fillId="'+(b+fill)+'" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" indent="1"/></xf>'))
  return {xml,first}
}
function makeDashboard(parsed, firstStyle) {
  const {people,monthly,cashItems,cashPeople,cashLast,project,planRows}=parsed
  const width=Math.max(9,3+people.length)
  const right=col(width)
  const data=[], merges=[]
  const add=(n,height,cells)=>data.push('<row r="'+n+'" ht="'+height+'" customHeight="1">'+cells.map(([k,text,style,formula])=>{
    const ref=col(k)+n
    const tag='<c r="'+ref+'" s="'+(firstStyle+style)+'"'
    if(formula) return tag+'><f>'+esc(formula)+'</f><v>'+Number(text)+'</v></c>'
    if(typeof text==='number') return tag+'><v>'+text+'</v></c>'
    return text ? tag+' t="inlineStr"><is><t>'+esc(text)+'</t></is></c>' : tag+'/>'
  }).join('')+'</row>')
  const banner=(row,text,style,height=25)=> {
    add(row,height,Array.from({length:width},(_,i)=>[i+1,i===0?text:'',style]))
    merges.push('A'+row+':'+right+row)
  }
  const cardsTotal=total(monthly.flatMap(m=>m.items.map(i=>i.value)))
  const cashTotal=total(cashItems.map(i=>i.value))
  const planTotal=total(planRows.filter(r=>r.included).map(r=>r.value))
  const cashSource=source(parsed.cash)
  const cardSource=source(parsed.cards)
  const planFormula=project && planRows.length?'SUMIF('+source(project)+'D2:D'+planRows.at(-1).row+',TRUE,'+source(project)+'C2:C'+planRows.at(-1).row+')':'0'
  banner(1,'CASA EM DIA  |  Controle financeiro',0,43)
  banner(2,'Resumo da planilha original. Valores de cartão por mês, sem atribuição de ano.',1,27)
  add(4,25,[[1,'TOTAL NOS CARTÕES',2],[2,'',2],[4,'DINHEIRO E DÉBITO',2],[5,'',2],[7,'ANO NOVO · PREVISTO',2],[8,'',2]])
  add(5,36,[[1,cardsTotal,3,'SUM(B10:B21)'],[2,'',3],[4,cashTotal,3,'SUM('+cashSource+'D9:E'+(cashLast-1)+')'],[5,'',3],[7,planTotal,3,planFormula],[8,'',3]])
  for(const row of [4,5]) for(const i of [1,4,7]) merges.push(col(i)+row+':'+col(i+1)+row)
  banner(7,'GASTOS COM CARTÃO POR MÊS E PESSOA',2)
  banner(8,'Totais calculados a partir dos valores por pessoa. Gastos em dinheiro e reservas aparecem à parte.',1)
  add(9,25,[[1,'Mês',2],[2,'Total cartões',2],[3,'',2],...people.map((p,i)=>[i+4,p,2])])
  monthly.forEach((m,i)=>{
    const n=i+10
    const names=m.header ? cardSource+'$C$'+(m.header+1)+':$H$'+(m.header+1) : ''
    const sumFormulas=people.map((p,j)=>{
      const rows=Array.from({length:Math.max(0,m.last-m.first+1)},(_,k)=>m.first+k)
      const values=rows.map(r=>'SUMIF('+names+','+col(j+4)+'$9,'+cardSource+'$C$'+r+':$H$'+r+')')
      return [j+4,m.byPerson[p]||0,i%2?7:5,m.header&&values.length?values.join('+'):'0']
    })
    add(n,22,[[1,m.month,i%2?6:4],[2,total(Object.values(m.byPerson)),i%2?7:5,'SUM(D'+n+':'+col(people.length+3)+n+')'],[3,'',i%2?6:4],...sumFormulas])
  })
  add(22,27,[[1,'Total',9],[2,cardsTotal,8,'SUM(B10:B21)'],[3,'',9],
    ...people.map((p,i)=>[i+4,total(monthly.map(m=>m.byPerson[p]||0)),8,'SUM('+col(i+4)+'10:'+col(i+4)+'21)'])])
  banner(24,'DESPESAS EM DINHEIRO E DÉBITO',2)
  add(25,24,[[1,cashPeople[0],4],[2,total(cashItems.filter(i=>i.col===4).map(i=>i.value)),5,'SUM('+cashSource+'D9:D'+(cashLast-1)+')']])
  add(26,24,[[1,cashPeople[1],6],[2,total(cashItems.filter(i=>i.col===5).map(i=>i.value)),7,'SUM('+cashSource+'E9:E'+(cashLast-1)+')']])
  banner(28,'Edite os lançamentos nas abas originais. O painel recalcula os totais dessas células.',1)
  banner(29,'O resumo apresenta cartões e dinheiro em blocos distintos para evitar a soma de possíveis pagamentos de fatura.',1)
  banner(30,'A planilha de origem contém erros #VALOR! em fórmulas auxiliares da aba Cartões. O painel usa os lançamentos.',1)
  const widths=Array.from({length:width},(_,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+(i===0?27:i===1?19:i===2?9:16)+'" customWidth="1"/>').join('')
  return xmlStart+'<worksheet xmlns="'+sheetNS+'"><sheetPr><tabColor rgb="FF126648"/></sheetPr>'+
    '<dimension ref="A1:'+right+'30"/><sheetViews><sheetView showGridLines="0" tabSelected="1" zoomScale="90" workbookViewId="0"><selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>'+
    '<sheetFormatPr defaultRowHeight="18"/><cols>'+widths+'</cols><sheetData>'+data.join('')+'</sheetData>'+
    '<mergeCells count="'+merges.length+'">'+merges.map(s=>'<mergeCell ref="'+s+'"/>').join('')+'</mergeCells>'+
    '<conditionalFormatting sqref="B10:B21"><cfRule type="dataBar" priority="1"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF91D1AA"/></dataBar></cfRule></conditionalFormatting>'+
    '<pageMargins left="0.25" right="0.25" top="0.4" bottom="0.4" header="0.2" footer="0.2"/></worksheet>'
}
export function decorateWorkbook(buffer, parsed=inspectWorkbook(buffer)) {
  if(!parsed.legacy) throw new Error('Para baixar o Excel profissional, envie a planilha Controle_De_Gastos.xlsx.')
  if(parsed.book.SheetNames.includes('Painel financeiro')) throw new Error('Esta pasta do Excel já tem o painel financeiro.')
  const files=unzipSync(new Uint8Array(buffer))
  const get=path=>strFromU8(files[path])
  const put=(path,value)=>{files[path]=strToU8(value)}
  const workbookPath='xl/workbook.xml', relPath='xl/_rels/workbook.xml.rels', typesPath='[Content_Types].xml'
  const work=get(workbookPath), rels=get(relPath), types=get(typesPath)
  const next=(str,re)=>Math.max(0,...[...str.matchAll(re)].map(m=>Number(m[1])))+1
  const part=next(Object.keys(files).join(' '),/xl\/worksheets\/sheet(\d+)\.xml(?: |$)/g)
  const sheetId=next(work,/\bsheetId="(\d+)"/g), relationId='rId'+next(rels,/\bId="rId(\d+)"/g)
  const path='xl/worksheets/sheet'+part+'.xml'
  const styles=appendStyles(get('xl/styles.xml'))
  put('xl/styles.xml',styles.xml)
  put(path,makeDashboard(parsed,styles.first))
  const newTag='<sheet name="Painel financeiro" sheetId="'+sheetId+'" xmlns:r="'+relNS+'" r:id="'+relationId+'"/>'
  put(workbookPath,work.replace('</sheets>',newTag+'</sheets>')
    .replace(/<workbookView(?=\s|\/|>)[^>]*>/,tag=>{
      const active=xmlAttr('activeTab',parsed.book.SheetNames.length)
      return /\bactiveTab=/.test(tag) ? tag.replace(/activeTab="\d+"/,active) : tag.replace('<workbookView','<workbookView '+active)
    }).replace(/<calcPr\b[^>]*\/>/,tag=>tag.replace(/\sfullCalcOnLoad="[^"]*"/,'').replace('/>',' fullCalcOnLoad="1"/>')))
  put(relPath,rels.replace(/<Relationship\b[^>]*\/calcChain"[^>]*\/>/,'').replace('</Relationships>',
    '<Relationship Id="'+relationId+'" Type="'+relNS+'/worksheet" Target="worksheets/sheet'+part+'.xml"/></Relationships>'))
  put(typesPath,types.replace(/<Override\b[^>]*PartName="\/xl\/calcChain\.xml"[^>]*\/>/,'').replace('</Types>','<Override PartName="/'+path+'" ContentType="'+worksheetType+'"/></Types>'))
  for(const name of Object.keys(files).filter(name=>/^xl\/worksheets\/sheet\d+\.xml$/.test(name)&&name!==path)) {
    const original=get(name)
    const updated=original.replace(/(<sheetView\b[^>]*?)\s+tabSelected="1"/g,'$1')
    if(updated!==original) put(name,updated)
  }
  delete files['xl/calcChain.xml']
  return zipSync(files,{level:6})
}
