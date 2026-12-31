/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { buildP2PMediaLoaderStreamSwarmId, getAudioTrackIdFromUrl } from '@peertube/peertube-core-utils'
import { VideoObject } from '@peertube/peertube-models'
import { buildUUID } from '@peertube/peertube-node-utils'
import { setValidRemoteAudioTracks } from '@peertube/peertube-server/core/helpers/custom-validators/activitypub/video-audio-tracks.js'
import {
  isVideoAudioTrackLabelValid,
  isVideoAudioTrackLanguageValid
} from '@peertube/peertube-server/core/helpers/custom-validators/video-audio-tracks.js'
import { loadLanguages, VIDEO_LANGUAGES } from '@peertube/peertube-server/core/initializers/constants.js'
import { expect } from 'chai'

describe('Test video audio tracks helpers', function () {
  before(async function () {
    await loadLanguages()
  })

  describe('P2P', function () {
    const videoUUID = buildUUID()
    const trackUUID = buildUUID()

    const swarmOptions = { streamType: 'secondary' as const, videoUUID, resolution: 0 }

    it('Should get the id of an audio track from its file or its playlist', function () {
      const base = `https://example.com/static/streaming-playlists/hls/${videoUUID}/${trackUUID}-audio`

      expect(getAudioTrackIdFromUrl(`${trackUUID}-audio-fragmented.mp4`)).to.equal(trackUUID)
      expect(getAudioTrackIdFromUrl(`${base}-fragmented.mp4`)).to.equal(trackUUID)
      expect(getAudioTrackIdFromUrl(`${base}.m3u8`)).to.equal(trackUUID)
      expect(getAudioTrackIdFromUrl(`${base}.m3u8?videoFileToken=toto&reinjectVideoFileToken=true`)).to.equal(trackUUID)
    })

    it('Should not have an id for the files of the video', function () {
      const base = `https://example.com/static/streaming-playlists/hls/${videoUUID}/${trackUUID}`

      for (const suffix of [ '-0-fragmented.mp4', '-0.m3u8', '-720-fragmented.mp4', '-720.m3u8', '-master.m3u8' ]) {
        expect(getAudioTrackIdFromUrl(base + suffix)).to.be.undefined
      }
    })

    it('Should not share the swarm of the original audio', function () {
      const original = buildP2PMediaLoaderStreamSwarmId(swarmOptions)
      expect(original).to.equal(`v3-pt-${videoUUID}-secondary-default-default`)

      expect(buildP2PMediaLoaderStreamSwarmId({ ...swarmOptions, audioTrackId: trackUUID }))
        .to.equal(`v3-pt-${videoUUID}-secondary-default-${trackUUID}`)
    })
  })

  describe('Validators', function () {
    it('Should check the label', function () {
      for (const label of [ 'a', 'Deutsch', 'Audiodescription "FR"', '日本語', 'a'.repeat(50) ]) {
        expect(isVideoAudioTrackLabelValid(label), label).to.be.true
      }

      for (const label of [ undefined, null, 5, [ 'a' ], '', ' ', 'a'.repeat(51), 'a\nb', 'a\rb', 'a\u0000b', 'a\u2028b' ]) {
        expect(isVideoAudioTrackLabelValid(label), JSON.stringify(label)).to.be.false
      }
    })

    it('Should check the language', function () {
      for (const language of [ 'fr', 'zh-Hans' ]) {
        expect(isVideoAudioTrackLanguageValid(language), language).to.be.true
      }

      for (const language of [ undefined, null, '', 'unknown', 'toString', '__proto__' ]) {
        expect(isVideoAudioTrackLanguageValid(language), language).to.be.false
      }
    })
  })

  describe('Remote audio tracks', function () {
    const base = 'https://example.com/static/streaming-playlists/hls/'

    function buildTrack (identifier: any, name: any) {
      return {
        identifier,
        name,
        url: [
          { type: 'Link', mediaType: 'audio/mp4', href: base + 'audio-fragmented.mp4', size: 42 },
          { type: 'Link', mediaType: 'application/x-mpegURL', href: base + 'audio.m3u8' }
        ]
      }
    }

    function sanitize (audioTrack: any) {
      const video: Pick<VideoObject, 'audioTrack'> = { audioTrack }
      setValidRemoteAudioTracks(video)

      return video.audioTrack
    }

    it('Should keep valid audio tracks', function () {
      expect(sanitize([ buildTrack('fr', 'My label'), buildTrack('de', 'My label') ])).to.deep.equal([ buildTrack('fr', 'My label'), buildTrack('de', 'My label') ])
    })

    it('Should accept videos of instances that do not send audio tracks', function () {
      for (const audioTrack of [ undefined, null, 'fr', { identifier: 'fr' } ]) {
        expect(sanitize(audioTrack)).to.deep.equal([])
      }
    })

    it('Should ignore audio tracks with invalid attributes', function () {
      const invalidTracks = [
        null,
        'fr',
        {},
        buildTrack('unknown', 'My label'),
        buildTrack({ fr: 'fr' }, 'My label'),
        buildTrack('de', null),
        buildTrack('de', 'my\nlabel')
      ]

      expect(sanitize([ ...invalidTracks, buildTrack('fr', 'My label') ])).to.deep.equal([ buildTrack('fr', 'My label') ])
    })

    it('Should ignore audio tracks without a valid file and a valid playlist', function () {
      const [ file, playlist ] = buildTrack('fr', 'My label').url

      const invalidUrls = [
        undefined,
        [],
        [ null ],
        [ file ],
        [ playlist ],
        [ { ...file, size: 'toto' }, playlist ],
        [ { ...file, size: [ 42 ] }, playlist ],
        [ { ...file, size: 1e18 }, playlist ],
        [ { ...file, href: base + 'a'.repeat(256) }, playlist ],
        [ { ...file, href: 'ftp://example.com/audio-fragmented.mp4' }, playlist ],
        [ file, { ...playlist, href: 'file:///etc/passwd' } ],
        [ file, { ...playlist, type: 'Image' } ]
      ]

      for (const url of invalidUrls) {
        expect(sanitize([ { ...buildTrack('fr', 'My label'), url } ]), JSON.stringify(url)).to.deep.equal([])
      }
    })

    it('Should keep one audio track per language', function () {
      expect(sanitize([ buildTrack('fr', 'First'), buildTrack('fr', 'Second') ])).to.deep.equal([ buildTrack('fr', 'First') ])
    })

    it('Should truncate long labels and long lists', function () {
      const [ audioTrack ] = sanitize([ buildTrack('fr', 'a'.repeat(200)) ])
      expect(audioTrack.name).to.have.lengthOf(50)

      const tooManyTracks = [ ...new Array(100).fill(null), buildTrack('fr', 'My label') ]
      expect(sanitize(tooManyTracks)).to.deep.equal([])
    })
  })

  after(function () {
    for (const language of Object.keys(VIDEO_LANGUAGES)) {
      delete VIDEO_LANGUAGES[language]
    }
  })
})
