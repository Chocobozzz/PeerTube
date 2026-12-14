import { CustomConfig } from '@peertube/peertube-models'
import { objectConverter } from '@peertube/peertube-node-utils'
import snakeCase from 'lodash-es/snakeCase.js'
import validator from 'validator'

/**
 * Convert the body of `PUT /api/v1/config/custom` into the shape of the configuration file: camelCase to
 * snake_case keys, and numbers stored as numbers.
 *
 * Kept out of the controller so it can be used without loading the whole Express and Sequelize tree.
 */
export function convertCustomConfigBody (body: CustomConfig) {
  function keyConverter (k: string) {
    // Transcoding resolutions exception
    if (/^\d{3,4}p$/.exec(k)) return k
    if (k === '0p') return k
    if (k === 'p2p') return k

    return snakeCase(k)
  }

  function valueConverter (v: any) {
    if (validator.isNumeric(v + '')) return parseInt('' + v, 10)

    return v
  }

  return objectConverter(body, keyConverter, valueConverter)
}

/**
 * Only keep the keys of `converted` that exist in `shape`
 * So the web admin cannot update keys that are not part of the allowed configuration
 */
export function pickCustomConfigKeys (converted: any, shape: any) {
  if (!isPlainObject(shape) || !isPlainObject(converted)) return converted

  const result: Record<string, any> = {}

  for (const key of Object.keys(shape)) {
    if (!Object.hasOwn(converted, key)) continue

    result[key] = pickCustomConfigKeys(converted[key], shape[key])
  }

  return result
}

function isPlainObject (value: any) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
