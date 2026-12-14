/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { buildAbsoluteFixturePath } from '@peertube/peertube-node-utils'
import { isActivityPubContentType, signAndContextify } from '@peertube/peertube-server/core/helpers/activity-pub-utils.js'
import { isHTTPSignatureVerified, parseHTTPSignature } from '@peertube/peertube-server/core/helpers/peertube-crypto.js'
import { compactJSONLDAndCheckSignature, signJsonLDObject } from '@peertube/peertube-server/core/helpers/peertube-jsonld.js'
import { checkJsonLDSignatureFromWorker } from '@peertube/peertube-server/core/lib/worker/parent-process.js'
import { fakeContextFilter } from '@tests/shared/requests.js'
import { expect } from 'chai'
import { readJsonSync } from 'fs-extra/esm'
import cloneDeep from 'lodash-es/cloneDeep.js'

function buildRequestStub (): any {
  return {}
}

function signJsonLDObjectWithoutAssertion (options: Parameters<typeof signJsonLDObject>[0]) {
  return signJsonLDObject({
    ...options,

    disableWorkerThreadAssertion: true
  })
}

function fakeExpressReq (body: any) {
  return { body }
}

describe('Test activity pub helpers', function () {
  describe('When checking the Linked Signature', function () {
    it('Should fail with an invalid Mastodon signature', async function () {
      const body = readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/create-bad-signature.json'))
      const publicKey = readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/public-key.json')).publicKey
      const fromActor = { publicKey, url: 'http://localhost:9002/accounts/peertube' }

      const result = await compactJSONLDAndCheckSignature(fromActor as any, fakeExpressReq(body))

      expect(result).to.be.false
    })

    it('Should fail with an invalid public key', async function () {
      const body = readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/create.json'))
      const publicKey = readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/bad-public-key.json')).publicKey
      const fromActor = { publicKey, url: 'http://localhost:9002/accounts/peertube' }

      const result = await compactJSONLDAndCheckSignature(fromActor as any, fakeExpressReq(body))

      expect(result).to.be.false
    })

    it('Should succeed with a valid Mastodon signature', async function () {
      const body = readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/create.json'))
      const publicKey = readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/public-key.json')).publicKey
      const fromActor = { publicKey, url: 'http://localhost:9002/accounts/peertube' }

      const result = await compactJSONLDAndCheckSignature(fromActor as any, fakeExpressReq(body))

      expect(result).to.be.true
    })

    describe('With ambiguous structures of a valid Mastodon signature', function () {
      async function check (mutate: (body: any) => void) {
        const body = readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/create.json'))
        const publicKey = readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/public-key.json')).publicKey
        const fromActor = { publicKey, url: 'http://localhost:9002/accounts/peertube' }

        mutate(body)

        return compactJSONLDAndCheckSignature(fromActor as any, fakeExpressReq(body))
      }

      it('Should succeed with a node reference written as an object', async function () {
        const result = await check(body => {
          body.actor = { id: body.actor }
        })

        expect(result).to.be.true
      })

      it('Should fail with a node described twice', async function () {
        const result = await check(body => {
          const { content, contentMap, ...rest } = body.object

          body.object = [ rest, { id: rest.id, content, contentMap } ]
        })

        expect(result).to.be.false
      })

      it('Should fail with a typed value object instead of a string', async function () {
        const result = await check(body => {
          body.object.content = { '@value': body.object.content, '@type': 'http://www.w3.org/2001/XMLSchema#string' }
        })

        expect(result).to.be.false
      })

      it('Should fail with an unsigned @index', async function () {
        const result = await check(body => {
          body.object['@index'] = 'unsigned'
        })

        expect(result).to.be.false
      })
    })

    describe('With unsupported JSON-LD input in a valid Mastodon signature', function () {
      function getMastodonBody () {
        return readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/create.json'))
      }

      function check (body: any, checker?: Parameters<typeof compactJSONLDAndCheckSignature>[2]) {
        const publicKey = readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/public-key.json')).publicKey
        const fromActor = { publicKey, url: 'http://localhost:9002/accounts/peertube' }

        return compactJSONLDAndCheckSignature(fromActor as any, fakeExpressReq(body), checker)
      }

      it('Should not pollute prototypes with a __proto__ key', async function () {
        const body = JSON.parse(
          JSON.stringify(getMastodonBody()).replace(/^{/, '{"__proto__":{"propertyIsEnumerable":[1],"constructor":{"getOwnPropertyNames":[1]}},')
        )
        expect(Object.hasOwn(body, '__proto__')).to.be.true

        expect(await check(body)).to.be.false

        expect(Object.prototype.propertyIsEnumerable).to.be.a('function')
        expect(Object.getOwnPropertyNames).to.be.a('function')
      })

      it('Should not pollute built-ins with a constructor key', async function () {
        const body = getMastodonBody()
        body.object.constructor = { getOwnPropertyNames: [ 1 ] }

        expect(await check(body)).to.be.false

        expect(Object.getOwnPropertyNames).to.be.a('function')
      })

      it('Should fail with a nested @context', async function () {
        const body = getMastodonBody()
        body.object['@context'] = { name: 'https://example.com/name' }

        expect(await check(body)).to.be.false
      })

      it('Should fail with a scoped @context', async function () {
        const body = getMastodonBody()
        body['@context'] = [ ...body['@context'], { custom: { '@id': 'https://example.com/custom', '@context': { name: 'https://example.com/name' } } } ]

        expect(await check(body)).to.be.false
      })

      it('Should fail with an imported @context', async function () {
        const body = getMastodonBody()
        body['@context'] = [ ...body['@context'], { '@import': 'https://example.com/context' } ]

        expect(await check(body)).to.be.false
      })

      it('Should fail with a too deep body', async function () {
        const body = getMastodonBody()

        let current = body.object
        for (let i = 0; i < 30; i++) {
          current.tag = { type: 'Hashtag', name: '#deep' }
          current = current.tag
        }

        expect(await check(body)).to.be.false
      })

      it('Should check the signature in a worker thread', async function () {
        this.timeout(30000)

        expect(await check(getMastodonBody(), checkJsonLDSignatureFromWorker)).to.be.true

        const body = getMastodonBody()
        body.object['@context'] = { name: 'https://example.com/name' }
        expect(await check(body, checkJsonLDSignatureFromWorker)).to.be.false
      })
    })

    it('Should fail with an invalid PeerTube signature', async function () {
      const keys = readJsonSync(buildAbsoluteFixturePath('./ap-json/peertube/invalid-keys.json'))
      const body = readJsonSync(buildAbsoluteFixturePath('./ap-json/peertube/announce-without-context.json'))

      const actorSignature = { url: 'http://localhost:9002/accounts/peertube', privateKey: keys.privateKey }
      const signedBody = await signAndContextify({
        byActor: actorSignature as any,
        data: body,
        contextType: 'Announce',
        contextFilter: fakeContextFilter(),
        signerFunction: signJsonLDObjectWithoutAssertion
      })

      const fromActor = { publicKey: keys.publicKey, url: 'http://localhost:9002/accounts/peertube' }
      const result = await compactJSONLDAndCheckSignature(fromActor as any, fakeExpressReq(signedBody))

      expect(result).to.be.false
    })

    it('Should succeed with a valid PeerTube signature', async function () {
      const keys = readJsonSync(buildAbsoluteFixturePath('./ap-json/peertube/keys.json'))
      const body = readJsonSync(buildAbsoluteFixturePath('./ap-json/peertube/announce-without-context.json'))

      const actorSignature = { url: 'http://localhost:9002/accounts/peertube', privateKey: keys.privateKey }
      const signedBody = await signAndContextify({
        byActor: actorSignature as any,
        data: body,
        contextType: 'Announce',
        contextFilter: fakeContextFilter(),
        signerFunction: signJsonLDObjectWithoutAssertion
      })

      const fromActor = { publicKey: keys.publicKey, url: 'http://localhost:9002/accounts/peertube' }
      const result = await compactJSONLDAndCheckSignature(fromActor as any, fakeExpressReq(signedBody))

      expect(result).to.be.true
    })

    describe('With nodes described multiple times in a PeerTube signature', function () {
      const accountUrl = 'http://localhost:9002/accounts/peertube'
      const channelUrl = 'http://localhost:9002/video-channels/peertube_channel'

      async function check (videoAttributes: any, onBody?: (body: any) => void) {
        const keys = readJsonSync(buildAbsoluteFixturePath('./ap-json/peertube/keys.json'))

        const body = {
          type: 'Create',
          id: 'http://localhost:9002/videos/watch/04af977f-4201-4697-be67-a8d8cae6fa7a/activity',
          actor: channelUrl,
          to: [ 'https://www.w3.org/ns/activitystreams#Public' ],
          object: {
            type: 'Video',
            id: 'http://localhost:9002/videos/watch/04af977f-4201-4697-be67-a8d8cae6fa7a',
            name: 'my video',
            ...videoAttributes
          }
        }

        const signedBody = await signAndContextify({
          byActor: { url: accountUrl, privateKey: keys.privateKey },
          data: body,
          contextType: 'Video',
          contextFilter: fakeContextFilter(),
          signerFunction: signJsonLDObjectWithoutAssertion
        })

        const fromActor = { publicKey: keys.publicKey, url: accountUrl }
        const req = fakeExpressReq(signedBody)

        const result = await compactJSONLDAndCheckSignature(fromActor as any, req)
        if (onBody) onBody(req.body)

        return result
      }

      it('Should succeed with typed attributed to actors', async function () {
        const result = await check({
          attributedTo: [ { type: 'Person', id: accountUrl }, { type: 'Group', id: channelUrl } ]
        })

        expect(result).to.be.true
      })

      it('Should succeed with identical descriptions of a node', async function () {
        const result = await check({
          attributedTo: [ { type: 'Person', id: accountUrl }, { type: 'Group', id: channelUrl } ],
          audience: { type: 'Group', id: channelUrl }
        })

        expect(result).to.be.true
      })

      it('Should fail with different descriptions of a node', async function () {
        const result = await check({
          attributedTo: [ { type: 'Person', id: accountUrl }, { type: 'Group', id: channelUrl } ],
          audience: { type: 'Person', id: channelUrl }
        })

        expect(result).to.be.false
      })

      it('Should fail with different descriptions of a node nested in identical descriptions', async function () {
        const result = await check({
          attributedTo: [ { type: 'Group', id: channelUrl, attributedTo: { type: 'Person', id: accountUrl } } ],
          audience: { type: 'Group', id: channelUrl, attributedTo: { type: 'Group', id: accountUrl, name: 'evil' } }
        })

        expect(result).to.be.false
      })

      it('Should succeed with language maps containing an Indonesian translation', async function () {
        const result = await check({
          nameMap: { en: 'my video', id: 'Halo' },
          summaryMap: { en: 'summary', id: 'Halo' }
        })

        expect(result).to.be.true
      })

      it('Should fix single-element arrays and the public collection of compacted objects with many attributes', async function () {
        // Array attributes before "to" and "tag"
        const manyAttributes: Record<string, string[]> = {}
        for (let i = 0; i < 25; i++) {
          manyAttributes['pt:attribute' + i] = [ 'value ' + i ]
        }

        let body: any
        const result = await check({
          ...manyAttributes,
          to: [ 'https://www.w3.org/ns/activitystreams#Public' ],
          tag: [ { type: 'Hashtag', name: 'tag' } ]
        }, b => {
          body = b
        })

        expect(result).to.be.true

        expect(body.to).to.deep.equal([ 'https://www.w3.org/ns/activitystreams#Public' ])
        expect(body.object.to).to.deep.equal([ 'https://www.w3.org/ns/activitystreams#Public' ])
        expect(body.object.tag).to.deep.equal([ { type: 'Hashtag', name: 'tag' } ])
        expect(body.object['pt:attribute24']).to.deep.equal([ 'value 24' ])
      })
    })
  })

  describe('When checking HTTP signature', function () {
    it('Should fail with an invalid http signature', async function () {
      const req = buildRequestStub()
      req.method = 'POST'
      req.url = '/accounts/ronan/inbox'

      const mastodonObject = cloneDeep(readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/bad-http-signature.json')))
      req.body = mastodonObject.body
      req.headers = mastodonObject.headers

      const parsed = parseHTTPSignature(req, 3600 * 1000 * 365 * 10)
      const publicKey = readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/public-key.json')).publicKey

      const actor = { publicKey }
      const verified = await isHTTPSignatureVerified(parsed, actor as any)

      expect(verified).to.be.false
    })

    it('Should fail with an invalid public key', async function () {
      const req = buildRequestStub()
      req.method = 'POST'
      req.url = '/accounts/ronan/inbox'

      const mastodonObject = cloneDeep(readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/http-signature.json')))
      req.body = mastodonObject.body
      req.headers = mastodonObject.headers

      const parsed = parseHTTPSignature(req, 3600 * 1000 * 365 * 10)
      const publicKey = readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/bad-public-key.json')).publicKey

      const actor = { publicKey }
      const verified = await isHTTPSignatureVerified(parsed, actor as any)

      expect(verified).to.be.false
    })

    it('Should fail because of clock skew', async function () {
      const req = buildRequestStub()
      req.method = 'POST'
      req.url = '/accounts/ronan/inbox'

      const mastodonObject = cloneDeep(readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/http-signature.json')))
      req.body = mastodonObject.body
      req.headers = mastodonObject.headers

      let errored = false
      try {
        parseHTTPSignature(req)
      } catch {
        errored = true
      }

      expect(errored).to.be.true
    })

    it('Should with a scheme', async function () {
      const req = buildRequestStub()
      req.method = 'POST'
      req.url = '/accounts/ronan/inbox'

      const mastodonObject = cloneDeep(readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/http-signature.json')))
      req.body = mastodonObject.body
      req.headers = mastodonObject.headers
      req.headers = 'Signature ' + mastodonObject.headers

      let errored = false
      try {
        parseHTTPSignature(req, 3600 * 1000 * 365 * 10)
      } catch {
        errored = true
      }

      expect(errored).to.be.true
    })

    it('Should succeed with a valid signature', async function () {
      const req = buildRequestStub()
      req.method = 'POST'
      req.url = '/accounts/ronan/inbox'

      const mastodonObject = cloneDeep(readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/http-signature.json')))
      req.body = mastodonObject.body
      req.headers = mastodonObject.headers

      const parsed = parseHTTPSignature(req, 3600 * 1000 * 365 * 10)
      const publicKey = readJsonSync(buildAbsoluteFixturePath('./ap-json/mastodon/public-key.json')).publicKey

      const actor = { publicKey }
      const verified = await isHTTPSignatureVerified(parsed, actor as any)

      expect(verified).to.be.true
    })
  })

  describe('When checking ActivityPub content types', function () {
    it('Should accept ActivityPub content types', function () {
      const valid = [
        'application/activity+json',
        'application/activity+json; charset=utf-8',
        'Application/Activity+JSON',
        'application/ld+json; profile="https://www.w3.org/ns/activitystreams"',
        'application/ld+json;profile="https://www.w3.org/ns/activitystreams"',
        'application/ld+json; charset=utf-8; profile="https://example.com/profile https://www.w3.org/ns/activitystreams"',
        'application/ld+json; profile=https://www.w3.org/ns/activitystreams'
      ]

      for (const contentType of valid) {
        expect(isActivityPubContentType(contentType), contentType).to.be.true
      }
    })

    it('Should refuse other content types', function () {
      const invalid = [
        undefined,
        '',
        'text/vtt',
        'text/vtt; charset=utf-8',
        'application/json',
        'application/x-bittorrent',
        'application/ld+json',
        'application/ld+json; profile="https://example.com/profile"',
        'application/ld+json; charset=utf-8',
        'text/html; profile="https://www.w3.org/ns/activitystreams"',
        'application/activity+jsonp'
      ]

      for (const contentType of invalid) {
        expect(isActivityPubContentType(contentType), contentType).to.be.false
      }
    })
  })
})
