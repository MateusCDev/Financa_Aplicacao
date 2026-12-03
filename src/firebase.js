import { initializeApp } from 'firebase/app'
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'firebase/auth'
import {
  getFirestore,
  doc,
  collection,
  getDoc,
  getDocs,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  writeBatch,
  onSnapshot,
  query,
  where,
  serverTimestamp
} from 'firebase/firestore'
import firebaseConfig from '../firebase-applet-config.json'
import { entryOK, empty } from './model.js'

const app = initializeApp(firebaseConfig)
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId)
export const auth = getAuth(app)
export const firebaseMeta = {
  projectId: firebaseConfig.projectId,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId
}

export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
})

export function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo))
  throw new Error(JSON.stringify(errInfo))
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'))
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.')
    }
  }
}
testConnection()

function fnv1aHex(input, seed) {
  let hash = seed >>> 0
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

export function docIdFor(prefix, raw) {
  const text = String(raw ?? '')
  return `${prefix}_${fnv1aHex(text, 2166136261)}${fnv1aHex(text, 333555777)}`
}

export function isAuthorizedUser(user, authorizedEmail) {
  if (!user || user.emailVerified !== true || typeof user.email !== 'string') return false
  const target = String(authorizedEmail ?? '').trim().toLowerCase()
  if (!target) return false
  return user.email.trim().toLowerCase() === target
}

const ensuredUids = new Set()
const householdPromises = new Map()

export function formatAuthError(error) {
  const code = error?.code || ''
  const messages = {
    'auth/popup-closed-by-user': 'Login cancelado antes de concluir.',
    'auth/cancelled-popup-request': 'Outra janela de login já estava aberta. Tente novamente.',
    'auth/popup-blocked': 'O navegador bloqueou a janela do Google. Permita pop-ups para este endereço e tente novamente.',
    'auth/unauthorized-domain': 'Este domínio ainda não está autorizado no Firebase Authentication.',
    'auth/operation-not-allowed': 'O provedor Google não está habilitado no Firebase Authentication.',
    'auth/network-request-failed': 'Falha de rede ao falar com o Google. Verifique sua conexão e tente novamente.'
  }
  if (code && Object.hasOwn(messages, code)) return `${messages[code]} (${code})`
  const msg = error instanceof Error ? error.message : String(error ?? '')
  return msg || 'Não foi possível entrar com Google.'
}

export async function signInWithGoogle(authorizedEmail) {
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  const credential = await signInWithPopup(auth, provider)
  const user = credential.user
  if (!isAuthorizedUser(user, authorizedEmail)) {
    await signOut(auth).catch(() => {})
    throw new Error(`Acesso restrito ao e-mail autorizado (${authorizedEmail}). Conta usada: ${user?.email || 'desconhecida'}.`)
  }
  return user
}

export async function signOutGoogle() {
  ensuredUids.clear()
  householdPromises.clear()
  await signOut(auth)
}

export function onAuthChange(callback) {
  return onAuthStateChanged(auth, callback)
}

export async function getIdToken(forceRefresh = false) {
  if (!auth.currentUser) return null
  return auth.currentUser.getIdToken(forceRefresh)
}

export async function ensureHousehold(user) {
  if (ensuredUids.has(user.uid)) return
  if (householdPromises.has(user.uid)) return householdPromises.get(user.uid)
  const promise = (async () => {
    const path = `households/${user.uid}`
    const ref = doc(db, 'households', user.uid)
    try {
      const snap = await getDoc(ref)
      if (!snap.exists()) {
        await setDoc(ref, {
          ownerUid: user.uid,
          ownerEmail: user.email.trim().toLowerCase(),
          version: 1,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        })
      }
      ensuredUids.add(user.uid)
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path)
    } finally {
      householdPromises.delete(user.uid)
    }
  })()
  householdPromises.set(user.uid, promise)
  return promise
}

function serializeEntry(uid, entry, isUpdate) {
  const base = {
    ownerUid: uid,
    entryId: String(entry.id).slice(0, 350),
    description: String(entry.description).slice(0, 250),
    date: String(entry.date ?? '').slice(0, 10),
    category: String(entry.category).slice(0, 250),
    type: entry.type,
    person: String(entry.person).slice(0, 250),
    account: String(entry.account ?? '').slice(0, 250),
    cents: Math.trunc(Number(entry.cents)),
    source: entry.source,
    payment: entry.payment ?? '',
    status: entry.status ?? 'realizado',
    updatedAt: serverTimestamp()
  }
  if (!isUpdate) base.createdAt = serverTimestamp()

  const optionalKeys = ['legacyMonth', 'schedule', 'matchedIds', 'reconciliation', 'overrides']
  for (const key of optionalKeys) {
    if (entry[key] !== undefined && entry[key] !== null) {
      base[key] = entry[key]
    } else if (isUpdate) {
      base[key] = deleteField()
    }
  }
  if (isUpdate) {
    delete base.ownerUid
    delete base.entryId
  }
  return base
}

