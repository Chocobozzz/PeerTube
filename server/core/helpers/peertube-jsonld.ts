import { arrayify, omit, pick } from '@peertube/peertube-core-utils'
import { sha256 } from '@peertube/peertube-node-utils'
import { ACTIVITY_PUB } from '@server/initializers/constants.js'
import { createSign, createVerify } from 'crypto'
import cloneDeep from 'lodash-es/cloneDeep.js'
import { MActor } from '../types/models/index.js'
import { getAllContext } from './activity-pub-utils.js'
import { jsonld } from './custom-jsonld-signature.js'
import { isArray } from './custom-validators/misc.js'
import { createLogger } from './logger.js'
import { assertIsInWorkerThread } from './threads.js'

const logger = createLogger()

type ExpressRequest = { body: any }

export type JsonLDSignatureCheckResult = { verified: boolean, body: any }
export type JsonLDSignatureChecker = (options: { publicKey: string, body: any }) => Promise<JsonLDSignatureCheckResult>

export async function compactJSONLDAndCheckSignature (
  fromActor: MActor,
  req: ExpressRequest,
  checker: JsonLDSignatureChecker = checkJsonLDSignature
): Promise<boolean> {
  const { verified, body } = await checker({ publicKey: fromActor.publicKey, body: req.body })

  req.body = body

  return verified
}

// Compaction and canonicalization run before the signature is verified, so the body is not trusted
// Run it in a worker thread, that bounds its time and memory
export async function checkJsonLDSignature (options: {
  publicKey: string
  body: any
}): Promise<JsonLDSignatureCheckResult> {
  const { publicKey, body } = options

  if (body.signature?.type !== 'RsaSignature2017') {
    logger.warn('Unknown JSON LD signature %s.', body.signature?.type)

    return { verified: false, body }
  }

  // URDNA2015 canonicalization of the whole body is ~O(n²) in the number of blank nodes
  // It runs before the signature is verified, so bound the input size before canonicalizing
  const bodySize = Buffer.byteLength(JSON.stringify(body))
  if (bodySize > ACTIVITY_PUB.CHECK_JSON_LD_SIGNATURE.MAX_BODY_SIZE) {
    logger.warn(
      'Refusing to check JSON-LD signature of a %d bytes body (max: %d).',
      bodySize,
      ACTIVITY_PUB.CHECK_JSON_LD_SIGNATURE.MAX_BODY_SIZE
    )

    return { verified: false, body }
  }

  const unsupported = getUnsupportedJsonLDInput(body)
  if (unsupported) {
    logger.warn('Refusing to check JSON-LD signature of a body with an unsupported structure: %s.', unsupported)

    return { verified: false, body }
  }

  return checkRSA2017Signature(publicKey, body)
}

// Core signature verification logic (canonicalization + RSA check)
async function checkRSA2017Signature (publicKey: string, originalBody: any): Promise<{
  verified: boolean
  body: any
}> {
  const compacted = await jsonldCompact(omit(originalBody, [ 'signature' ]))

  // Check the structure before fixCompacted, that rewrites some values depending on their position in the original body
  const invalidKeys = containInvalidJsonldKeys(compacted)
  const ambiguous = !invalidKeys && isAmbiguousJsonldStructure(compacted)

  fixCompacted(originalBody, compacted)

  const body = { ...compacted, signature: originalBody.signature }

  if (invalidKeys) {
    logger.warn('JSON-LD @included, @graph, @reverse or @index are not supported')
    return { verified: false, body }
  }

  if (ambiguous) {
    logger.warn('Ambiguous JSON-LD structure is not supported')
    return { verified: false, body }
  }

  let documentHash: string
  let optionsHash: string

  try {
    ;[ documentHash, optionsHash ] = await Promise.all([
      hashObject(compacted),
      createSignatureHash(body.signature)
    ])
  } catch (err) {
    // Canonicalization is aborted if it exceeds its work factor or timeout: the signature cannot be verified
    logger.warn('Cannot canonicalize JSON-LD object to check its signature: %s.', err.message)
    return { verified: false, body }
  }

  const toVerify = optionsHash + documentHash

  const verify = createVerify('RSA-SHA256')
  verify.update(toVerify, 'utf8')

  const verified = verify.verify(publicKey, body.signature.signatureValue, 'base64')

  return { verified, body }
}

