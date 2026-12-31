import { sha256 } from '@peertube/peertube-node-utils'
import { ipKeyGenerator } from 'express-rate-limit'
import { CONFIG } from '../../initializers/config.js'
import { getHash, removeValue, runReleaseLoginAttempt, runReserveLoginAttempt } from './redis-client.js'

// Failures are tracked per source IP
// Each IP's contribution to the account lock is capped at MAX_PER_IP so a single IP cannot lock an account by themselves
//
// The attempt is counted as a failure before being checked, so parallel requests cannot exceed the limit
// It must be released if it is not a failure
export async function reserveLoginAttempt (userId: number, ip: string) {
  const failures = await runReserveLoginAttempt({
    key: generateLoginFailureKey(userId),
    field: generateLoginFailureIPField(ip),
    maxFailures: CONFIG.RATES_LIMIT.LOGIN_LOCKOUT.MAX,
    maxPerIP: CONFIG.RATES_LIMIT.LOGIN_LOCKOUT.MAX_PER_IP,
    windowMs: CONFIG.RATES_LIMIT.LOGIN_LOCKOUT.WINDOW_MS
  })

  // Let the caller know the (capped) total so it can detect the exact failure that triggers the lock
  return { locked: failures === -1, failures }
}

export function releaseLoginAttempt (userId: number, ip: string) {
  return runReleaseLoginAttempt({ key: generateLoginFailureKey(userId), field: generateLoginFailureIPField(ip) })
}

export async function getLoginFailures (userId: number) {
  const failuresPerIP = await getHash(generateLoginFailureKey(userId))

  return Object.values(failuresPerIP).reduce((total, value) => {
    return total + Math.min(parseInt(value, 10), CONFIG.RATES_LIMIT.LOGIN_LOCKOUT.MAX_PER_IP)
  }, 0)
}

export function deleteLoginFailures (userId: number) {
  return removeValue(generateLoginFailureKey(userId))
}

// ---------------------------------------------------------------------------

function generateLoginFailureKey (userId: number) {
  return 'login-failure-' + userId
}

function generateLoginFailureIPField (ip: string) {
  // Group IPv6 addresses by subnet, as our rate limiters do: a single client usually owns a whole subnet
  return sha256(CONFIG.SECRETS.PEERTUBE + '-' + ipKeyGenerator(ip))
}