function deserializeEntry(docData) {
  const entry = {
    id: docData.entryId,
    description: docData.description,
    date: docData.date ?? '',
    category: docData.category,
    type: docData.type,
    person: docData.person,
    account: docData.account ?? '',
    cents: docData.cents,
    source: docData.source
  }
  if (docData.payment) entry.payment = docData.payment
  if (docData.status && docData.status !== 'realizado') entry.status = docData.status
  if (docData.legacyMonth != null) entry.legacyMonth = docData.legacyMonth
  if (docData.schedule != null) entry.schedule = docData.schedule
  if (Array.isArray(docData.matchedIds) && docData.matchedIds.length) entry.matchedIds = docData.matchedIds
  if (docData.reconciliation != null) entry.reconciliation = docData.reconciliation
  if (docData.overrides != null) entry.overrides = docData.overrides
  return entry
}

function canonicalEntryJson(entry) {
  const normalized = {
    id: entry.id,
    description: entry.description,
    date: entry.date ?? '',
    category: entry.category,
    type: entry.type,
    person: entry.person,
    account: entry.account ?? '',
    cents: entry.cents,
    source: entry.source,
    payment: entry.payment ?? '',
    status: entry.status ?? 'realizado',
    legacyMonth: entry.legacyMonth ?? null,
    schedule: entry.schedule ?? null,
    matchedIds: entry.matchedIds ?? null,
    reconciliation: entry.reconciliation ?? null,
    overrides: entry.overrides ?? null
  }
  return JSON.stringify(normalized)
}

export function createEmptyRemoteIndex() {
  return {
    members: new Map(),
    entries: new Map(),
    budgets: new Map(),
    removed: new Map()
  }
}

function buildStateFromIndex(index) {
  const entries = []
  for (const item of index.entries.values()) {
    if (entryOK(item)) entries.push(item)
  }
  const budgets = [...index.budgets.values()]
  const people = [...index.members.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'))
  const removed = [...index.removed.values()].sort()
  return { version: 1, entries, budgets, people, removed }
}

export async function loadCloudState(uid) {
  const index = createEmptyRemoteIndex()
  const subcollections = ['members', 'entries', 'budgets', 'removed']
  for (const sub of subcollections) {
    const path = `households/${uid}/${sub}`
    try {
      const q = query(collection(db, 'households', uid, sub), where('ownerUid', '==', uid))
      const snap = await getDocs(q)
      snap.forEach(docSnap => {
        const d = docSnap.data()
        if (sub === 'members' && typeof d.name === 'string') index.members.set(docSnap.id, d.name)
        if (sub === 'entries') {
          const parsed = deserializeEntry(d)
          if (entryOK(parsed)) index.entries.set(docSnap.id, parsed)
        }
        if (sub === 'budgets') index.budgets.set(docSnap.id, { month: d.month, category: d.category, cents: d.cents })
        if (sub === 'removed' && typeof d.entryId === 'string') index.removed.set(docSnap.id, d.entryId)
      })
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path)
    }
  }
  return { state: buildStateFromIndex(index), index }
}

export function subscribeCloudState(uid, onUpdate, onError) {
  const index = createEmptyRemoteIndex()
  const ready = new Set()
  const subs = ['members', 'entries', 'budgets', 'removed']
  const unsubs = subs.map(sub => {
    const path = `households/${uid}/${sub}`
    const q = query(collection(db, 'households', uid, sub), where('ownerUid', '==', uid))
    return onSnapshot(
      q,
      snap => {
        index[sub].clear()
        snap.forEach(docSnap => {
          const d = docSnap.data()
          if (sub === 'members' && typeof d.name === 'string') index.members.set(docSnap.id, d.name)
          if (sub === 'entries') {
            const parsed = deserializeEntry(d)
            if (entryOK(parsed)) index.entries.set(docSnap.id, parsed)
          }
          if (sub === 'budgets') index.budgets.set(docSnap.id, { month: d.month, category: d.category, cents: d.cents })
          if (sub === 'removed' && typeof d.entryId === 'string') index.removed.set(docSnap.id, d.entryId)
        })
        ready.add(sub)
        if (ready.size === subs.length) {
          onUpdate({ state: buildStateFromIndex(index), index, fromCache: snap.metadata.fromCache })
        }
      },
      error => {
        try {
          handleFirestoreError(error, OperationType.LIST, path)
        } catch (wrapped) {
          if (onError) onError(wrapped)
        }
      }
    )
  })
  return () => {
    for (const unsub of unsubs) unsub()
  }
}