function fixCompacted (original: any, compacted: any, depth = 1) {
  if (depth > 20) return
  if (!original || !compacted) return

  for (const [ k, v ] of Object.entries(original)) {
    if (k === '@context' || k === 'signature') continue
    if (FORBIDDEN_KEYS.has(k)) continue
    if (v === undefined || v === null) continue

    // Don't read inherited properties (Object.prototype, constructor...)
    if (!Object.hasOwn(compacted, k)) continue

    const cv = compacted[k]
    if (cv === undefined || cv === null) continue

    if (typeof v === 'string') {
      if (v === 'https://www.w3.org/ns/activitystreams#Public' && cv === 'as:Public') {
        compacted[k] = v
      }
    }

    // The public collection in the array is fixed by the recursion below
    if (isArray(v) && !isArray(cv)) {
      compacted[k] = [ cv ]
    }

    if (typeof v === 'object') {
      fixCompacted(original[k], compacted[k], depth + 1)
    }
  }
}

export async function signJsonLDObject<T> (options: {
  byActor: { url: string, privateKey: string }
  data: T
  disableWorkerThreadAssertion?: boolean
  created?: Date
}) {
  const { byActor, data, disableWorkerThreadAssertion = false, created = new Date() } = options

  if (!disableWorkerThreadAssertion) assertIsInWorkerThread()

  const signature = {
    type: 'RsaSignature2017',
    creator: byActor.url,
    created: created.toISOString()
  }

  const [ documentHash, optionsHash ] = await Promise.all([
    createDocWithoutSignatureHash(data),
    createSignatureHash(signature)
  ])

  const toSign = optionsHash + documentHash

  const sign = createSign('RSA-SHA256')
  sign.update(toSign, 'utf8')

  const signatureValue = sign.sign(byActor.privateKey, 'base64')
  Object.assign(signature, { signatureValue })

  return Object.assign(data, { signature })
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

async function hashObject (obj: any): Promise<any> {
  const res = await jsonldNormalize(obj)

  return sha256(res)
}

function jsonldCompact (obj: any) {
  return (jsonld as any).promises.compact(obj, getAllContext())
}

function jsonldNormalize (obj: any) {
  return (jsonld as any).promises.normalize(obj, {
    safe: true,
    format: 'application/n-quads',
    canonizeOptions: {
      algorithm: 'URDNA2015',
      // Explicitly bound the work rdf-canonize does on indistinguishable blank nodes
      maxWorkFactor: 1,
      // Also bound canonicalization by wall-clock time, in case maxWorkFactor is not enough
      signal: AbortSignal.timeout(ACTIVITY_PUB.CHECK_JSON_LD_SIGNATURE.CANONIZE_TIMEOUT)
    }
  })
}

// ---------------------------------------------------------------------------

// Only hash known options: the signature must not be able to provide its own JSON-LD context or terms
function createSignatureHash (signature: any) {
  return hashObject({
    '@context': [
      'https://w3id.org/security/v1',
      { RsaSignature2017: 'https://w3id.org/security#RsaSignature2017' }
    ],

    ...pick(signature, [ 'creator', 'created', 'domain', 'nonce' ])
  })
}

function createDocWithoutSignatureHash (doc: any) {
  const docWithoutSignature = cloneDeep(doc)
  delete docWithoutSignature.signature

  return hashObject(docWithoutSignature)
}

// ---------------------------------------------------------------------------

const MAX_DEPTH = 20

// Prevent prototype pollution when walking the original body and the compacted document together
const FORBIDDEN_KEYS = new Set([ '__proto__', 'constructor', 'prototype' ])

// JSON-LD keywords that load remote documents
const FORBIDDEN_CONTEXT_KEYWORDS = new Set([ '@import' ])

// Checked on the original body, before JSON-LD processing
// Nested and scoped contexts make compaction cost grow quadratically: only accept a root context without scoped contexts
function getUnsupportedJsonLDInput (body: any): string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'body is not an object'

  const context = body['@context']
  if (context !== undefined) {
    for (const item of arrayify(context)) {
      if (typeof item === 'string') continue
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return 'invalid @context'

      const unsupported = getUnsupportedInObject(item, { inContext: true, depth: 2 })
      if (unsupported) return unsupported
    }
  }

  for (const key of Object.keys(body)) {
    if (key === '@context') continue
    if (FORBIDDEN_KEYS.has(key)) return `forbidden key ${key}`

    const unsupported = getUnsupportedInObject(body[key], { inContext: false, depth: 2 })
    if (unsupported) return unsupported
  }

  return undefined
}

