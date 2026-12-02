export const months = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']
export const categories = ['Moradia','Alimentação','Transporte','Saúde','Educação','Lazer','Compras','Assinaturas','Contas da casa','Cartão','Salário','Transferências','Outros']
export const household = 'Casa'
export const money = new Intl.NumberFormat('pt-BR', {style:'currency',currency:'BRL'})
export const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()
export const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Sao_Paulo'}).format(new Date())
export const empty = () => ({version:1, entries:[], budgets:[], people:[], removed:[]})
export const dateOK = date => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date
export const periodOf = entry => entry.date ? entry.date.slice(0,7) : entry.legacyMonth ? 'hist-' + String(entry.legacyMonth).padStart(2,'0') : 'sem-data'
export const monthLabel = period => {
  if(period === 'all') return 'Todos os períodos'
  if(period === 'sem-data') return 'Sem data'
  if(period.startsWith('hist-')) return months[Number(period.slice(5))-1] + ' (sem ano)'
  return months[Number(period.slice(5))-1] + ' de ' + period.slice(0,4)
}
export function entryOK(e) {
  return e && typeof e.id === 'string' && e.id.length > 0 && e.id.length <= 350
    && [e.description,e.person,e.category,e.account].every(s => typeof s === 'string' && s.length <= 250)
    && !!e.description && !!e.person && !!e.category
    && ['receita','despesa','transferencia','estorno'].includes(e.type)
    && ['manual','excel','banco','demo'].includes(e.source)
    && Number.isSafeInteger(e.cents) && e.cents > 0 && e.cents <= 10_000_000_000
    && typeof e.date === 'string' && (!e.date || dateOK(e.date))
    && (e.legacyMonth == null || Number.isInteger(e.legacyMonth) && e.legacyMonth >= 1 && e.legacyMonth <= 12)
}
export function validState(data) {
  return data?.version === 1 && Array.isArray(data.entries) && data.entries.length <= 8000 && data.entries.every(entryOK)
    && Array.isArray(data.budgets) && data.budgets.length <= 1000 && data.budgets.every(b => b && /^\d{4}-(0[1-9]|1[0-2])$/.test(b.month) && typeof b.category === 'string' && b.category.length <= 250 && Number.isSafeInteger(b.cents) && b.cents > 0 && b.cents <= 10_000_000_000)
    && Array.isArray(data.people) && data.people.length <= 100 && data.people.every(p => typeof p === 'string' && p.length > 0 && p.length <= 80)
    && Array.isArray(data.removed ?? []) && (data.removed ?? []).length <= 8000 && (data.removed ?? []).every(id => typeof id === 'string' && id.length <= 350)
}
export function totals(entries) {
  const result={income:0, spending:0, categories:new Map()}
  for (const e of entries) {
    if(e.type==='receita') result.income += e.cents
    if(e.type==='despesa' || e.type==='estorno') {
      const cents = e.type==='estorno' ? -e.cents : e.cents
      result.spending += cents
      result.categories.set(e.category,(result.categories.get(e.category)||0)+cents)
    }
  }
  return {...result, balance:result.income-result.spending}
}
export function mergeEntries(data, incoming, preserveEdits = true) {
  const existing=new Map(data.entries.map(e=>[e.id,e]))
  const removed=new Set(data.removed ?? [])
  let added=0, updated=0
  for(const entry of incoming) {
    if(!entryOK(entry) || removed.has(entry.id)) continue
    const previous=existing.get(entry.id)
    if(!previous) {
      existing.set(entry.id,entry)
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
  const form = value.includes(',') ? value.replace(/\./g,'').replace(',','.') : value
  if (!/^\d+(?:\.\d{1,2})?$/.test(form)) return 0
  const cents=Math.round(Number(form)*100)
  return Number.isSafeInteger(cents) && cents <= 10_000_000_000 ? cents : 0
}
