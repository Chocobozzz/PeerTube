import express from 'express'
import qs from 'qs'

// Default parser of express >= 5 doesn't support "a[]=1" arrays that can be used by REST API clients
// And its "extended" parser converts arrays of more than 20 elements to an object: use the same limit as express 4
export function parseQueryString (str: string) {
  return qs.parse(str, { allowPrototypes: true, arrayLimit: 1000 })
}

// Express >= 5 parses the query string every time req.query is read, so changes made to req.query are lost
// Our validators/sanitizers need to update it: only parse it once per request
export function writableQuery (req: express.Request, res: express.Response, next: express.NextFunction) {
  Object.defineProperty(req, 'query', {
    value: req.query,
    writable: true,
    enumerable: true,
    configurable: true
  })

  return next()
}

// Must be used after the body parsers
export function defaultBody (req: express.Request & { _body?: boolean }, res: express.Response, next: express.NextFunction) {
  if (req.body === undefined) {
    // Express >= 5 doesn't set a default body anymore
    req.body = {}
  } else {
    // Plugins can use their own body-parser 1.x (included in express 4), that relies on this flag to not read the request twice
    req._body = true
  }

  return next()
}
