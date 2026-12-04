import { household, normalize, periodOf, totals, isPlanned } from './model.js'

const STOP_WORDS = new Set([
  'cartao', 'cartoes', 'credito', 'debito', 'conta', 'corrente', 'poupanca',
  'banco', 'bank', 'digital', 'pessoal', 'fatura', 'principal', 'fisico',
  'virtual', 'card', 'credit', 'checking', 'savings', 'account', 'de', 'da', 'do', 'e'
])

function accountTokens(name) {
  return normalize(name)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .filter(token => token.length >= 2 && !STOP_WORDS.has(token))
}

export function loadAccountRules(storageKey) {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) || '{}')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const clean = {}
    for (const [account, person] of Object.entries(raw)) {
      if (typeof account === 'string' && account.trim() && typeof person === 'string' && person.trim()) {
        clean[account.trim()] = person.trim().slice(0, 80)
      }
    }
    return clean
  } catch {
    return {}
  }
}

export function saveAccountRules(storageKey, rules) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(rules))
  } catch {}
}

/**
 * Inspects entries (especially from Excel spreadsheets) to discover which
 * family member owns each card/account, and matches Pluggy/bank accounts
 * against spreadsheet card names.
 */
export function buildAccountInventory(entries, savedRules = {}) {
  const byAccount = new Map()
  const excelOwnersByNorm = new Map()

  for (const e of entries) {
    const account = String(e.account || '').trim()
    if (!account) continue
    if (!byAccount.has(account)) {
      byAccount.set(account, {
        account,
        count: 0,
        sources: new Set(),
        peopleCounts: new Map(),
        spendingCents: 0
      })
    }
    const item = byAccount.get(account)
    item.count++
    item.sources.add(e.source)
    item.peopleCounts.set(e.person, (item.peopleCounts.get(e.person) || 0) + 1)
    if (!e.reconciliation && !isPlanned(e) && (e.type === 'despesa' || e.type === 'estorno')) {
      item.spendingCents += e.type === 'estorno' ? -e.cents : e.cents
    }

    if (e.source === 'excel' && e.person && e.person !== household) {
      const norm = normalize(account)
      if (!excelOwnersByNorm.has(norm)) excelOwnersByNorm.set(norm, { account, tokens: accountTokens(account), counts: new Map() })
      const excelInfo = excelOwnersByNorm.get(norm)
      excelInfo.counts.set(e.person, (excelInfo.counts.get(e.person) || 0) + 1)
    }
  }

  function excelSuggestionFor(accountName) {
    const norm = normalize(accountName)
    const tokens = accountTokens(accountName)
    let best = null

    for (const [excelNorm, info] of excelOwnersByNorm.entries()) {
      let score = 0
      if (excelNorm === norm) score = 100
      else if (excelNorm.length >= 3 && (norm.includes(excelNorm) || excelNorm.includes(norm))) score = 70
      else if (tokens.length && info.tokens.length) {
        const overlap = tokens.filter(t => info.tokens.includes(t))
        if (overlap.length) score = 40 + overlap.length * 15
      }
      if (!score) continue
      const ranked = [...info.counts.entries()].sort((a, b) => b[1] - a[1])
      if (!ranked.length) continue
      const [topPerson, topCount] = ranked[0]
      const totalExcel = ranked.reduce((s, [, c]) => s + c, 0)
      const shared = ranked.length > 1
      if (!best || score > best.score || (score === best.score && topCount > best.topCount)) {
        best = {
          score,
          topCount,
          person: topPerson,
          excelAccount: info.account,
          shared,
          excelPeople: ranked.map(([p]) => p),
          ratio: topCount / totalExcel
        }
      }
    }
    return best
  }

  return [...byAccount.values()]
    .map(item => {
      const peopleRanked = [...item.peopleCounts.entries()].sort((a, b) => b[1] - a[1])
      const currentPerson = peopleRanked.length === 1 ? peopleRanked[0][0] : ''
      const savedPerson = savedRules[item.account] || ''
      const excelMatch = excelSuggestionFor(item.account)
      return {
        account: item.account,
        count: item.count,
        spendingCents: item.spendingCents,
        sources: [...item.sources],
        peopleRanked,
        currentPerson,
        savedPerson,
        excelMatch
      }
    })
    .sort((a, b) => a.account.localeCompare(b.account, 'pt-BR'))
}

export function applyAccountRulesToIncoming(entries, rules) {
  if (!rules || !Object.keys(rules).length) return entries
  return entries.map(entry => {
    const mapped = entry.account && rules[entry.account]
    if (!mapped || mapped === entry.person) return entry
    const next = { ...entry, person: mapped }
    if (entry.source === 'banco') {
      next.overrides = { ...(entry.overrides ?? {}), person: mapped }
    }
    return next
  })
}

export function reassignEntryPerson(entry, nextPerson) {
  if (!nextPerson || entry.person === nextPerson) return entry
  const next = { ...entry, person: nextPerson }
  if (entry.source === 'banco') {
    next.overrides = { ...(entry.overrides ?? {}), person: nextPerson }
  }
  return next
}

export function summarizeByPerson(entries) {
  const map = new Map()
  for (const e of entries) {
    if (e.reconciliation) continue
    if (!map.has(e.person)) map.set(e.person, { person: e.person, entries: [], accounts: new Map() })
    const row = map.get(e.person)
    row.entries.push(e)
    const acc = e.account || 'Sem conta informada'
    if (!isPlanned(e) && (e.type === 'despesa' || e.type === 'estorno')) {
      const delta = e.type === 'estorno' ? -e.cents : e.cents
      row.accounts.set(acc, (row.accounts.get(acc) || 0) + delta)
    }
  }
  return [...map.values()]
    .map(row => {
      const t = totals(row.entries)
      const accounts = [...row.accounts.entries()]
        .filter(([, cents]) => cents !== 0)
        .sort((a, b) => b[1] - a[1])
      return {
        person: row.person,
        count: row.entries.length,
        income: t.income,
        spending: t.spending,
        balance: t.balance,
        plannedSpending: t.plannedSpending,
        accounts
      }
    })
    .sort((a, b) => b.spending - a.spending || a.person.localeCompare(b.person, 'pt-BR'))
}

export function summarizeByMonth(entries) {
  const map = new Map()
  const allPeople = new Set()
  for (const e of entries) {
    const p = periodOf(e)
    if (!map.has(p)) map.set(p, [])
    map.get(p).push(e)
    if (!e.reconciliation && e.person) allPeople.add(e.person)
  }
  const people = [...allPeople].sort((a, b) => a.localeCompare(b, 'pt-BR'))
  const rows = [...map.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([period, list]) => {
      const t = totals(list)
      const byPerson = new Map()
      for (const e of list) {
        if (e.reconciliation || isPlanned(e)) continue
        if (e.type === 'despesa' || e.type === 'estorno') {
          const delta = e.type === 'estorno' ? -e.cents : e.cents
          byPerson.set(e.person, (byPerson.get(e.person) || 0) + delta)
        }
      }
      return {
        period,
        count: list.length,
        income: t.income,
        spending: t.spending,
        balance: t.balance,
        byPerson
      }
    })
  return { people, rows }
}
