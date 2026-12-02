import { dateOK, entryOK, isCardSummary, isPlanned, mergeEntries, normalize } from './model.js'

function origin(id) {
  return id.split(':',1)[0]
}

export function isCardDetail(entry) {
  return entry.payment==='cartao' && !isCardSummary(entry) && [entry.id,...(entry.matchedIds??[])]
    .some(id=>['banco','extrato'].includes(origin(id)))
}

function purchaseKey(entry) {
  if(isCardSummary(entry) || isPlanned(entry) || !dateOK(entry.date) || !['despesa','estorno'].includes(entry.type)) return ''
  if(!isCardDetail(entry) && (entry.source!=='excel' || entry.payment && entry.payment!=='cartao')) return ''
  const description=normalize(entry.description).replace(/[^\p{L}\p{N}]+/gu,' ').trim()
  const account=normalize(entry.account), person=normalize(entry.person)
  if(!description || !account || !person) return ''
  return JSON.stringify([entry.date,entry.type,entry.cents,description,account,person])
}

function groupPurchases(entries) {
  const groups=new Map()
  for(const entry of entries){
    const key=purchaseKey(entry)
    if(!key) continue
    const group=groups.get(key)??[]
    group.push(entry)
    groups.set(key,group)
  }
  return groups
}

export function mergeImportedEntries(data,incoming) {
  const valid=Array.from(new Map(incoming.filter(entryOK).map(entry=>[entry.id,entry])).values())
  const known=new Set([...(data.removed??[]),...data.entries.flatMap(entry=>[entry.id,...(entry.matchedIds??[])])])
  const current=groupPurchases(data.entries)
  const updates=new Map(), paired=new Set()
  for(const [key,records] of groupPurchases(valid)){
    const matches=current.get(key)
    if(records.length!==1 || matches?.length!==1) continue
    const [entry]=records, [match]=matches
    if(known.has(entry.id) || !(isCardDetail(entry) || isCardDetail(match))) continue
    const matchesIds=match.matchedIds??[]
    if(matchesIds.length>=2 || [match.id,...matchesIds].some(id=>origin(id)===origin(entry.id))) continue
    updates.set(match.id,{...match,payment:'cartao',matchedIds:[...matchesIds,entry.id]})
    paired.add(entry.id)
  }
  const base={...data,entries:data.entries.map(entry=>updates.get(entry.id)??entry)}
  return {...mergeEntries(base,valid),paired:paired.size}
}

export function compareStatement(entries,range) {
  let count=0, cents=0
  for(const entry of entries){
    if(entry.account!==range.account || entry.person!==range.person || !entry.date || entry.date<range.from || entry.date>range.to) continue
    if(isPlanned(entry) || !isCardDetail(entry) || !['despesa','estorno'].includes(entry.type)) continue
    count++
    cents+=entry.type==='estorno'?-entry.cents:entry.cents
  }
  return {count,cents}
}

export function overlapsReconciliation(entries,id,range) {
  return entries.some(entry=>{
    const previous=entry.reconciliation
    return entry.id!==id && previous && previous.account===range.account && previous.person===range.person && previous.from<=range.to && range.from<=previous.to
  })
}
