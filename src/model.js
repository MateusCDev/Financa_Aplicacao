export const months = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']
export const categories = ['Moradia','Alimentação','Transporte','Saúde','Educação','Lazer','Compras','Assinaturas','Contas da casa','Cartão','Salário','Transferências','Reservas','Outros']
export const household = 'Casa'
export const paymentLabels = Object.freeze({cartao:'Cartão',debito:'Débito',dinheiro:'Dinheiro',pix:'Pix',boleto:'Boleto',outro:'Outro'})
export const repeatLabels = Object.freeze({parcelado:'Parcela',mensal:'Recorrência'})
export const maxRepeats=60
export const isPlanned=e=>e.status==='previsto'
const entryTypes=['receita','despesa','transferencia','estorno']
const editableFields=['description','date','category','type','person','account','cents','payment','status']
export const money = new Intl.NumberFormat('pt-BR', {style:'currency',currency:'BRL'})
export const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()
export const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Sao_Paulo'}).format(new Date())
export const empty = () => ({version:1, entries:[], budgets:[], people:[], removed:[]})
export const dateOK = date => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date
export const isCardSummary = entry => entry.source==='excel' && entry.id.startsWith('excel:cartao:')
const validId = id => typeof id==='string' && id.length>0 && id.length<=350
export const periodOf = entry => entry.date ? entry.date.slice(0,7) : entry.legacyMonth ? 'hist-' + String(entry.legacyMonth).padStart(2,'0') : 'sem-data'
export const monthLabel = period => {
  if(period === 'all') return 'Todos os períodos'
  if(period === 'sem-data') return 'Sem data'
  if(period.startsWith('hist-')) return months[Number(period.slice(5))-1] + ' (sem ano)'
  return months[Number(period.slice(5))-1] + ' de ' + period.slice(0,4)
}
function entryValuesOK(e) {
  return [e.description,e.person,e.category,e.account].every(s=>typeof s==='string'&&s.length<=250)
    && !!e.description && !!e.person && !!e.category
    && entryTypes.includes(e.type)
    && Number.isSafeInteger(e.cents) && e.cents>0 && e.cents<=10_000_000_000
    && typeof e.date==='string' && (!e.date || dateOK(e.date))
    && (e.payment==null || e.payment==='' || typeof e.payment==='string'&&Object.hasOwn(paymentLabels,e.payment))
    && (e.status==null || e.status==='realizado' || e.status==='previsto')
}
export function entryOK(e) {
  if(!e || !validId(e.id) || !entryValuesOK(e)) return false
  if(!['manual','excel','banco','demo'].includes(e.source)) return false
  if(e.legacyMonth!=null&&(!Number.isInteger(e.legacyMonth)||e.legacyMonth<1||e.legacyMonth>12)) return false
  if(e.matchedIds!=null&&(!Array.isArray(e.matchedIds)||e.matchedIds.length>2||e.matchedIds.some(id=>!validId(id)||id===e.id)||new Set(e.matchedIds).size!==e.matchedIds.length)) return false
  if(e.reconciliation!=null){
    const {account,person,from,to}=e.reconciliation
    const textOK=value=>typeof value==='string'&&value.length>0&&value.length<=250
    if(!isCardSummary(e)||!textOK(account)||!textOK(person)||!dateOK(from)||!dateOK(to)||from>to) return false
  }
  if(e.schedule!=null){
    const {kind,index,count}=e.schedule
    if(typeof kind!=='string'||!Object.hasOwn(repeatLabels,kind)||!Number.isInteger(index)||!Number.isInteger(count)||index<1||index>count||count<2||count>maxRepeats) return false
  }
  if(e.overrides==null) return true
  if(typeof e.overrides!=='object'||Array.isArray(e.overrides)) return false
  return Object.keys(e.overrides).every(key=>editableFields.includes(key))&&entryValuesOK({...e,...e.overrides})
}
export function validState(data) {
  return data?.version === 1 && Array.isArray(data.entries) && data.entries.length <= 8000 && data.entries.every(entryOK)
    && Array.isArray(data.budgets) && data.budgets.length <= 1000 && data.budgets.every(b => b && /^\d{4}-(0[1-9]|1[0-2])$/.test(b.month) && typeof b.category === 'string' && b.category.length <= 250 && Number.isSafeInteger(b.cents) && b.cents > 0 && b.cents <= 10_000_000_000)
    && Array.isArray(data.people) && data.people.length <= 100 && data.people.every(p => typeof p === 'string' && p.length > 0 && p.length <= 80)
    && Array.isArray(data.removed ?? []) && (data.removed ?? []).length <= 8000 && (data.removed ?? []).every(id => typeof id === 'string' && id.length <= 350)
}
export function totals(entries) {
  const result={income:0,spending:0,reserved:0,plannedIncome:0,plannedSpending:0,plannedReserved:0,categories:new Map()}
  for(const e of entries){
    if(e.reconciliation) continue
    const planned=isPlanned(e)
    if(e.type==='receita') result[planned?'plannedIncome':'income']+=e.cents
    if(e.type==='transferencia'&&e.category==='Reservas') result[planned?'plannedReserved':'reserved']+=e.cents
    if(e.type==='despesa'||e.type==='estorno'){
      const amount=e.type==='estorno'?-e.cents:e.cents
      result[planned?'plannedSpending':'spending']+=amount
      if(!planned) result.categories.set(e.category,(result.categories.get(e.category)||0)+amount)
    }
  }
  return {...result,balance:result.income-result.spending}
}
export function scheduleEntries(entry,kind,count,asOf,makeId) {
  if(kind==='unico') return [entry]
  if(!Object.hasOwn(repeatLabels,kind)||!dateOK(entry.date)||!Number.isInteger(count)||count<2||count>maxRepeats){
    throw new Error('Informe uma data e uma quantidade válida de meses.')
  }
  if(kind==='parcelado'&&entry.cents<count){
    throw new Error('O valor total precisa ser suficiente para que cada parcela tenha ao menos um centavo.')
  }
  const day=Number(entry.date.slice(-2))
  const [year,month]=entry.date.split('-').map(Number)
  const base=Math.floor(entry.cents/count)
  const extra=entry.cents%count
  return Array.from({length:count},(_,offset)=>{
    const date=new Date(entry.date+'T12:00:00Z')
    date.setUTCFullYear(year,month-1+offset,1)
    const lastDay=new Date(date)
    lastDay.setUTCMonth(lastDay.getUTCMonth()+1,0)
    date.setUTCDate(Math.min(day,lastDay.getUTCDate()))
    const iso=date.toISOString().slice(0,10)
    return {
      ...entry,
      id:offset===0?entry.id:makeId(),
      date:iso,
      status:isPlanned(entry)||iso>asOf?'previsto':'realizado',
      cents:kind==='parcelado'?base+(offset<extra?1:0):entry.cents,
      schedule:{kind,index:offset+1,count}
    }
  })
}
export function mergeEntries(data, incoming, preserveEdits = true) {
  const existing=new Map(data.entries.map(e=>[e.id,e]))
  const removed=new Set(data.removed ?? [])
  const matched=new Set(data.entries.flatMap(e=>e.matchedIds??[]))
  let added=0, updated=0
  for(const entry of incoming) {
    if(!entryOK(entry) || removed.has(entry.id) || matched.has(entry.id)) continue
    const previous=existing.get(entry.id)
    if(!previous) {
      if(entry.matchedIds?.some(id=>existing.has(id)||matched.has(id)||removed.has(id))) continue
      existing.set(entry.id,entry)
      for(const id of entry.matchedIds??[]) matched.add(id)
      added++
    } else if (!preserveEdits || previous.source === 'banco') {
      const next={...previous, ...entry, ...previous.overrides}
      if(JSON.stringify(next)!==JSON.stringify(previous)) {
        existing.set(entry.id,next)
        updated++
      }
    }
  }
  return {entries:[...existing.values()],added,updated}
}
export function parseAmount(text) {
  const value = String(text).trim().replace(/^R\$\s*/i,'').replace(/\s/g,'')
  const grouped=/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(value)
  if(!grouped&&!/^\d+(?:[.,]\d{1,2})?$/.test(value)) return 0
  const form=(grouped?value.replaceAll('.',''):value).replace(',','.')
  const cents=Math.round(Number(form)*100)
  return Number.isSafeInteger(cents) && cents<=10_000_000_000 ? cents : 0
}
