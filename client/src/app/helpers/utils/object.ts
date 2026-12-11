function immutableAssign<A, B> (target: A, source: B) {
  return Object.assign({}, target, source)
}

function removeElementFromArray<T> (arr: T[], elem: T) {
  const index = arr.indexOf(elem)
  if (index !== -1) arr.splice(index, 1)
}

function isPlainObject (value: unknown): value is Record<string, any> {
  if (value === null || typeof value !== 'object') return false

  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// Recursively merge plain objects of source into target, that is mutated and returned
// Unlike lodash merge, arrays are replaced (by a shallow copy) instead of being merged by index
function deepMerge<T extends object, S extends object> (target: T, source: S): T & S {
  for (const [ key, value ] of Object.entries(source)) {
    if (value === undefined) continue
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue

    const targetValue = (target as any)[key]

    if (isPlainObject(value)) {
      ;(target as any)[key] = deepMerge(isPlainObject(targetValue) ? targetValue : {}, value)
    } else if (Array.isArray(value)) {
      ;(target as any)[key] = [ ...value ]
    } else {
      ;(target as any)[key] = value
    }
  }

  return target as T & S
}

function splitIntoArray (value: any) {
  if (!value) return undefined
  if (Array.isArray(value)) return value

  if (typeof value === 'string') return value.split(',')

  return [ value ]
}

function toBoolean (value: any) {
  if (!value) return undefined

  if (typeof value === 'boolean') return value

  if (value === 'true') return true
  if (value === 'false') return false
  if (value === '1') return true
  if (value === '0') return false

  return undefined
}

export {
  deepMerge,
  immutableAssign,
  removeElementFromArray,
  splitIntoArray,
  toBoolean
}
