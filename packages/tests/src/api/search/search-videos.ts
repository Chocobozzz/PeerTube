/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { VideoPrivacy } from '@peertube/peertube-models'
import {
  cleanupTests,
  createSingleServer,
  doubleFollow,
  PeerTubeServer,
  SearchCommand,
  setAccessTokensToServers,
  setDefaultAccountAvatar,
  setDefaultChannelAvatar,
  setDefaultVideoChannel,
  stopFfmpeg,
  VideoEdit,
  waitJobs
} from '@peertube/peertube-server-commands'
import { SQLCommand } from '@tests/shared/sql-command.js'
import { expect } from 'chai'

describe('Test videos search', function () {
  let server: PeerTubeServer
  let remoteServer: PeerTubeServer
  let startDate: string
  let videoUUID: string
  let videoShortUUID: string

  let command: SearchCommand

  // publishedAt is set when transcoding ends and breaks relevance ties: wait for it to get a predictable order
  async function uploadAndWaitJobs (attributes: VideoEdit) {
    const video = await server.videos.upload({ attributes })
    await waitJobs([ server ])

    return video
  }

  before(async function () {
    this.timeout(360000)

    const servers = await Promise.all([
      createSingleServer(1),
      createSingleServer(2)
    ])
    server = servers[0]
    remoteServer = servers[1]

    await setAccessTokensToServers([ server, remoteServer ])
    await setDefaultVideoChannel([ server, remoteServer ])
    await setDefaultChannelAvatar(server)
    await setDefaultAccountAvatar(servers)

    {
      const attributes1 = {
        name: '1111 2222 3333',
        fixture: '60fps_720p_small.mp4', // 2 seconds
        category: 1,
        licence: 1,
        nsfw: false,
        language: 'fr'
      }
      await uploadAndWaitJobs(attributes1)

      const attributes2 = { ...attributes1, name: attributes1.name + ' - 2', fixture: 'video_short.mp4' }
      await uploadAndWaitJobs(attributes2)

      {
        const attributes3 = { ...attributes1, name: attributes1.name + ' - 3', language: undefined }
        const { id, uuid, shortUUID } = await uploadAndWaitJobs(attributes3)
        videoUUID = uuid
        videoShortUUID = shortUUID

        await server.captions.add({
          language: 'en',
          videoId: id,
          fixture: 'subtitle-good2.vtt',
          mimeType: 'application/octet-stream'
        })

        await server.captions.add({
          language: 'aa',
          videoId: id,
          fixture: 'subtitle-good2.vtt',
          mimeType: 'application/octet-stream'
        })
      }

      const attributes4 = { ...attributes1, name: attributes1.name + ' - 4', language: 'pl', nsfw: true }
      await uploadAndWaitJobs(attributes4)

      await wait(1000)

      startDate = new Date().toISOString()

      const attributes5 = { ...attributes1, name: attributes1.name + ' - 5', licence: 2, language: undefined }
      await uploadAndWaitJobs(attributes5)

      const attributes6 = { ...attributes1, name: attributes1.name + ' - 6', tags: [ 't1', 't2' ] }
      await uploadAndWaitJobs(attributes6)

      const attributes7 = { ...attributes1, name: attributes1.name + ' - 7', originallyPublishedAt: '2019-02-12T09:58:08.286Z' }
      await uploadAndWaitJobs(attributes7)

      const attributes8 = { ...attributes1, name: attributes1.name + ' - 8', licence: 4 }
      await uploadAndWaitJobs(attributes8)
    }

    {
      const attributes = {
        name: '3333 4444 5555',
        fixture: 'video_short.mp4',
        category: 2,
        licence: 2,
        language: 'en'
      }
      await uploadAndWaitJobs(attributes)

      await uploadAndWaitJobs({ ...attributes, name: attributes.name + ' duplicate' })
    }

    {
      const attributes = {
        name: '6666 7777 8888',
        fixture: 'video_short.mp4',
        category: 3,
        licence: 3,
        language: 'pl'
      }
      await server.videos.upload({ attributes })
    }

    {
      const attributes1 = {
        name: '9999',
        tags: [ 'aaaa', 'bbbb', 'cccc' ],
        category: 1
      }
      await server.videos.upload({ attributes: attributes1 })
      await server.videos.upload({ attributes: { ...attributes1, category: 2 } })

      await server.videos.upload({ attributes: { ...attributes1, tags: [ 'cccc', 'dddd' ] } })
      await server.videos.upload({ attributes: { ...attributes1, tags: [ 'eeee', 'ffff' ] } })
    }

    {
      const attributes1 = {
        name: 'aaaa 2',
        category: 1
      }
      await server.videos.upload({ attributes: attributes1 })
      await server.videos.upload({ attributes: { ...attributes1, category: 2 } })
    }

    {
      await remoteServer.videos.upload({ attributes: { name: 'remote video 1' } })
      await remoteServer.videos.upload({ attributes: { name: 'remote video 2' } })
    }

    await doubleFollow(server, remoteServer)

    command = server.search
  })

  it('Should make a simple search and not have results', async function () {
    const body = await command.searchVideos({ search: 'abc' })

    expect(body.total).to.equal(0)
    expect(body.data).to.have.lengthOf(0)
  })

  it('Should make a simple search and have results', async function () {
    const body = await command.searchVideos({ search: '4444 5555 duplicate' })

    expect(body.total).to.equal(1)

    const videos = body.data
    expect(videos).to.have.lengthOf(1)
    expect(videos[0].name).to.equal('3333 4444 5555 duplicate')
  })

  it('Should make a search on tags too, and have results', async function () {
    const search = {
      search: 'aaaa',
      categoryOneOf: [ 1 ]
    }
    const body = await command.advancedVideoSearch({ search })

    expect(body.total).to.equal(2)

    const videos = body.data
    expect(videos).to.have.lengthOf(2)

    // bestmatch
    expect(videos[0].name).to.equal('aaaa 2')
    expect(videos[1].name).to.equal('9999')
  })

  it('Should filter on tags without a search', async function () {
    const search = {
      tagsAllOf: [ 'bbbb' ]
    }
    const body = await command.advancedVideoSearch({ search })

    expect(body.total).to.equal(2)

    const videos = body.data
    expect(videos).to.have.lengthOf(2)

    expect(videos[0].name).to.equal('9999')
    expect(videos[1].name).to.equal('9999')
  })

  it('Should filter on category without a search', async function () {
    const search = {
      categoryOneOf: [ 3 ]
    }
    const body = await command.advancedVideoSearch({ search })

    expect(body.total).to.equal(1)

    const videos = body.data
    expect(videos).to.have.lengthOf(1)

    expect(videos[0].name).to.equal('6666 7777 8888')
  })

  it('Should search by tags (one of)', async function () {
    const query = {
      search: '9999',
      categoryOneOf: [ 1 ],
      tagsOneOf: [ 'aAaa', 'ffff' ]
    }

    {
      const body = await command.advancedVideoSearch({ search: query })
      expect(body.total).to.equal(2)
    }

    {
      const body = await command.advancedVideoSearch({ search: { ...query, tagsOneOf: [ 'blabla' ] } })
      expect(body.total).to.equal(0)
    }
  })

  it('Should search by tags (all of)', async function () {
    const query = {
      search: '9999',
      categoryOneOf: [ 1 ],
      tagsAllOf: [ 'CCcc' ]
    }

    {
      const body = await command.advancedVideoSearch({ search: query })
      expect(body.total).to.equal(2)
    }

    {
      const body = await command.advancedVideoSearch({ search: { ...query, tagsAllOf: [ 'blAbla' ] } })
      expect(body.total).to.equal(0)
    }

    {
      const body = await command.advancedVideoSearch({ search: { ...query, tagsAllOf: [ 'bbbb', 'CCCC' ] } })
      expect(body.total).to.equal(1)
    }
  })

  it('Should search by category', async function () {
    const query = {
      search: '6666',
      categoryOneOf: [ 3 ]
    }

    {
      const body = await command.advancedVideoSearch({ search: query })
      expect(body.total).to.equal(1)
      expect(body.data[0].name).to.equal('6666 7777 8888')
    }

    {
      const body = await command.advancedVideoSearch({ search: { ...query, categoryOneOf: [ 2 ] } })
      expect(body.total).to.equal(0)
    }
  })

  it('Should search by licence', async function () {
    const query = {
      search: '4444 5555',
      licenceOneOf: [ 2 ]
    }

    {
      const body = await command.advancedVideoSearch({ search: query })
      expect(body.total).to.equal(2)
      expect(body.data[0].name).to.equal('3333 4444 5555 duplicate')
      expect(body.data[1].name).to.equal('3333 4444 5555')
    }

    {
      const body = await command.advancedVideoSearch({ search: { ...query, licenceOneOf: [ 3 ] } })
      expect(body.total).to.equal(0)
    }
  })

  it('Should search by languages', async function () {
    const query = {
      search: '1111 2222 3333',
      languageOneOf: [ 'pl', 'en' ]
    }

    {
      const body = await command.advancedVideoSearch({ search: query })
      expect(body.total).to.equal(2)
      expect(body.data[0].name).to.equal('1111 2222 3333 - 4')
      expect(body.data[1].name).to.equal('1111 2222 3333 - 3')
    }

    {
      const body = await command.advancedVideoSearch({ search: { ...query, languageOneOf: [ 'pl', 'en', '_unknown' ] } })
      expect(body.total).to.equal(3)
      expect(body.data[0].name).to.equal('1111 2222 3333 - 5')
      expect(body.data[1].name).to.equal('1111 2222 3333 - 4')
      expect(body.data[2].name).to.equal('1111 2222 3333 - 3')
    }

    {
      const body = await command.advancedVideoSearch({ search: { ...query, languageOneOf: [ 'eo' ] } })
      expect(body.total).to.equal(0)
    }
  })

  it('Should search by start date', async function () {
    const query = {
      search: '1111 2222 3333',
      startDate
    }

    const body = await command.advancedVideoSearch({ search: query })
    expect(body.total).to.equal(4)

    const videos = body.data
    expect(videos[0].name).to.equal('1111 2222 3333 - 8')
    expect(videos[1].name).to.equal('1111 2222 3333 - 7')
    expect(videos[2].name).to.equal('1111 2222 3333 - 6')
    expect(videos[3].name).to.equal('1111 2222 3333 - 5')
  })

  it('Should make an advanced search', async function () {
    const query = {
      search: '1111 2222 3333',
      languageOneOf: [ 'pl', 'fr' ],
      durationMax: 4,
      nsfw: 'false' as 'false',
      licenceOneOf: [ 1, 4 ]
    }

    const body = await command.advancedVideoSearch({ search: query })
    expect(body.total).to.equal(4)

    const videos = body.data
    expect(videos[0].name).to.equal('1111 2222 3333 - 8')
    expect(videos[1].name).to.equal('1111 2222 3333 - 7')
    expect(videos[2].name).to.equal('1111 2222 3333 - 6')
    expect(videos[3].name).to.equal('1111 2222 3333')
  })

  it('Should make an advanced search and sort results', async function () {
    const query = {
      search: '1111 2222 3333',
      languageOneOf: [ 'pl', 'fr' ],
      durationMax: 4,
      nsfw: 'false' as 'false',
      licenceOneOf: [ 1, 4 ],
      sort: '-name'
    }

    const body = await command.advancedVideoSearch({ search: query })
    expect(body.total).to.equal(4)

    const videos = body.data
    expect(videos[0].name).to.equal('1111 2222 3333 - 8')
    expect(videos[1].name).to.equal('1111 2222 3333 - 7')
    expect(videos[2].name).to.equal('1111 2222 3333 - 6')
    expect(videos[3].name).to.equal('1111 2222 3333')
  })

  it('Should make an advanced search and sort results by hotness', async function () {
    const query = {
      search: '1111 2222 3333',
      languageOneOf: [ 'pl', 'fr' ],
      durationMax: 4,
      nsfw: 'false' as 'false',
      licenceOneOf: [ 1, 4 ],
      sort: '-hot'
    }

    // Without interactions, the hot sort is the publication date sort: give views to the oldest video
    const { data } = await command.advancedVideoSearch({ search: query })
    const oldest = data.find(v => v.name === '1111 2222 3333')

    const sqlCommand = new SQLCommand(server)

    try {
      await sqlCommand.setVideoField(oldest.uuid, 'views', '1000')

      const body = await command.advancedVideoSearch({ search: query })
      expect(body.total).to.equal(4)

      const videos = body.data
      expect(videos[0].name).to.equal('1111 2222 3333')
      expect(videos[1].name).to.equal('1111 2222 3333 - 8')
      expect(videos[2].name).to.equal('1111 2222 3333 - 7')
      expect(videos[3].name).to.equal('1111 2222 3333 - 6')
    } finally {
      await sqlCommand.setVideoField(oldest.uuid, 'views', '0')
      await sqlCommand.cleanup()
    }
  })

  it('Should make an advanced search and only show the first result', async function () {
    const query = {
      search: '1111 2222 3333',
      languageOneOf: [ 'pl', 'fr' ],
      durationMax: 4,
      nsfw: 'false' as 'false',
      licenceOneOf: [ 1, 4 ],
      sort: '-name',
      start: 0,
      count: 1
    }

    const body = await command.advancedVideoSearch({ search: query })
    expect(body.total).to.equal(4)

    const videos = body.data
    expect(videos[0].name).to.equal('1111 2222 3333 - 8')
  })

  it('Should make an advanced search and only show the last result', async function () {
    const query = {
      search: '1111 2222 3333',
      languageOneOf: [ 'pl', 'fr' ],
      durationMax: 4,
      nsfw: 'false' as 'false',
      licenceOneOf: [ 1, 4 ],
      sort: '-name',
      start: 3,
      count: 1
    }

    const body = await command.advancedVideoSearch({ search: query })
    expect(body.total).to.equal(4)

    const videos = body.data
    expect(videos[0].name).to.equal('1111 2222 3333')
  })

  it('Should search on originally published date', async function () {
    const baseQuery = {
      search: '1111 2222 3333',
      languageOneOf: [ 'pl', 'fr' ],
      durationMax: 4,
      nsfw: 'false' as 'false',
      licenceOneOf: [ 1, 4 ]
    }

    {
      const query = { ...baseQuery, originallyPublishedStartDate: '2019-02-11T09:58:08.286Z' }
      const body = await command.advancedVideoSearch({ search: query })

      expect(body.total).to.equal(1)
      expect(body.data[0].name).to.equal('1111 2222 3333 - 7')
    }

    {
      const query = { ...baseQuery, originallyPublishedEndDate: '2019-03-11T09:58:08.286Z' }
      const body = await command.advancedVideoSearch({ search: query })

      expect(body.total).to.equal(1)
      expect(body.data[0].name).to.equal('1111 2222 3333 - 7')
    }

    {
      const query = { ...baseQuery, originallyPublishedEndDate: '2019-01-11T09:58:08.286Z' }
      const body = await command.advancedVideoSearch({ search: query })

      expect(body.total).to.equal(0)
    }

    {
      const query = { ...baseQuery, originallyPublishedStartDate: '2019-03-11T09:58:08.286Z' }
      const body = await command.advancedVideoSearch({ search: query })

      expect(body.total).to.equal(0)
    }

    {
      const query = {
        ...baseQuery,
        originallyPublishedStartDate: '2019-01-11T09:58:08.286Z',
        originallyPublishedEndDate: '2019-01-10T09:58:08.286Z'
      }
      const body = await command.advancedVideoSearch({ search: query })

      expect(body.total).to.equal(0)
    }

    {
      const query = {
        ...baseQuery,
        originallyPublishedStartDate: '2019-01-11T09:58:08.286Z',
        originallyPublishedEndDate: '2019-04-11T09:58:08.286Z'
      }
      const body = await command.advancedVideoSearch({ search: query })

      expect(body.total).to.equal(1)
      expect(body.data[0].name).to.equal('1111 2222 3333 - 7')
    }
  })

  it('Should search by UUID', async function () {
    const search = videoUUID
    const body = await command.advancedVideoSearch({ search: { search } })

    expect(body.total).to.equal(1)
    expect(body.data[0].name).to.equal('1111 2222 3333 - 3')
  })

  it('Should filter by UUIDs', async function () {
    for (const uuid of [ videoUUID, videoShortUUID ]) {
      const body = await command.advancedVideoSearch({ search: { uuids: [ uuid ] } })

      expect(body.total).to.equal(1)
      expect(body.data[0].name).to.equal('1111 2222 3333 - 3')
    }

    {
      const body = await command.advancedVideoSearch({ search: { uuids: [ 'dfd70b83-639f-4980-94af-304a56ab4b35' ] } })

      expect(body.total).to.equal(0)
      expect(body.data).to.have.lengthOf(0)
    }
  })

  it('Should search by host', async function () {
    {
      const body = await command.advancedVideoSearch({ search: { search: '6666 7777 8888', host: server.host } })
      expect(body.total).to.equal(1)
      expect(body.data[0].name).to.equal('6666 7777 8888')
    }

    {
      const body = await command.advancedVideoSearch({ search: { search: '1111', host: 'example.com' } })
      expect(body.total).to.equal(0)
      expect(body.data).to.have.lengthOf(0)
    }

    {
      const body = await command.advancedVideoSearch({ search: { search: 'remote', host: remoteServer.host, sort: 'name' } })
      expect(body.total).to.equal(2)
      expect(body.data).to.have.lengthOf(2)
      expect(body.data[0].name).to.equal('remote video 1')
      expect(body.data[1].name).to.equal('remote video 2')
    }
  })

  it('Should search by live', async function () {
    this.timeout(120000)

    {
      const newConfig = {
        search: {
          searchIndex: { enabled: false }
        },
        live: { enabled: true }
      }
      await server.config.updateExistingConfig({ newConfig })
    }

    {
      const body = await command.advancedVideoSearch({ search: { isLive: true } })

      expect(body.total).to.equal(0)
      expect(body.data).to.have.lengthOf(0)
    }

    {
      const liveCommand = server.live

      const liveAttributes = { name: 'live', privacy: VideoPrivacy.PUBLIC, channelId: server.store.channel.id }
      const live = await liveCommand.create({ fields: liveAttributes })

      const ffmpegCommand = await liveCommand.sendRTMPStreamInVideo({ videoId: live.id })
      await liveCommand.waitUntilPublished({ videoId: live.id })

      const body = await command.advancedVideoSearch({ search: { isLive: true } })

      expect(body.total).to.equal(1)
      expect(body.data[0].name).to.equal('live')

      await stopFfmpeg(ffmpegCommand)
    }
  })

  describe('Full text search', function () {
    // Distinctive tokens so these videos can't collide with the search assertions above
    before(async function () {
      this.timeout(120000)

      await server.videos.upload({
        attributes: {
          name: 'kryptonite harmonica',
          description: 'A quenelle of pamplemousse served on a bed of zarzuela'
        }
      })

      await server.videos.upload({
        attributes: { name: 'quenelle & pamplemousse!' }
      })

      // Only the first 1000 chars of the description are indexed
      await server.videos.upload({
        attributes: {
          name: 'long description video',
          description: 'sarrasine '.repeat(150) + 'bouillabaisse'
        }
      })
    })

    it('Should find a video by a word of its description only', async function () {
      const body = await command.searchVideos({ search: 'zarzuela' })

      expect(body.total).to.equal(1)
      expect(body.data[0].name).to.equal('kryptonite harmonica')
    })

    it('Should rank a name match above a description only match', async function () {
      const body = await command.searchVideos({ search: 'quenelle', sort: '-match' })

      expect(body.total).to.equal(2)
      expect(body.data[0].name).to.equal('quenelle & pamplemousse!')
      expect(body.data[1].name).to.equal('kryptonite harmonica')
    })

    it('Should match every word of a multi word search', async function () {
      const body = await command.searchVideos({ search: 'harmonica kryptonite' })

      expect(body.total).to.equal(1)
      expect(body.data[0].name).to.equal('kryptonite harmonica')
    })

    it('Should not fail on searches containing tsquery operators', async function () {
      // to_tsquery() would raise "syntax error in tsquery" on these if they reached it unsanitized
      for (const search of [ 'quenelle!', 'quenelle & pamplemousse', 'quenelle | pamplemousse', 'what? (really)', '12:30' ]) {
        const body = await command.searchVideos({ search })

        expect(body.total).to.be.at.least(0)
      }
    })

    it('Should not fail on a search without any lexeme', async function () {
      for (const search of [ '   ', '!!!', '((()))', '...' ]) {
        const body = await command.searchVideos({ search })

        expect(body.total).to.equal(0)
      }
    })

    it('Should match LIKE wildcards literally', async function () {
      for (const search of [ '%', '%%%', '_%_', '\\%' ]) {
        const body = await command.searchVideos({ search })

        expect(body.total).to.equal(0, search)
      }
    })

    it('Should ignore repeated terms of a search', async function () {
      const body = await command.searchVideos({ search: 'kryptonite '.repeat(50) })

      expect(body.total).to.equal(1)
      expect(body.data[0].name).to.equal('kryptonite harmonica')
    })

    it('Should not fail on a very long search', async function () {
      for (const search of [ 'a '.repeat(2000), 'kryptonite ' + 'x'.repeat(4000) ]) {
        const body = await command.searchVideos({ search })

        expect(body.total).to.be.at.least(0)
      }
    })

    it('Should still find a video with an accented and prefixed search', async function () {
      const body = await command.searchVideos({ search: 'pämplemoussé' })

      expect(body.total).to.equal(2)
    })

    it('Should index the beginning of a long description', async function () {
      const body = await command.searchVideos({ search: 'sarrasine' })

      expect(body.total).to.equal(1)
      expect(body.data[0].name).to.equal('long description video')
    })

    it('Should not index a description past the indexed length limit', async function () {
      const body = await command.searchVideos({ search: 'bouillabaisse' })

      expect(body.total).to.equal(0)
    })
  })

  describe('Search relevance secondary sort', function () {
    const baseAttributes = {
      fixture: 'video_short.mp4',
      description: 'Neutral fixture content.',
      tags: [],
      privacy: VideoPrivacy.PUBLIC,
      nsfw: false
    }

    async function searchByRelevance (search: string) {
      const body = await command.advancedVideoSearch({
        search: {
          search,
          searchTarget: 'local',
          sort: '-match',
          count: 10
        }
      })

      return body.data.map(video => video.id)
    }

    it('Should keep relevance first and use publication date to break ties', async function () {
      this.timeout(120000)

      const term = 'sorttie7843'
      const attributes = { ...baseAttributes, name: term }

      // Same searchable content, but different publication dates.
      const olderVideo = await uploadAndWaitJobs(attributes)
      const newerVideo = await uploadAndWaitJobs(attributes)

      // This video is newer, but the term only occurs in its description.
      const lessRelevantVideo = await uploadAndWaitJobs({
        ...attributes,
        name: 'Unrelated heading',
        description: `A guide about ${term}.`
      })

      const expectedIds = [ newerVideo.id, olderVideo.id, lessRelevantVideo.id ]

      expect(await searchByRelevance(term)).to.deep.equal(expectedIds)

      // This list relies on another SQL query
      const { data } = await server.videos.listMyVideos({ search: term, sort: '-match', includeCollaborations: true })
      expect(data.map(video => video.id)).to.deep.equal(expectedIds)
    })

    it('Should use publication date for close relevance scores but keep full matches first', async function () {
      this.timeout(120000)

      const fullMatch = await uploadAndWaitJobs({ ...baseAttributes, name: 'closetie7843' })

      // Both are close matches, and the older video has the better score
      const olderCloseMatch = await uploadAndWaitJobs({ ...baseAttributes, name: 'closetie7' })
      const newerCloseMatch = await uploadAndWaitJobs({ ...baseAttributes, name: 'clsetie7843' })

      expect(await searchByRelevance('closetie7843')).to.deep.equal([
        fullMatch.id,
        newerCloseMatch.id,
        olderCloseMatch.id
      ])
    })
  })

  describe('Quoted alphanumeric searches', function () {
    const cases = [
      {
        term: 'ESP32',
        exactTitle: 'ESP32 tutorial',
        prefixedTitle: 'ESP32S3 tutorial',
        unrelatedTitle: 'ESP8266 tutorial'
      },
      {
        term: 'M5Stack',
        exactTitle: 'M5Stack tutorial',
        prefixedTitle: 'M5StackPlus tutorial',
        unrelatedTitle: 'Stack tutorial'
      }
    ]

    before(async function () {
      this.timeout(120000)

      for (const testCase of cases) {
        const names = [
          testCase.exactTitle,
          testCase.prefixedTitle,
          testCase.unrelatedTitle
        ]

        for (const name of names) {
          await server.videos.upload({
            attributes: {
              name,
              fixture: 'video_short.mp4',
              description: 'Neutral fixture content.',
              tags: [],
              privacy: VideoPrivacy.PUBLIC,
              nsfw: false
            }
          })
        }
      }
    })

    for (const testCase of cases) {
      it(`Should preserve prefix matching for unquoted ${testCase.term}`, async function () {
        const body = await command.advancedVideoSearch({
          search: {
            search: testCase.term,
            searchTarget: 'local',
            count: 100
          }
        })

        const names = body.data.map(video => video.name)

        expect(names).to.include.members([
          testCase.exactTitle,
          testCase.prefixedTitle
        ])
      })

      it(`Should only match the complete word for "${testCase.term}"`, async function () {
        const body = await command.advancedVideoSearch({
          search: {
            search: `"${testCase.term}"`,
            searchTarget: 'local',
            count: 100
          }
        })

        const names = body.data.map(video => video.name)

        expect(names).to.deep.equal([ testCase.exactTitle ])
        expect(body.total).to.equal(1)
      })
    }
  })

  describe('Quoted search edge cases', function () {
    before(async function () {
      this.timeout(120000)

      const videos = [
        {
          name: 'Quoted description exact fixture',
          description: 'A guide about desc7843.',
          tags: []
        },
        {
          name: 'Quoted description prefix fixture',
          description: 'A guide about desc7843plus.',
          tags: []
        },
        {
          name: 'Quoted tag exact fixture',
          description: 'Neutral fixture content.',
          tags: [ 'tag7843' ]
        },
        {
          name: 'Quoted tag prefix fixture',
          description: 'Neutral fixture content.',
          tags: [ 'tag7843plus' ]
        }
      ]

      for (const video of videos) {
        await server.videos.upload({
          attributes: {
            ...video,
            fixture: 'video_short.mp4',
            privacy: VideoPrivacy.PUBLIC,
            nsfw: false
          }
        })
      }
    })

    const cases = [
      {
        name: 'Should match a complete word found only in the description',
        search: '"desc7843"',
        expectedNames: [ 'Quoted description exact fixture' ]
      },
      {
        name: 'Should match a complete tag regardless of case and exclude tag prefixes',
        search: '"TAG7843"',
        expectedNames: [ 'Quoted tag exact fixture' ]
      },
      {
        name: 'Should ignore case in quoted full text searches',
        search: '"DESC7843"',
        expectedNames: [ 'Quoted description exact fixture' ]
      },
      {
        name: 'Should accept whitespace around a quoted word',
        search: '  "desc7843"  ',
        expectedNames: [ 'Quoted description exact fixture' ]
      },
      {
        name: 'Should return no result for an unknown quoted word',
        search: '"zzznomatch7843"',
        expectedNames: []
      }
    ]

    for (const testCase of cases) {
      it(testCase.name, async function () {
        const body = await command.advancedVideoSearch({
          search: {
            search: testCase.search,
            searchTarget: 'local',
            count: 100
          }
        })

        const names = body.data.map(video => video.name)

        expect(names).to.deep.equal(testCase.expectedNames)
        expect(body.total).to.equal(testCase.expectedNames.length)
      })
    }
  })

  after(async function () {
    await cleanupTests([ server, remoteServer ])
  })
})
