import firebaseConfig from '../firebase-applet-config.json'

const JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
const textEncoder = new TextEncoder()

let cachedKeys = null
let cacheExpiresAt = 0

function decodeBase64Url(segment) {
  if (typeof segment !== 'string' || !/^[A-Za-z0-9\-_]+$/.test(segment)) return null
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/')
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4))
  try {
    const binary = atob(normalized + pad)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

function decodeJsonSegment(segment) {
  const bytes = decodeBase64Url(segment)
  if (!bytes) return null
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return null
  }
}

async function fetchGoogleJwks(forceRefresh = false) {
  const now = Date.now()
  if (!forceRefresh && cachedKeys && now < cacheExpiresAt) {
    return cachedKeys
  }
  const response = await fetch(JWK_URL, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(8_000)
  })
  if (!response.ok) {
    throw new Error('Não foi possível validar as chaves públicas do Firebase.')
  }
  const body = await response.json()
  if (!body || !Array.isArray(body.keys)) {
    throw new Error('Formato inesperado nas chaves públicas do Firebase.')
  }
  const map = new Map()
  for (const jwk of body.keys) {
    if (jwk && typeof jwk.kid === 'string') {
      map.set(jwk.kid, jwk)
    }
  }
  const cacheControl = response.headers.get('cache-control') || ''
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i)
  const ttlSeconds = maxAgeMatch ? Math.min(21_600, Math.max(60, Number(maxAgeMatch[1]))) : 3_600
  cachedKeys = map
  cacheExpiresAt = now + ttlSeconds * 1000
  return map
}

/**
 * Cryptographically verifies a Firebase Auth RS256 ID token against Google's
 * official public JWKs and enforces single-owner verified email access.
 * Requires no IAM permissions or service account keys.
 */
export async function verifyFirebaseOwnerToken(token, authorizedEmail) {
  if (typeof token !== 'string' || !token) return null
  const expectedEmail = String(authorizedEmail ?? '').trim().toLowerCase()
  const projectId = String(firebaseConfig?.projectId ?? '').trim()
  if (!expectedEmail || !projectId) return null

  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [headerPart, payloadPart, signaturePart] = parts
  const header = decodeJsonSegment(headerPart)
  const payload = decodeJsonSegment(payloadPart)
  const signature = decodeBase64Url(signaturePart)
  if (!header || !payload || !signature) return null

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) return null

  const nowSeconds = Math.floor(Date.now() / 1000)
  if (payload.aud !== projectId) return null
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null
  if (typeof payload.sub !== 'string' || payload.sub.length < 1 || payload.sub.length > 128) return null
  if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) return null
  if (typeof payload.iat !== 'number' || payload.iat > nowSeconds + 300) return null
  if (typeof payload.auth_time !== 'number' || payload.auth_time > nowSeconds + 300) return null
  if (payload.email_verified !== true) return null
  if (typeof payload.email !== 'string' || payload.email.trim().toLowerCase() !== expectedEmail) return null

  let jwks = await fetchGoogleJwks(false)
  let jwk = jwks.get(header.kid)
  if (!jwk) {
    jwks = await fetchGoogleJwks(true)
    jwk = jwks.get(header.kid)
  }
  if (!jwk) return null

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  )
  const signingInput = textEncoder.encode(`${headerPart}.${payloadPart}`)
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, signature, signingInput)
  if (!valid) return null

  return {
    uid: payload.sub,
    email: payload.email.trim().toLowerCase()
  }
}
