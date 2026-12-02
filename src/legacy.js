import {read, utils, SSF} from 'xlsx'
import {months, normalize, dateOK, household, entryOK} from './model.js'
const a=(sheet, row, col)=>sheet?.[utils.encode_cell({r:row-1,c:col-1})]?.v
const clean=v=>typeof v==='string' ? v.trim().slice(0,250) : ''
const num=v=>typeof v==='number' && Number.isFinite(v) ? v : 0
const cents=v=>Math.round(Math.abs(v)*100)
const textHas=(value,target)=>normalize(value)===target
function excelDate(value, date1904) {
  if(value instanceof Date) return value.toISOString().slice(0,10)
  if(typeof value==='number') {
    const p=SSF.parse_date_code(value,{date1904})
    return p ? [p.y,p.m,p.d].map((n,i)=>String(n).padStart(i?2:4,'0')).join('-') : ''
  }
  if(typeof value!=='string') return ''
  if(dateOK(value)) return value
  const d=value.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  const iso=d && d[3]+'-'+d[2].padStart(2,'0')+'-'+d[1].padStart(2,'0')
  return dateOK(iso||'') ? iso : ''
}
export function inspectWorkbook(buffer) {
  const book=read(buffer,{type:'array',cellFormula:true,sheets:undefined})
  const cards=book.SheetNames.find(n=>normalize(n)==='cartoes')
  const cash=book.SheetNames.find(n=>normalize(n)==='dinheiro_debito_gastos')
  const project=book.SheetNames.find(n=>normalize(n)==='ano novo')
  if(!cards || !cash) return {legacy:false, book}
  const card=book.Sheets[cards], current=book.Sheets[cash], plan=book.Sheets[project]
  const people=[]
  const columns=[3,4,5,6,7,8]
  const monthly=months.map((month,index)=>{
    const header=Array.from({length:138},(_,i)=>i+1).find(r=>normalize(a(card,r,1))===normalize(month) && textHas(a(card,r+1,2),'cartoes'))
    if(!header) return {month, header:null, first:0,last:0, byPerson:{}, items:[]}
    const first=header+2
    let last=first-1
    while (last+1 <= first+9 && clean(a(card,last+1,2)) && !/^total\b/i.test(normalize(a(card,last+1,2)))) last++
    const byPerson={}, items=[]
    for (const col of columns) {
      const person=clean(a(card,header+1,col))
      if(!person) continue
      if(!people.includes(person)) people.push(person)
      for(let row=first;row<=last;row++){
        const value=num(a(card,row,col))
        byPerson[person]=(byPerson[person]??0)+value
        if(value) items.push({person,value,row,col,account:clean(a(card,row,2))})
      }
    }
    return {month,header,first,last,byPerson,items}
  })
  const cashItems=[]
  const cashPeople=[4,5].map(col=>clean(a(current,8,col)).replace(/^Valor\s+/i,'') || household)
  const cashLast=Array.from({length:150},(_,i)=>9+i).find(r=>normalize(a(current,r,3)).startsWith('total')) ?? 31
  for(let row=9;row<cashLast;row++) {
    const description=clean(a(current,row,2))
    if(!description) continue
    for(const col of [4,5]) {
      const value=num(a(current,row,col))
      if(!value) continue
      const label=a(current,row,3)
      cashItems.push({row,col,description,value,label,person:cashPeople[col-4],date:excelDate(label,book.Workbook?.WBProps?.date1904)})
    }
  }
  const planRows=[]
  if(plan) for(let row=2;row<100;row++){
    const name=clean(a(plan,row,2))
    if(!name || /^total\b/i.test(name)) break
    planRows.push({row, value:num(a(plan,row,3)), included:a(plan,row,4)===true})
  }
  return {legacy:true,book,cards,cash,project,people,monthly,cashItems,cashPeople,cashLast,planRows}
}
const legacyID=(...parts)=>'excel:'+parts.join(':')
export function importEntries(parsed, year) {
  if(parsed.legacy) {
    const entries=[]
    for(const [i,month] of parsed.monthly.entries()) for(const item of month.items) {
      const mm=String(i+1).padStart(2,'0')
      entries.push({
        id:legacyID('cartao',item.row,item.col),description:'Total mensal · '+item.account,
        date:year ? year+'-'+mm+'-01':'',legacyMonth:i+1,type:item.value<0?'estorno':'despesa',
        cents:cents(item.value),category:'Cartão',person:item.person,account:item.account,source:'excel',payment:'cartao'
      })
    }
    for(const item of parsed.cashItems) {
      const transfer=/^(credito|cartao( de credito)?|fatura( do cartao)?)$/.test(normalize(item.description))
      entries.push({
        id:legacyID('dinheiro',item.row,item.col), description:item.description,date:item.date,
        type:transfer?'transferencia':item.value<0?'estorno':'despesa',cents:cents(item.value),
        category:transfer?'Transferências':normalize(item.label)==='fixo'?'Contas da casa':'Outros',
        person:item.person,account:'Dinheiro / débito',source:'excel'
      })
    }
    return {entries:entries.filter(entryOK), skipped:0}
  }
  const sheet=parsed.book.Sheets[parsed.book.SheetNames[0]]
  const rows=utils.sheet_to_json(sheet,{header:1,defval:'',blankrows:false})
  const headers=(rows.shift() || []).map(normalize)
  const cols=Object.fromEntries([
    ['date',['data','date']],['description',['descricao','item','historico','description']],
    ['cents',['valor','amount']],['type',['tipo','type']],['person',['pessoa','responsavel','person']],
    ['category',['categoria','category']],['account',['conta','banco','account']]
  ].map(([key, labels])=>[key,headers.findIndex(h=>labels.includes(h))]))
  if(['date','description','cents'].some(key=>cols[key]<0)) throw new Error('Use colunas Data, Descrição e Valor ou importe a planilha Controle_De_Gastos.')
  const occurrences=new Map()
  const entries=[]
  let skipped=0
  for(const row of rows) {
    const date=excelDate(row[cols.date],parsed.book.Workbook?.WBProps?.date1904)
    const description=clean(row[cols.description])
    const raw=row[cols.cents]
    let formatted=String(raw??'').replace(/^\s*R\$\s*/i,'').replace(/\s/g,'')
    if(formatted.includes(',')) formatted=formatted.replace(/\./g,'').replace(',','.')
    const value=typeof raw==='number'?raw:Number(formatted)
    const typeText=normalize(row[cols.type])
    const type={receita:'receita',credito:'receita',despesa:'despesa',debito:'despesa',transferencia:'transferencia',estorno:'estorno'}[typeText] || (value<0?'despesa':'receita')
    const person=clean(row[cols.person])||household
    const category=clean(row[cols.category])||'Outros'
    const account=clean(row[cols.account])
    const signature=[date,description,value,type,person,category,account].join('|')
    const key=[2166136261,333555777].map(seed=>{
      for(const char of signature) seed=Math.imul(seed^char.charCodeAt(0),16777619)
      return (seed>>>0).toString(36)
    }).join('-')
    const occurrence=(occurrences.get(key)||0)+1
    occurrences.set(key,occurrence)
    const entry={id:legacyID('lista',key,occurrence),date,description,cents:cents(value),type,person,category,account,source:'excel'}
    if(date && entryOK(entry)) entries.push(entry)
    else skipped++
  }
  return {entries,skipped}
}