export async function syncCloudState(uid, nextState, remoteIndex) {
  const safeState = nextState ?? empty()
  const ops = []

  // 1. Family members
  const desiredMembers = new Map()
  for (const name of safeState.people ?? []) {
    const trimmed = String(name).trim().slice(0, 80)
    if (trimmed) desiredMembers.set(docIdFor('mem', trimmed), trimmed)
  }
  for (const [docId, name] of desiredMembers) {
    const existing = remoteIndex.members.get(docId)
    const ref = doc(db, 'households', uid, 'members', docId)
    if (existing === undefined) {
      ops.push({ type: 'set', ref, data: { ownerUid: uid, name, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }, path: `households/${uid}/members/${docId}` })
    } else if (existing !== name) {
      ops.push({ type: 'update', ref, data: { name, updatedAt: serverTimestamp() }, path: `households/${uid}/members/${docId}` })
    }
  }
  for (const docId of remoteIndex.members.keys()) {
    if (!desiredMembers.has(docId)) {
      ops.push({ type: 'delete', ref: doc(db, 'households', uid, 'members', docId), path: `households/${uid}/members/${docId}` })
    }
  }

  // 2. Entries
  const desiredEntries = new Map()
  for (const entry of safeState.entries ?? []) {
    if (!entryOK(entry)) continue
    desiredEntries.set(docIdFor('ent', entry.id), entry)
  }
  for (const [docId, entry] of desiredEntries) {
    const existing = remoteIndex.entries.get(docId)
    const ref = doc(db, 'households', uid, 'entries', docId)
    if (!existing) {
      ops.push({ type: 'set', ref, data: serializeEntry(uid, entry, false), path: `households/${uid}/entries/${docId}` })
    } else if (canonicalEntryJson(existing) !== canonicalEntryJson(entry)) {
      ops.push({ type: 'update', ref, data: serializeEntry(uid, entry, true), path: `households/${uid}/entries/${docId}` })
    }
  }
  for (const docId of remoteIndex.entries.keys()) {
    if (!desiredEntries.has(docId)) {
      ops.push({ type: 'delete', ref: doc(db, 'households', uid, 'entries', docId), path: `households/${uid}/entries/${docId}` })
    }
  }

  // 3. Budgets
  const desiredBudgets = new Map()
  for (const budget of safeState.budgets ?? []) {
    const docId = docIdFor('bdg', `${budget.month}|${budget.category}`)
    desiredBudgets.set(docId, budget)
  }
  for (const [docId, budget] of desiredBudgets) {
    const existing = remoteIndex.budgets.get(docId)
    const ref = doc(db, 'households', uid, 'budgets', docId)
    if (!existing) {
      ops.push({
        type: 'set',
        ref,
        data: {
          ownerUid: uid,
          month: budget.month,
          category: String(budget.category).slice(0, 250),
          cents: Math.trunc(Number(budget.cents)),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        },
        path: `households/${uid}/budgets/${docId}`
      })
    } else if (existing.cents !== budget.cents) {
      ops.push({
        type: 'update',
        ref,
        data: { cents: Math.trunc(Number(budget.cents)), updatedAt: serverTimestamp() },
        path: `households/${uid}/budgets/${docId}`
      })
    }
  }
  for (const docId of remoteIndex.budgets.keys()) {
    if (!desiredBudgets.has(docId)) {
      ops.push({ type: 'delete', ref: doc(db, 'households', uid, 'budgets', docId), path: `households/${uid}/budgets/${docId}` })
    }
  }

  // 4. Removed tombstones
  const desiredRemoved = new Map()
  for (const id of safeState.removed ?? []) {
    const trimmed = String(id).slice(0, 350)
    if (trimmed) desiredRemoved.set(docIdFor('rem', trimmed), trimmed)
  }
  for (const [docId, entryId] of desiredRemoved) {
    if (!remoteIndex.removed.has(docId)) {
      ops.push({
        type: 'set',
        ref: doc(db, 'households', uid, 'removed', docId),
        data: { ownerUid: uid, entryId, createdAt: serverTimestamp() },
        path: `households/${uid}/removed/${docId}`
      })
    }
  }
  for (const docId of remoteIndex.removed.keys()) {
    if (!desiredRemoved.has(docId)) {
      ops.push({ type: 'delete', ref: doc(db, 'households', uid, 'removed', docId), path: `households/${uid}/removed/${docId}` })
    }
  }

  if (!ops.length) return 0

  const chunkSize = 400
  for (let i = 0; i < ops.length; i += chunkSize) {
    const slice = ops.slice(i, i + chunkSize)
    const batch = writeBatch(db)
    for (const op of slice) {
      if (op.type === 'set') batch.set(op.ref, op.data)
      else if (op.type === 'update') batch.update(op.ref, op.data)
      else batch.delete(op.ref)
    }
    try {
      await batch.commit()
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, slice[0]?.path ?? `households/${uid}`)
    }
  }

  // Update local mirror of remoteIndex after successful commits
  remoteIndex.members = desiredMembers
  remoteIndex.entries = desiredEntries
  remoteIndex.budgets = desiredBudgets
  remoteIndex.removed = desiredRemoved
  return ops.length
}

