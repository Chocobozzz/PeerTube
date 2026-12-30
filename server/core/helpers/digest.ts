// Imported by a worker thread: avoid heavy imports
import { createHash } from 'crypto'

export function buildDigest (body: any) {
  const rawBody = typeof body === 'string' || Buffer.isBuffer(body)
    ? body
    : JSON.stringify(body)

  return 'SHA-256=' + createHash('sha256').update(rawBody).digest('base64')
}