function getUnsupportedInObject (obj: any, options: { inContext: boolean, depth: number }): string {
  const { inContext, depth } = options

  if (depth > MAX_DEPTH) return 'too deep'
  if (typeof obj !== 'object' || obj === null) return undefined

  if (Array.isArray(obj)) {
    for (const item of obj) {
      const unsupported = getUnsupportedInObject(item, { inContext, depth: depth + 1 })
      if (unsupported) return unsupported
    }

    return undefined
  }

  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return `forbidden key ${key}`

    if (key === '@context') return inContext ? 'scoped @context' : 'nested @context'
    if (inContext && FORBIDDEN_CONTEXT_KEYWORDS.has(key)) return `forbidden context keyword ${key}`

    const unsupported = getUnsupportedInObject(obj[key], { inContext, depth: depth + 1 })
    if (unsupported) return unsupported
  }

  return undefined
}

function containInvalidJsonldKeys (obj: any, depth = 1) {
  if (depth > 20) return true

  if (typeof obj !== 'object' || obj === null) return false

  if (Array.isArray(obj)) {
    return obj.some(item => containInvalidJsonldKeys(item, depth + 1))
  }

  // @index is not part of the RDF dataset, so it is not covered by the signature
  if ('@included' in obj || '@graph' in obj || '@reverse' in obj || '@index' in obj) return true

  return Object.values(obj).some(value => containInvalidJsonldKeys(value, depth + 1))
}

// Language maps of our context: their keys are language tags ("id" for Indonesian), and JSON-LD expansion only accepts strings as values
const LANGUAGE_MAP_TERMS = new Set([ 'contentMap', 'nameMap', 'summaryMap' ])

// Same check as Mastodon (GHSA-5j82-r5fw-73xp)
// Run on the document compacted against our context, before fixCompacted
function isAmbiguousJsonldStructure (obj: any, descriptions = new Map<string, string>(), knownTerm = false, depth = 1): boolean {
  if (depth > 20) return true

  if (typeof obj !== 'object' || obj === null) return false

  if (Array.isArray(obj)) {
    return obj.some(item => isAmbiguousJsonldStructure(item, descriptions, knownTerm, depth + 1))
  }

  if ('@value' in obj) {
    // @direction is not allowed either: without rdfDirection, safe mode canonicalization refuses it
    return knownTerm && Object.keys(obj).some(k => k !== '@value' && k !== '@language')
  }

  const id = obj['id'] ?? obj['@id']
  const members = Object.keys(obj).filter(k => k !== 'id' && k !== '@id' && k !== '@context')

  if (typeof id === 'string' && members.length !== 0) {
    // Only the root has a @context
    const description = JSON.stringify(omit(obj, [ '@context' ]))
    const existingDescription = descriptions.get(id)

    if (existingDescription !== undefined) return existingDescription !== description

    descriptions.set(id, description)
  }

  // Keys of a document compacted against our context are either our terms, or contain a colon
  // Values of a list or a set belong to the parent term
  return members.some(key => {
    if (LANGUAGE_MAP_TERMS.has(key)) return false

    const isKnownTerm = key === '@list' || key === '@set'
      ? knownTerm
      : !key.startsWith('@') && !key.includes(':')

    return isAmbiguousJsonldStructure(obj[key], descriptions, isKnownTerm, depth + 1)
  })
}
