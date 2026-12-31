import 'zone.js'
;(window as any).global = window

import '@angular/localize/init'

// Object.hasOwn is used by Angular and PrimeNG but is not supported by Safari < 15.4
if (!Object.hasOwn) {
  Object.defineProperty(Object, 'hasOwn', {
    configurable: true,
    writable: true,
    value: function hasOwn (object: unknown, property: PropertyKey) {
      if (object === null || object === undefined) throw new TypeError('Cannot convert undefined or null to object')

      return Object.prototype.hasOwnProperty.call(Object(object), property)
    }
  })
}