const UUID_REGEX = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

function parseBankConnectionDoc(docSnap) {
  const d = docSnap.data()
  if (!d || typeof d.itemId !== 'string' || !UUID_REGEX.test(d.itemId)) return null
  const person = typeof d.person === 'string' ? d.person.trim().slice(0, 80) : ''
  if (!person) return null
  const connectorName = typeof d.connectorName === 'string' ? d.connectorName.trim().slice(0, 120) : ''
  return { id: d.itemId, person, connectorName }
}

export async function loadBankConnections(uid) {
  const path = `households/${uid}/bankConnections`
  try {
    const q = query(collection(db, 'households', uid, 'bankConnections'), where('ownerUid', '==', uid))
    const snap = await getDocs(q)
    const list = []
    snap.forEach(docSnap => {
      const parsed = parseBankConnectionDoc(docSnap)
      if (parsed) list.push(parsed)
    })
    return list.sort((a, b) => (a.connectorName || a.person).localeCompare(b.connectorName || b.person, 'pt-BR'))
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path)
  }
}

export function subscribeBankConnections(uid, onUpdate, onError) {
  const path = `households/${uid}/bankConnections`
  const q = query(collection(db, 'households', uid, 'bankConnections'), where('ownerUid', '==', uid))
  return onSnapshot(
    q,
    snap => {
      const list = []
      snap.forEach(docSnap => {
        const parsed = parseBankConnectionDoc(docSnap)
        if (parsed) list.push(parsed)
      })
      list.sort((a, b) => (a.connectorName || a.person).localeCompare(b.connectorName || b.person, 'pt-BR'))
      onUpdate(list)
    },
    error => {
      try {
        handleFirestoreError(error, OperationType.LIST, path)
      } catch (wrapped) {
        if (onError) onError(wrapped)
      }
    }
  )
}

export async function saveBankConnection(uid, connection) {
  const itemId = String(connection?.id ?? '').trim()
  const person = String(connection?.person ?? '').trim().slice(0, 80)
  const connectorName = String(connection?.connectorName ?? '').trim().slice(0, 120)
  if (!UUID_REGEX.test(itemId) || !person) {
    throw new Error('Dados da conexão bancária inválidos.')
  }
  const docId = docIdFor('bnk', itemId)
  const path = `households/${uid}/bankConnections/${docId}`
  const ref = doc(db, 'households', uid, 'bankConnections', docId)
  try {
    const existing = await getDoc(ref)
    if (existing.exists()) {
      await updateDoc(ref, {
        person,
        connectorName,
        updatedAt: serverTimestamp()
      })
    } else {
      await setDoc(ref, {
        ownerUid: uid,
        itemId,
        person,
        connectorName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      })
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path)
  }
}

export async function deleteBankConnection(uid, itemId) {
  const cleanId = String(itemId ?? '').trim()
  if (!UUID_REGEX.test(cleanId)) return
  const docId = docIdFor('bnk', cleanId)
  const path = `households/${uid}/bankConnections/${docId}`
  try {
    await deleteDoc(doc(db, 'households', uid, 'bankConnections', docId))
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path)
  }
}
