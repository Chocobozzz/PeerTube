/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { HttpStatusCode, VideoCommentPolicy, VideoCreateResult, VideoPrivacy } from '@peertube/peertube-models'
import {
  PeerTubeServer,
  PluginsCommand,
  cleanupTests,
  createMultipleServers,
  createSingleServer,
  doubleFollow,
  makeGetRequest,
  makeRawRequest,
  setAccessTokensToServers,
  setDefaultChannelAvatar,
  setDefaultVideoChannel,
  stopFfmpeg,
  waitJobs
} from '@peertube/peertube-server-commands'
import { expectEndWith, expectStartWith, testImageSize, waitUntilAssertionsPass } from '@tests/shared/checks.js'
import * as chai from 'chai'
import chaiJSONSChema from 'chai-json-schema'
import chaiXML from 'chai-xml'
import { XMLParser } from 'fast-xml-parser'
import { SyntaxValidator as XMLValidator } from 'fast-xml-validator'

chai.use(chaiXML)
chai.use(chaiJSONSChema)
chai.config.includeStack = true

const expect = chai.expect

function parseXMLFeed (rss: string) {
  expect(XMLValidator.validate(rss)).to.be.true

  const parser = new XMLParser({ parseAttributeValue: true, ignoreAttributes: false })
  return parser.parse(rss)
}

// Chapters updates clear the feed cache asynchronously, after the transaction commit
async function waitForPodcastChaptersTag (getItem: () => Promise<any>, shouldExist: boolean) {
  for (let i = 0; i < 20; i++) {
    const chaptersTag = (await getItem())['podcast:chapters']
    if (!!chaptersTag === shouldExist) return chaptersTag

    await wait(100)
  }

  return (await getItem())['podcast:chapters']
}

describe('Test syndication feeds', () => {
  let servers: PeerTubeServer[] = []
  let serverHLSOnly: PeerTubeServer

  let userAccessToken: string
  let rootAccountId: number
  let rootChannelIdServer1: number

  let userAccountId: number
  let userChannelId: number
  let userFeedToken: string

  let videoIdWithComments: string
  let videoIdWithoutComments: string
  let liveId: string
  let podcastPlaylistId: number
  let privateVideoId: string

  before(async function () {
    this.timeout(120000)

    // Run servers
    servers = await createMultipleServers(2)
    serverHLSOnly = await createSingleServer(3)

    await setAccessTokensToServers([ ...servers, serverHLSOnly ])
    await setDefaultChannelAvatar([ servers[0], serverHLSOnly ])
    await setDefaultVideoChannel([ ...servers, serverHLSOnly ])
    await doubleFollow(servers[0], servers[1])

    await servers[0].config.enableLive({ allowReplay: false, transcoding: false })
    await serverHLSOnly.config.enableTranscoding({ webVideo: false, hls: true, with0p: true, resolutions: 'max' })

    {
      const user = await servers[0].users.getMyInfo()
      rootAccountId = user.account.id
      rootChannelIdServer1 = user.videoChannels[0].id
    }

    {
      userAccessToken = await servers[0].users.generateUserAndToken('john')

      const user = await servers[0].users.getMyInfo({ token: userAccessToken })
      userAccountId = user.account.id
      userChannelId = user.videoChannels[0].id

      const token = await servers[0].users.getMyScopedTokens({ token: userAccessToken })
      userFeedToken = token.feedToken
    }

    {
      const { uuid } = await servers[0].videos.upload({ token: userAccessToken, attributes: { name: 'user video' } })
      videoIdWithoutComments = uuid
    }

    {
      const attributes = {
        name: 'my super name for server 1',
        description: 'my super description for server 1',
        fixture: 'video_short.webm'
      }
      const { uuid } = await servers[0].videos.upload({ attributes })
      videoIdWithComments = uuid

      await servers[0].comments.createThread({ videoId: uuid, text: 'super comment 1' })
      await servers[0].comments.createThread({ videoId: uuid, text: 'super comment 2' })

      const playlist = await servers[0].playlists.quickCreate({
        displayName: 'Podcast playlist',
        channelId: rootChannelIdServer1
      })

      podcastPlaylistId = playlist.id
      await servers[0].playlists.addElement({ playlistId: podcastPlaylistId, attributes: { videoId: uuid } })

      const privateVideo = await servers[0].videos.quickUpload({ name: 'private', privacy: VideoPrivacy.PRIVATE })
      await servers[0].playlists.addElement({ playlistId: podcastPlaylistId, attributes: { videoId: privateVideo.id } })
      privateVideoId = privateVideo.uuid
    }

    {
      const attributes = { name: 'unlisted video', privacy: VideoPrivacy.UNLISTED }
      const { id } = await servers[0].videos.upload({ attributes })

      await servers[0].comments.createThread({ videoId: id, text: 'comment on unlisted video' })
    }

    {
      const attributes = { name: 'password protected video', privacy: VideoPrivacy.PASSWORD_PROTECTED, videoPasswords: [ 'password' ] }
      const { id } = await servers[0].videos.upload({ attributes })

      await servers[0].comments.createThread({ videoId: id, text: 'comment on password protected video' })
    }

    {
      await serverHLSOnly.config.updateExistingConfig({
        newConfig: {
          transcoding: {
            alwaysTranscodePodcastOptimizedAudio: true
          }
        }
      })
      await serverHLSOnly.videos.upload({ attributes: { name: 'hls only video', nsfw: true } })
    }

    await waitJobs([ ...servers, serverHLSOnly ])

    await servers[0].plugins.install({ path: PluginsCommand.getPluginTestPath('-podcast-custom-tags') })
  })

  describe('All feed', function () {
    it('Should be well formed XML (covers RSS 2.0 and ATOM 1.0 endpoints)', async function () {
      for (const feed of [ 'video-comments' as 'video-comments', 'videos' as 'videos' ]) {
        const rss = await servers[0].feed.getXML({ feed, ignoreCache: true })
        expect(rss).xml.to.be.valid()

        const atom = await servers[0].feed.getXML({ feed, format: 'atom', ignoreCache: true })
        expect(atom).xml.to.be.valid()
      }
    })

    it('Should be well formed XML (covers Podcast endpoint)', async function () {
      const podcast = await servers[0].feed.getPodcastXML({ ignoreCache: true, channelId: rootChannelIdServer1 })
      expect(podcast).xml.to.be.valid()

      const playlistPodcast = await servers[0].feed.getPodcastXML({ ignoreCache: true, playlistId: podcastPlaylistId })
      expect(playlistPodcast).xml.to.be.valid()
    })

    it('Should be well formed JSON (covers JSON feed 1.0 endpoint)', async function () {
      for (const feed of [ 'video-comments' as 'video-comments', 'videos' as 'videos' ]) {
        const jsonText = await servers[0].feed.getJSON({ feed, ignoreCache: true })
        expect(JSON.parse(jsonText)).to.be.jsonSchema({ type: 'object' })
      }
    })

    it('Should serve the endpoint with a classic request', async function () {
      await makeGetRequest({
        url: servers[0].url,
        path: '/feeds/videos.xml',
        accept: 'application/xml',
        expectedStatus: HttpStatusCode.OK_200
      })
    })

    it('Should forbid indexation of feeds, including cached responses', async function () {
      const paths = [
        '/feeds/videos.xml',
        '/feeds/videos.json',
        '/feeds/video-comments.xml'
      ]

      for (const path of paths) {
        for (let i = 0; i < 2; i++) {
          const res = await makeGetRequest({ url: servers[0].url, path, accept: '*/*', expectedStatus: HttpStatusCode.OK_200 })

          expect(res.headers['x-robots-tag'], path).to.equal('noindex')
        }
      }
    })

    it('Should not forbid indexation of podcast feeds', async function () {
      const path = '/feeds/podcast/videos.xml?videoChannelId=' + rootChannelIdServer1

      for (let i = 0; i < 2; i++) {
        const res = await makeGetRequest({ url: servers[0].url, path, accept: '*/*', expectedStatus: HttpStatusCode.OK_200 })

        expect(res.headers['x-robots-tag']).to.not.exist
      }
    })

    it('Should refuse to serve the endpoint without accept header', async function () {
      await makeGetRequest({ url: servers[0].url, path: '/feeds/videos.xml', expectedStatus: HttpStatusCode.NOT_ACCEPTABLE_406 })
    })
  })

  describe('Videos feed', function () {
    describe('Podcast feed', function () {
      describe('Channel podcast feed', function () {
        async function getUserChannelItem () {
          const xmlDoc = parseXMLFeed(
            await servers[0].feed.getPodcastXML({ ignoreCache: false, channelId: userChannelId })
          )

          return xmlDoc.rss.channel.item
        }

        it('Should contain a valid podcast enclosures', async function () {
          // Since podcast feeds should only work on the server they originate on,
          // only test the first server where the videos reside
          const xmlDoc = parseXMLFeed(
            await servers[0].feed.getPodcastXML({ ignoreCache: false, channelId: servers[0].store.channel.id })
          )

          expect(xmlDoc.rss.channel['podcast:medium']).to.equal('video')

          const itemGuid = xmlDoc.rss.channel.item.guid
          expect(itemGuid).to.exist
          expect(itemGuid['@_isPermaLink']).to.equal(true)

          const enclosure = xmlDoc.rss.channel.item.enclosure
          expect(enclosure).to.exist
          expect(enclosure['@_url']).to.contain(`${servers[0].url}/static/web-videos/`)
          expect(enclosure['@_type']).to.equal('video/webm')

          const alternateEnclosure = xmlDoc.rss.channel.item['podcast:alternateEnclosure']
          expect(alternateEnclosure).to.exist

          expect(alternateEnclosure['@_type']).to.equal('video/webm')
          expect(alternateEnclosure['@_length']).to.equal(218910)
          expect(alternateEnclosure['@_lang']).to.equal('zh')
          expect(alternateEnclosure['@_title']).to.equal('720p')
          expect(alternateEnclosure['@_default']).to.equal(true)

          expect(alternateEnclosure['podcast:source'][0]['@_uri']).to.contain('-720.webm')
          expect(alternateEnclosure['podcast:source'][0]['@_uri']).to.equal(enclosure['@_url'])
          expect(alternateEnclosure['podcast:source'][1]['@_uri']).to.contain('-720.torrent')
          expect(alternateEnclosure['podcast:source'][1]['@_contentType']).to.equal('application/x-bittorrent')
          expect(alternateEnclosure['podcast:source'][2]['@_uri']).to.contain('magnet:?')
        })

        it('Should contain a valid podcast enclosures with HLS only', async function () {
          const xmlDoc = parseXMLFeed(
            await serverHLSOnly.feed.getPodcastXML({ ignoreCache: false, channelId: serverHLSOnly.store.channel.id })
          )

          const itemGuid = xmlDoc.rss.channel.item.guid
          expect(itemGuid).to.exist
          expect(itemGuid['@_isPermaLink']).to.equal(true)

          const enclosure = xmlDoc.rss.channel.item.enclosure
          expect(enclosure).to.exist
          expectStartWith(enclosure['@_url'], `${serverHLSOnly.url}/static/web-videos/`)
          expect(enclosure['@_url']).to.contain('.mp4')
          expect(enclosure['@_type']).to.equal('audio/x-m4a')

          const res = await makeRawRequest({ url: enclosure['@_url'], expectedStatus: HttpStatusCode.OK_200 })
          expect(res.headers['content-type']).to.equal('video/mp4')
          expect(res.headers['content-disposition']).to.not.exist

          const alternateEnclosures = xmlDoc.rss.channel.item['podcast:alternateEnclosure']
          expect(alternateEnclosures).to.be.an('array')

          expect(alternateEnclosures.length).to.equal(7) // Web video audio + HLS (144p, 240p, 360p, 480p, 720p) + m3u8 master playlist

          const audioEnclosure = alternateEnclosures.find(e => e['@_type'] === 'audio/x-m4a')
          expect(audioEnclosure).to.exist
          expect(audioEnclosure['@_default']).to.equal(true)
          expect(audioEnclosure['podcast:source'][0]['@_uri']).to.equal(enclosure['@_url'])

          const videoEnclosure = alternateEnclosures.find(e => e['@_type'] === 'video/mp4')
          expect(videoEnclosure).to.exist
          expect(videoEnclosure['@_default']).to.equal(false)
          expectStartWith(videoEnclosure['podcast:source']['@_uri'], `${serverHLSOnly.url}/download/videos/generate/`)

          const hlsEnclosure = alternateEnclosures.find(e => e['@_type'] === 'application/x-mpegURL')
          expect(hlsEnclosure).to.exist
          expect(hlsEnclosure['@_lang']).to.equal('zh')
          expect(hlsEnclosure['@_title']).to.equal('HLS')
          expect(hlsEnclosure['@_default']).to.equal(false)

          expect(hlsEnclosure['podcast:source']['@_uri']).to.contain('-master.m3u8')
        })

        it('Should contain a valid podcast:socialInteract', async function () {
          const xmlDoc = parseXMLFeed(
            await servers[0].feed.getPodcastXML({ ignoreCache: false, channelId: servers[0].store.channel.id })
          )

          const item = xmlDoc.rss.channel.item
          const socialInteract = item['podcast:socialInteract']
          expect(socialInteract).to.exist
          expect(socialInteract['@_protocol']).to.equal('activitypub')
          expect(socialInteract['@_uri']).to.exist
          expect(socialInteract['@_accountUrl']).to.exist
        })

        it('Should add podcast:chapters and invalidate the cache when chapters are updated', async function () {
          expect((await getUserChannelItem())['podcast:chapters']).to.not.exist

          await servers[0].chapters.update({
            token: userAccessToken,
            videoId: videoIdWithoutComments,
            chapters: [
              { timecode: 0, title: 'Intro' },
              { timecode: 1, title: 'Second chapter' }
            ]
          })

          const chaptersTag = await waitForPodcastChaptersTag(getUserChannelItem, true)
          expect(chaptersTag).to.exist
          expect(chaptersTag['@_type']).to.equal('application/json+chapters')
          expect(chaptersTag['@_url']).to.equal(`${servers[0].url}/feeds/podcast/video-chapters.json?videoId=${videoIdWithoutComments}`)
        })

        it('Should get video chapters in the Podcasting 2.0 JSON format', async function () {
          const body = await servers[0].feed.getPodcastChapters({ videoId: videoIdWithoutComments })

          expect(body).to.deep.equal({
            version: '1.2.0',
            chapters: [
              { startTime: 0, title: 'Intro' },
              { startTime: 1, title: 'Second chapter' }
            ]
          })

          const res = await makeGetRequest({
            url: servers[0].url,
            path: '/feeds/podcast/video-chapters.json',
            query: { videoId: videoIdWithoutComments },
            accept: '*/*',
            expectedStatus: HttpStatusCode.OK_200
          })

          expectStartWith(res.headers['content-type'], 'application/json+chapters')
        })

        it('Should fail to get video chapters with invalid parameters', async function () {
          const options = { url: servers[0].url, path: '/feeds/podcast/video-chapters.json', accept: 'application/json+chapters' }

          await makeGetRequest({ ...options, expectedStatus: HttpStatusCode.BAD_REQUEST_400 })

          await makeGetRequest({
            ...options,
            query: { videoId: '00000000-0000-4000-8000-000000000000' },
            expectedStatus: HttpStatusCode.NOT_FOUND_404
          })

          await makeGetRequest({ ...options, query: { videoId: privateVideoId }, expectedStatus: HttpStatusCode.UNAUTHORIZED_401 })

          await makeGetRequest({
            ...options,
            accept: 'application/xml',
            query: { videoId: videoIdWithoutComments },
            expectedStatus: HttpStatusCode.NOT_ACCEPTABLE_406
          })
        })

        it('Should remove podcast:chapters when chapters are removed', async function () {
          await servers[0].chapters.update({ token: userAccessToken, videoId: videoIdWithoutComments, chapters: [] })

          expect(await waitForPodcastChaptersTag(getUserChannelItem, false)).to.not.exist
        })

        it('Should contain a valid support custom tags for plugins', async function () {
          const xmlDoc = parseXMLFeed(
            await servers[0].feed.getPodcastXML({ ignoreCache: false, channelId: userChannelId })
          )

          const fooTag = xmlDoc.rss.channel.fooTag
          expect(fooTag).to.exist
          expect(fooTag['@_bar']).to.equal('baz')
          expect(fooTag['#text']).to.equal(42)

          const bizzBuzzItem = xmlDoc.rss.channel['biz:buzzItem']
          expect(bizzBuzzItem).to.exist

          let nestedTag = bizzBuzzItem.nestedTag
          expect(nestedTag).to.exist
          expect(nestedTag).to.equal('example nested tag')

          const item = xmlDoc.rss.channel.item
          const fizzTag = item.fizzTag
          expect(fizzTag).to.exist
          expect(fizzTag['@_bar']).to.equal('baz')
          expect(fizzTag['#text']).to.equal(21)

          const bizzBuzz = item['biz:buzz']
          expect(bizzBuzz).to.exist

          nestedTag = bizzBuzz.nestedTag
          expect(nestedTag).to.exist
          expect(nestedTag).to.equal('example nested tag')
        })

        it('Should contain a valid podcast:liveItem for live streams', async function () {
          this.timeout(120000)

          const { uuid } = await servers[0].live.create({
            fields: {
              name: 'live-0',
              privacy: VideoPrivacy.PUBLIC,
              channelId: rootChannelIdServer1,
              permanentLive: false
            }
          })
          liveId = uuid

          const ffmpeg = await servers[0].live.sendRTMPStreamInVideo({ videoId: liveId, copyCodecs: true, fixtureName: 'video_short.mp4' })
          await servers[0].live.waitUntilPublished({ videoId: liveId })

          const xmlDoc = parseXMLFeed(
            await servers[0].feed.getPodcastXML({ ignoreCache: false, channelId: servers[0].store.channel.id })
          )
          const liveItem = xmlDoc.rss.channel['podcast:liveItem']
          expect(liveItem.title).to.equal('live-0')
          expect(liveItem.guid['@_isPermaLink']).to.equal(true)
          expect(liveItem['@_status']).to.equal('live')

          const enclosure = liveItem.enclosure
          const alternateEnclosure = liveItem['podcast:alternateEnclosure']
          expect(alternateEnclosure).to.exist
          expect(alternateEnclosure['@_type']).to.equal('application/x-mpegURL')
          expect(alternateEnclosure['@_title']).to.equal('HLS live stream')
          expect(alternateEnclosure['@_default']).to.equal(true)

          expect(alternateEnclosure['podcast:source']['@_uri']).to.contain('/master.m3u8')
          expect(alternateEnclosure['podcast:source']['@_uri']).to.equal(enclosure['@_url'])

          await stopFfmpeg(ffmpeg)

          await servers[0].live.waitUntilEnded({ videoId: liveId })

          await waitJobs(servers)
        })

        it('Should have valid itunes metadata', async function () {
          const xmlDoc = parseXMLFeed(
            await serverHLSOnly.feed.getPodcastXML({ ignoreCache: false, channelId: serverHLSOnly.store.channel.id })
          )

          const channel = xmlDoc.rss.channel

          expect(channel['language']).to.equal('zh')

          expect(channel['category']).to.equal('Sports')
          expect(channel['itunes:category']['@_text']).to.equal('Sports')

          expect(channel['itunes:explicit']).to.equal(true)

          expect(channel['itunes:author']).to.equal('PeerTube')

          {
            expect(channel['itunes:image']['@_href']).to.exist

            const { body } = await makeRawRequest({ url: channel['itunes:image']['@_href'], expectedStatus: HttpStatusCode.OK_200 })
            await testImageSize({ buffer: body, width: 1500, height: 1500 })
          }

          const item = xmlDoc.rss.channel.item

          expect(item['itunes:duration']).to.equal(5)

          {
            expect(item['itunes:image']['@_href']).to.exist

            const { body } = await makeRawRequest({ url: item['itunes:image']['@_href'], expectedStatus: HttpStatusCode.OK_200 })
            await testImageSize({ buffer: body, width: 1400, height: 1400 })
          }
        })

        it('Should have p20url podcast txt attribute with local podcast feed', async function () {
          const xmlDoc = parseXMLFeed(
            await servers[0].feed.getPodcastXML({ ignoreCache: false, channelId: servers[0].store.channel.id })
          )

          const podcastUrlEl = xmlDoc.rss.channel['podcast:txt']
          expect(podcastUrlEl).to.exist
          expect(podcastUrlEl['@_purpose']).to.equal('p20url')
          expect(podcastUrlEl['#text']).to.equal(
            servers[0].url + '/feeds/podcast/videos.xml?videoChannelId=' + servers[0].store.channel.id
          )
        })

        it('Should have p20url podcast txt attribute with remote classic RSS feed with channel', async function () {
          const videoChannelId = await servers[1].channels.getIdOf({ channelName: 'root_channel@' + servers[0].host })

          const rss = await servers[1].feed.getXML({
            feed: 'videos',
            ignoreCache: true,
            query: { videoChannelId }
          })

          const parser = new XMLParser({ parseAttributeValue: true, ignoreAttributes: false })
          const xmlDoc = parser.parse(rss)

          const podcastUrlEl = xmlDoc.rss.channel['podcast:txt']
          expect(podcastUrlEl).to.exist
          expect(podcastUrlEl['@_purpose']).to.equal('p20url')
          expect(podcastUrlEl['#text']).to.equal(servers[1].url + '/feeds/podcast/videos.xml?videoChannelId=' + videoChannelId)
        })

        it('Should not have p20url podcast txt attribute with classic RSS feed without channel', async function () {
          const rss = await serverHLSOnly.feed.getXML({ feed: 'videos', ignoreCache: true })
          const parser = new XMLParser({ parseAttributeValue: true, ignoreAttributes: false })
          const xmlDoc = parser.parse(rss)

          const podcastUrlEl = xmlDoc.rss.channel['podcast:txt']
          expect(podcastUrlEl).to.not.exist
        })

        it('Should sort by originallyPublishedAt', async function () {
          const { uuid } = await servers[0].videos.upload({ attributes: { name: 'last video', originallyPublishedAt: '1970-01-01' } })

          const xmlDoc = parseXMLFeed(
            await servers[0].feed.getPodcastXML({ ignoreCache: false, channelId: serverHLSOnly.store.channel.id })
          )

          expect(xmlDoc.rss.channel.item.map(i => i.title)).to.deep.equal([ 'my super name for server 1', 'last video' ])

          await servers[0].videos.remove({ id: uuid })
        })
      })

      describe('Playlist podcast feed', function () {
        let xmlDoc: any
        let newVideo: VideoCreateResult

        before(async function () {
          newVideo = await servers[0].videos.quickUpload({ name: 'new video for playlist' })
        })

        it('Should contain a valid podcast enclosures', async function () {
          xmlDoc = parseXMLFeed(
            await servers[0].feed.getPodcastXML({ ignoreCache: false, playlistId: podcastPlaylistId })
          )

          const channel = xmlDoc.rss.channel
          expect(channel.title).to.equal('Podcast playlist')
          expect(channel['podcast:medium']).to.equal('video')
        })

        it('Should set podcast medium with audio enclosure preference', async function () {
          const xmlDoc = parseXMLFeed(
            await servers[0].feed.getPodcastXML({ ignoreCache: false, playlistId: podcastPlaylistId, enclosurePreference: 'audio' })
          )

          expect(xmlDoc.rss.channel['podcast:medium']).to.equal('podcast')
        })

        it('Should not contain private video', function () {
          const items = Array.isArray(xmlDoc.rss.channel.item)
            ? xmlDoc.rss.channel.item
            : [ xmlDoc.rss.channel.item ]

          expect(items.length).to.equal(1)
          expect(items[0].title).to.equal('my super name for server 1')
        })

        it('Should contain unlisted videos', async function () {
          const unlisted = await servers[0].videos.quickUpload({ name: 'unlisted video for playlist', privacy: VideoPrivacy.UNLISTED })
          await servers[0].playlists.addElement({ playlistId: podcastPlaylistId, attributes: { videoId: unlisted.id } })

          const rss = await servers[0].feed.getPodcastXML({ ignoreCache: false, playlistId: podcastPlaylistId })
          const xmlDoc = parseXMLFeed(rss)

          const items = xmlDoc.rss.channel.item

          expect(items.length).to.equal(2)
          expect(items.some((i: any) => i.title === 'unlisted video for playlist')).to.equal(true)

          await servers[0].videos.remove({ id: unlisted.id })
          await waitJobs(servers[0])
        })

        it('Should have valid itunes metadata', async function () {
          const channel = xmlDoc.rss.channel

          expect(channel['language']).to.equal('zh')

          expect(channel['category']).to.equal('Sports')
          expect(channel['itunes:category']['@_text']).to.equal('Sports')

          expect(channel['itunes:explicit']).to.equal(true)

          expect(channel['itunes:author']).to.equal('Main root channel')

          {
            const itunesImageHref = channel['itunes:image']['@_href']
            expect(itunesImageHref).to.exist

            expect(itunesImageHref).to.contain('/thumbnails/')

            const { body } = await makeRawRequest({ url: itunesImageHref, expectedStatus: HttpStatusCode.OK_200 })
            await testImageSize({ buffer: body, width: 1400, height: 1400 })
          }

          const item = xmlDoc.rss.channel.item

          expect(item['itunes:duration']).to.equal(5)

          {
            expect(item['itunes:image']['@_href']).to.exist

            const { body } = await makeRawRequest({ url: item['itunes:image']['@_href'], expectedStatus: HttpStatusCode.OK_200 })
            await testImageSize({ buffer: body, width: 1400, height: 1400 })
          }
        })

        it('Should have p20url podcast txt attribute with local podcast feed', async function () {
          const podcastUrlEl = xmlDoc.rss.channel['podcast:txt']
          expect(podcastUrlEl).to.exist
          expect(podcastUrlEl['@_purpose']).to.equal('p20url')
          expect(podcastUrlEl['#text']).to.equal(
            servers[0].url + '/feeds/podcast/videos.xml?playlistId=' + podcastPlaylistId
          )
        })

        it('Should sort by playlist position', async function () {
          await servers[0].playlists.addElement({ playlistId: podcastPlaylistId, attributes: { videoId: newVideo.id } })

          {
            const xmlDoc = parseXMLFeed(
              await servers[0].feed.getPodcastXML({ ignoreCache: false, playlistId: podcastPlaylistId })
            )

            expect(xmlDoc.rss.channel.item.map(i => i.title)).to.deep.equal([ 'new video for playlist', 'my super name for server 1' ])
          }

          // Last element becomes the first
          await servers[0].playlists.reorderElements({
            playlistId: podcastPlaylistId,
            attributes: { startPosition: 4, insertAfterPosition: 0 }
          })

          {
            const xmlDoc = parseXMLFeed(
              await servers[0].feed.getPodcastXML({ ignoreCache: true, playlistId: podcastPlaylistId })
            )

            expect(xmlDoc.rss.channel.item.map(i => i.title)).to.deep.equal([ 'my super name for server 1', 'new video for playlist' ])
          }
        })

        it('Should invalidate the podcast cache if an element is added or updated', async function () {
          const getItem = async () => {
            const xmlDoc = parseXMLFeed(
              await servers[0].feed.getPodcastXML({ ignoreCache: false, playlistId: podcastPlaylistId })
            )

            const items = xmlDoc.rss.channel.item

            expect(items.length).to.equal(2)

            return items[1]
          }

          expect((await getItem()).title).to.equal('new video for playlist')

          await servers[0].videos.update({ id: newVideo.id, attributes: { name: 'updated name for new video' } })
          expect((await getItem()).title).to.equal('updated name for new video')
        })

        it('Should invalidate the podcast cache if chapters of an element are updated', async function () {
          const getItem = async () => {
            const xmlDoc = parseXMLFeed(
              await servers[0].feed.getPodcastXML({ ignoreCache: false, playlistId: podcastPlaylistId })
            )

            return xmlDoc.rss.channel.item[1]
          }

          expect((await getItem())['podcast:chapters']).to.not.exist

          await servers[0].chapters.update({ videoId: newVideo.id, chapters: [ { timecode: 0, title: 'Intro' } ] })

          const chaptersTag = await waitForPodcastChaptersTag(getItem, true)
          expect(chaptersTag['@_url']).to.equal(`${servers[0].url}/feeds/podcast/video-chapters.json?videoId=${newVideo.uuid}`)
        })

        after(async function () {
          await servers[0].videos.remove({ id: newVideo.id })

          await waitJobs(servers[0])
        })
      })

      describe('Enclosure preference', function () {
        let channelId: number

        before(async function () {
          this.timeout(120000)

          const { id } = await servers[0].channels.create({
            attributes: {
              name: 'enclosure-preference'
            }
          })
          channelId = id

          await servers[0].config.enableTranscoding({ webVideo: true, hls: true, with0p: true, resolutions: 'max' })

          await servers[0].videos.quickUpload({ name: 'video for enclosure preference', channelId })

          await waitJobs(servers)
        })

        it('Should filter by enclosurePreference "video"', async function () {
          const xmlDoc = parseXMLFeed(
            await servers[0].feed.getPodcastXML({
              ignoreCache: false,
              channelId,
              enclosurePreference: 'video'
            })
          )

          expect(xmlDoc.rss.channel['podcast:medium']).to.equal('video')

          const enclosure = xmlDoc.rss.channel.item.enclosure
          expectEndWith(enclosure['@_url'], '-720.mp4')
          expect(enclosure['@_type']).to.equal('video/mp4')
        })

        it('Should filter by enclosurePreference "audio"', async function () {
          const xmlDoc = parseXMLFeed(
            await servers[0].feed.getPodcastXML({
              ignoreCache: false,
              channelId,
              enclosurePreference: 'audio'
            })
          )

          expect(xmlDoc.rss.channel['podcast:medium']).to.equal('podcast')

          const enclosure = xmlDoc.rss.channel.item.enclosure
          expectEndWith(enclosure['@_url'], '-0.mp4')
          expect(enclosure['@_type']).to.equal('audio/x-m4a')
        })

        it('Should filter by enclosurePreference "m3u8"', async function () {
          const xmlDoc = parseXMLFeed(
            await servers[0].feed.getPodcastXML({
              ignoreCache: false,
              channelId,
              enclosurePreference: 'm3u8'
            })
          )

          expect(xmlDoc.rss.channel['podcast:medium']).to.equal('video')

          const enclosure = xmlDoc.rss.channel.item.enclosure
          expectEndWith(enclosure['@_url'], '-master.m3u8')
          expect(enclosure['@_type']).to.equal('application/x-mpegURL')
        })

        after(async function () {
          await servers[0].channels.delete({ channelName: 'enclosure-preference' })

          await waitJobs(servers)
        })
      })

      describe('Podcast email', function () {
        function getPodcastXMLs () {
          return Promise.all([
            servers[0].feed.getPodcastXML({ ignoreCache: true, channelId: servers[0].store.channel.id }),
            servers[0].feed.getPodcastXML({ ignoreCache: true, playlistId: podcastPlaylistId })
          ])
        }

        it('Should not have the public email in the podcast feed', async function () {
          for (const xmlDoc of await getPodcastXMLs()) {
            const channel = parseXMLFeed(xmlDoc).rss.channel

            expect(channel['itunes:owner']['itunes:email']).to.be.empty
          }
        })

        it('Should set the channel public email', async function () {
          await servers[0].channels.update({
            channelName: servers[0].store.channel.name,
            attributes: { publicEmail: 'super-email@example.com' }
          })

          for (const xmlDoc of await getPodcastXMLs()) {
            const channel = parseXMLFeed(xmlDoc).rss.channel

            expect(channel['itunes:owner']['itunes:email']).to.equal('super-email@example.com')
          }
        })
      })
    })

    describe('JSON feed', function () {
      it('Should contain a valid \'attachments\' object', async function () {
        for (const server of servers) {
          const json = await server.feed.getJSON({ feed: 'videos', ignoreCache: true })
          const jsonObj = JSON.parse(json)
          expect(jsonObj.items.length).to.be.equal(2)
          expect(jsonObj.items[0].attachments).to.exist
          expect(jsonObj.items[0].attachments.length).to.be.eq(1)
          expect(jsonObj.items[0].attachments[0].mime_type).to.be.eq('application/x-bittorrent')
          expect(jsonObj.items[0].attachments[0].size_in_bytes).to.be.eq(218910)
          expect(jsonObj.items[0].attachments[0].url).to.contain('720.torrent')
        }
      })

      it('Should filter by account', async function () {
        {
          const json = await servers[0].feed.getJSON({ feed: 'videos', query: { accountId: rootAccountId }, ignoreCache: true })
          const jsonObj = JSON.parse(json)
          expect(jsonObj.items.length).to.be.equal(1)
          expect(jsonObj.items[0].title).to.equal('my super name for server 1')
          expect(jsonObj.items[0].author.name).to.equal('Main root channel')
        }

        {
          const json = await servers[0].feed.getJSON({ feed: 'videos', query: { accountId: userAccountId }, ignoreCache: true })
          const jsonObj = JSON.parse(json)
          expect(jsonObj.items.length).to.be.equal(1)
          expect(jsonObj.items[0].title).to.equal('user video')
          expect(jsonObj.items[0].author.name).to.equal('Main john channel')
        }

        for (const server of servers) {
          {
            const json = await server.feed.getJSON({ feed: 'videos', query: { accountName: 'root@' + servers[0].host }, ignoreCache: true })
            const jsonObj = JSON.parse(json)
            expect(jsonObj.items.length).to.be.equal(1)
            expect(jsonObj.items[0].title).to.equal('my super name for server 1')
          }

          {
            const json = await server.feed.getJSON({ feed: 'videos', query: { accountName: 'john@' + servers[0].host }, ignoreCache: true })
            const jsonObj = JSON.parse(json)
            expect(jsonObj.items.length).to.be.equal(1)
            expect(jsonObj.items[0].title).to.equal('user video')
          }
        }
      })

      it('Should filter by video channel', async function () {
        {
          const json = await servers[0].feed.getJSON({ feed: 'videos', query: { videoChannelId: rootChannelIdServer1 }, ignoreCache: true })
          const jsonObj = JSON.parse(json)
          expect(jsonObj.items.length).to.be.equal(1)
          expect(jsonObj.items[0].title).to.equal('my super name for server 1')
          expect(jsonObj.items[0].author.name).to.equal('Main root channel')
        }

        {
          const json = await servers[0].feed.getJSON({ feed: 'videos', query: { videoChannelId: userChannelId }, ignoreCache: true })
          const jsonObj = JSON.parse(json)
          expect(jsonObj.items.length).to.be.equal(1)
          expect(jsonObj.items[0].title).to.equal('user video')
          expect(jsonObj.items[0].author.name).to.equal('Main john channel')
        }

        for (const server of servers) {
          {
            const query = { videoChannelName: 'root_channel@' + servers[0].host }
            const json = await server.feed.getJSON({ feed: 'videos', query, ignoreCache: true })
            const jsonObj = JSON.parse(json)
            expect(jsonObj.items.length).to.be.equal(1)
            expect(jsonObj.items[0].title).to.equal('my super name for server 1')
          }

          {
            const query = { videoChannelName: 'john_channel@' + servers[0].host }
            const json = await server.feed.getJSON({ feed: 'videos', query, ignoreCache: true })
            const jsonObj = JSON.parse(json)
            expect(jsonObj.items.length).to.be.equal(1)
            expect(jsonObj.items[0].title).to.equal('user video')
          }
        }
      })

      it('Should correctly have videos feed with HLS only', async function () {
        this.timeout(120000)

        const json = await serverHLSOnly.feed.getJSON({ feed: 'videos', ignoreCache: true })
        const jsonObj = JSON.parse(json)
        expect(jsonObj.items.length).to.be.equal(1)
        expect(jsonObj.items[0].attachments).to.exist
        expect(jsonObj.items[0].attachments.length).to.be.eq(7)

        for (let i = 0; i < 7; i++) {
          expect(jsonObj.items[0].attachments[i].mime_type).to.be.eq('application/x-bittorrent')
          expect(jsonObj.items[0].attachments[i].size_in_bytes).to.be.greaterThan(0)
          expect(jsonObj.items[0].attachments[i].url).to.exist
        }
      })

      it('Should not display waiting live videos', async function () {
        const { uuid } = await servers[0].live.create({
          fields: {
            name: 'live',
            privacy: VideoPrivacy.PUBLIC,
            channelId: rootChannelIdServer1
          }
        })
        liveId = uuid

        const json = await servers[0].feed.getJSON({ feed: 'videos', ignoreCache: true })

        const jsonObj = JSON.parse(json)
        expect(jsonObj.items.length).to.be.equal(2)
        expect(jsonObj.items[0].title).to.equal('my super name for server 1')
        expect(jsonObj.items[1].title).to.equal('user video')
      })

      it('Should display published live videos', async function () {
        this.timeout(120000)

        const ffmpeg = await servers[0].live.sendRTMPStreamInVideo({ videoId: liveId, copyCodecs: true, fixtureName: 'video_short.mp4' })
        await servers[0].live.waitUntilPublished({ videoId: liveId })

        const json = await servers[0].feed.getJSON({ feed: 'videos', ignoreCache: true })

        const jsonObj = JSON.parse(json)
        expect(jsonObj.items.length).to.be.equal(3)
        expect(jsonObj.items[0].title).to.equal('live')
        expect(jsonObj.items[1].title).to.equal('my super name for server 1')
        expect(jsonObj.items[2].title).to.equal('user video')

        await stopFfmpeg(ffmpeg)
      })

      it('Should have the channel avatar as feed icon', async function () {
        const json = await servers[0].feed.getJSON({ feed: 'videos', query: { videoChannelId: rootChannelIdServer1 }, ignoreCache: true })

        const jsonObj = JSON.parse(json)
        const imageUrl = jsonObj.icon
        expect(imageUrl).to.include('/lazy-static/avatars/')
        await makeRawRequest({ url: imageUrl, expectedStatus: HttpStatusCode.OK_200 })
      })
    })

    describe('XML feed', function () {
      it('Should correctly have video mime types feed with HLS only', async function () {
        this.timeout(120000)

        const rss = await serverHLSOnly.feed.getXML({ feed: 'videos', ignoreCache: true })
        const parser = new XMLParser({ parseAttributeValue: true, ignoreAttributes: false })
        const xmlDoc = parser.parse(rss)

        for (const media of xmlDoc.rss.channel.item['media:group']['media:content']) {
          if (media['@_height'] === 0) {
            expect(media['@_type']).to.equal('audio/mp4')
          } else {
            expect(media['@_type']).to.equal('video/mp4')
          }
        }
      })
    })
  })

  describe('Video comments feed', function () {
    it('Should contain valid comments (covers JSON feed 1.0 endpoint) and not from unlisted/password protected videos', async function () {
      for (const server of servers) {
        const json = await server.feed.getJSON({ feed: 'video-comments', ignoreCache: true })

        const jsonObj = JSON.parse(json)
        expect(jsonObj.items.length).to.be.equal(2)
        expect(jsonObj.items[0].content_html).to.contain('<p>super comment 2</p>')
        expect(jsonObj.items[1].content_html).to.contain('<p>super comment 1</p>')
      }
    })

    it('Should filter by videoId', async function () {
      {
        const json = await servers[0].feed.getJSON({ feed: 'video-comments', query: { videoId: videoIdWithComments }, ignoreCache: true })
        expect(JSON.parse(json).items.length).to.be.equal(2)
      }

      {
        const json = await servers[0].feed.getJSON({
          feed: 'video-comments',
          query: { videoId: videoIdWithoutComments },
          ignoreCache: true
        })
        expect(JSON.parse(json).items.length).to.be.equal(0)
      }
    })

    it('Should filter by videoChannelId/videoChannelName', async function () {
      {
        const json = await servers[0].feed.getJSON({
          feed: 'video-comments',
          query: { videoChannelId: rootChannelIdServer1 },
          ignoreCache: true
        })
        expect(JSON.parse(json).items.length).to.be.equal(2)
      }

      {
        const json = await servers[0].feed.getJSON({
          feed: 'video-comments',
          query: { videoChannelName: 'root_channel' },
          ignoreCache: true
        })
        expect(JSON.parse(json).items.length).to.be.equal(2)
      }

      {
        const json = await servers[0].feed.getJSON({ feed: 'video-comments', query: { videoChannelId: userChannelId }, ignoreCache: true })
        expect(JSON.parse(json).items.length).to.be.equal(0)
      }

      {
        const json = await servers[0].feed.getJSON({
          feed: 'video-comments',
          query: { videoChannelName: 'john_channel' },
          ignoreCache: true
        })
        expect(JSON.parse(json).items.length).to.be.equal(0)
      }
    })

    it('Should filter by accountId/accountName', async function () {
      {
        const json = await servers[0].feed.getJSON({ feed: 'video-comments', query: { accountId: rootAccountId }, ignoreCache: true })
        expect(JSON.parse(json).items.length).to.be.equal(2)
      }

      {
        const json = await servers[0].feed.getJSON({ feed: 'video-comments', query: { accountName: 'root' }, ignoreCache: true })
        expect(JSON.parse(json).items.length).to.be.equal(2)
      }

      {
        const json = await servers[0].feed.getJSON({ feed: 'video-comments', query: { accountId: userAccountId }, ignoreCache: true })
        expect(JSON.parse(json).items.length).to.be.equal(0)
      }

      {
        const json = await servers[0].feed.getJSON({ feed: 'video-comments', query: { accountName: 'john' }, ignoreCache: true })
        expect(JSON.parse(json).items.length).to.be.equal(0)
      }
    })

    it('Should not list non approved comments', async function () {
      await servers[0].videos.update({ id: videoIdWithComments, attributes: { commentsPolicy: VideoCommentPolicy.REQUIRES_APPROVAL } })
      await servers[0].comments.createThread({ videoId: videoIdWithComments, text: 'approval comment', token: userAccessToken })

      await waitJobs(servers)

      for (const server of servers) {
        const json = await server.feed.getJSON({ feed: 'video-comments', ignoreCache: true })

        const jsonObj = JSON.parse(json)
        expect(jsonObj.items.length).to.be.equal(2)
        expect(jsonObj.items.some(i => i.content_html.includes('approval'))).to.be.false
      }
    })

    it('Should not list comments from muted accounts or instances', async function () {
      this.timeout(30000)

      const remoteHandle = 'root@' + servers[0].host

      await servers[1].blocklist.addToServerBlocklist({ account: remoteHandle })

      {
        const json = await servers[1].feed.getJSON({ feed: 'video-comments', ignoreCache: true })
        const jsonObj = JSON.parse(json)
        expect(jsonObj.items.length).to.be.equal(0)
      }

      await servers[1].blocklist.removeFromServerBlocklist({ account: remoteHandle })

      {
        const videoUUID = (await servers[1].videos.quickUpload({ name: 'server 2' })).uuid
        await waitJobs(servers)
        await servers[0].comments.createThread({ videoId: videoUUID, text: 'super comment' })
        await waitJobs(servers)

        const json = await servers[1].feed.getJSON({ feed: 'video-comments', ignoreCache: true })
        const jsonObj = JSON.parse(json)
        expect(jsonObj.items.length).to.be.equal(3)
      }

      await servers[1].blocklist.addToMyBlocklist({ account: remoteHandle })

      {
        const json = await servers[1].feed.getJSON({ feed: 'video-comments', ignoreCache: true })
        const jsonObj = JSON.parse(json)
        expect(jsonObj.items.length).to.be.equal(2)
      }
    })

    it('Should not list comments of videos of muted accounts', async function () {
      const server = servers[0]

      // The comment author is not muted
      const { uuid } = await server.videos.quickUpload({ name: 'video of john', token: userAccessToken })
      await server.comments.createThread({ videoId: uuid, text: 'comment of root on john video' })

      const getContents = async (query: { videoId?: string } = {}) => {
        const json = await server.feed.getJSON({ feed: 'video-comments', query, ignoreCache: true })

        return JSON.parse(json).items.map(i => i.content_html as string)
      }
      const isListed = (contents: string[]) => contents.some(c => c.includes('comment of root on john video'))

      expect(isListed(await getContents())).to.be.true

      await server.blocklist.addToServerBlocklist({ account: 'john' })
      expect(isListed(await getContents())).to.be.false
      expect(isListed(await getContents({ videoId: uuid }))).to.be.true

      await server.blocklist.removeFromServerBlocklist({ account: 'john' })
      expect(isListed(await getContents())).to.be.true

      await server.videos.remove({ id: uuid })
      await waitJobs(servers)
    })

    it('Should not list comments of blocked videos', async function () {
      const getTotal = async (query: { accountId?: number } = {}) => {
        const json = await servers[0].feed.getJSON({ feed: 'video-comments', query, ignoreCache: true })

        return JSON.parse(json).items.length
      }

      const total = await getTotal()
      expect(await getTotal({ accountId: rootAccountId })).to.equal(2)

      await servers[0].blacklist.add({ videoId: videoIdWithComments, unfederate: false })
      expect(await getTotal()).to.equal(total - 2)
      expect(await getTotal({ accountId: rootAccountId })).to.equal(0)

      await servers[0].blacklist.remove({ videoId: videoIdWithComments })
      expect(await getTotal()).to.equal(total)
    })

    it('Should filter by isLocal/onLocalVideo', async function () {
      await servers[1].blocklist.removeFromMyBlocklist({ account: 'root@' + servers[0].host })

      const getContents = async (server: PeerTubeServer, query: { isLocal?: boolean, onLocalVideo?: boolean } = {}) => {
        const json = await server.feed.getJSON({ feed: 'video-comments', query, ignoreCache: true })

        return JSON.parse(json).items.map(i => i.content_html as string)
      }

      {
        expect(await getContents(servers[1])).to.have.lengthOf(3)

        const local = await getContents(servers[1], { onLocalVideo: true })
        expect(local).to.have.lengthOf(1)
        expect(local[0]).to.contain('<p>super comment</p>')

        const remote = await getContents(servers[1], { onLocalVideo: false })
        expect(remote).to.have.lengthOf(2)
        expect(remote.some(c => c.includes('<p>super comment</p>'))).to.be.false
      }

      {
        const local = await getContents(servers[0], { onLocalVideo: true })
        expect(local).to.have.lengthOf(2)
        expect(local.some(c => c.includes('<p>super comment</p>'))).to.be.false

        const remote = await getContents(servers[0], { onLocalVideo: false })
        expect(remote).to.have.lengthOf(1)
        expect(remote[0]).to.contain('<p>super comment</p>')
      }

      {
        expect(await getContents(servers[0], { isLocal: true })).to.have.lengthOf(3)
        expect(await getContents(servers[0], { isLocal: false })).to.have.lengthOf(0)

        expect(await getContents(servers[1], { isLocal: true })).to.have.lengthOf(0)
        expect(await getContents(servers[1], { isLocal: false })).to.have.lengthOf(3)
      }

      {
        const local = await getContents(servers[1], { isLocal: false, onLocalVideo: true })
        expect(local).to.have.lengthOf(1)
        expect(local[0]).to.contain('<p>super comment</p>')
      }
    })
  })

  describe('Video feed from my subscriptions', function () {
    let feedUserAccountId: number
    let feedUserFeedToken: string

    it('Should list no videos for a user with no videos and no subscriptions', async function () {
      const attr = { username: 'feeduser', password: 'password' }
      await servers[0].users.create({ username: attr.username, password: attr.password })
      const feedUserAccessToken = await servers[0].login.getAccessToken(attr)

      {
        const user = await servers[0].users.getMyInfo({ token: feedUserAccessToken })
        feedUserAccountId = user.account.id
      }

      {
        const token = await servers[0].users.getMyScopedTokens({ token: feedUserAccessToken })
        feedUserFeedToken = token.feedToken
      }

      {
        const body = await servers[0].videos.listMySubscriptionVideos({ token: feedUserAccessToken })
        expect(body.total).to.equal(0)

        const query = { accountId: feedUserAccountId, token: feedUserFeedToken }
        const json = await servers[0].feed.getJSON({ feed: 'subscriptions', query, ignoreCache: true })
        const jsonObj = JSON.parse(json)
        expect(jsonObj.items.length).to.be.equal(0) // no subscription, it should not list the instance's videos but list 0 videos
      }
    })

    it('Should fail with an invalid token', async function () {
      const query = { accountId: feedUserAccountId, token: 'toto' }
      await servers[0].feed.getJSON({ feed: 'subscriptions', query, expectedStatus: HttpStatusCode.FORBIDDEN_403, ignoreCache: true })
    })

    it('Should fail with a token of another user', async function () {
      const query = { accountId: feedUserAccountId, token: userFeedToken }
      await servers[0].feed.getJSON({ feed: 'subscriptions', query, expectedStatus: HttpStatusCode.FORBIDDEN_403, ignoreCache: true })
    })

    it('Should fail with the account of the platform, that has no user', async function () {
      const { id: accountId } = await servers[0].accounts.get({ accountName: 'peertube' })
      const query = { accountId, token: 'not a token' }

      await servers[0].feed.getJSON({ feed: 'subscriptions', query, expectedStatus: HttpStatusCode.FORBIDDEN_403, ignoreCache: true })
    })

    it('Should list no videos for a user with videos but no subscriptions', async function () {
      const body = await servers[0].videos.listMySubscriptionVideos({ token: userAccessToken })
      expect(body.total).to.equal(0)

      const query = { accountId: userAccountId, token: userFeedToken }
      const json = await servers[0].feed.getJSON({ feed: 'subscriptions', query, ignoreCache: true })
      const jsonObj = JSON.parse(json)
      expect(jsonObj.items.length).to.be.equal(0) // no subscription, it should not list the instance's videos but list 0 videos
    })

    it('Should list self videos for a user with a subscription to themselves', async function () {
      this.timeout(30000)

      await servers[0].subscriptions.add({ token: userAccessToken, targetUri: 'john_channel@' + servers[0].host })
      await waitJobs(servers)

      {
        const body = await servers[0].videos.listMySubscriptionVideos({ token: userAccessToken })
        expect(body.total).to.equal(1)
        expect(body.data[0].name).to.equal('user video')

        const query = { accountId: userAccountId, token: userFeedToken }
        const json = await servers[0].feed.getJSON({ feed: 'subscriptions', query, ignoreCache: true })
        const jsonObj = JSON.parse(json)
        expect(jsonObj.items.length).to.be.equal(1) // subscribed to self, it should not list the instance's videos but list john's
      }
    })

    it('Should list videos of a user\'s subscription', async function () {
      this.timeout(30000)

      await servers[0].subscriptions.add({ token: userAccessToken, targetUri: 'root_channel@' + servers[0].host })
      await waitJobs(servers)

      {
        const body = await servers[0].videos.listMySubscriptionVideos({ token: userAccessToken })
        expect(body.total).to.equal(2, 'there should be 2 videos part of the subscription')

        const query = { accountId: userAccountId, token: userFeedToken }
        const json = await servers[0].feed.getJSON({ feed: 'subscriptions', query, ignoreCache: true })
        const jsonObj = JSON.parse(json)
        expect(jsonObj.items.length).to.be.equal(2) // subscribed to root, it should not list the instance's videos but list root/john's
      }
    })

    it('Should renew the token, and so have an invalid old token', async function () {
      await servers[0].users.renewMyScopedTokens({ token: userAccessToken })

      const query = { accountId: userAccountId, token: userFeedToken }
      await servers[0].feed.getJSON({ feed: 'subscriptions', query, expectedStatus: HttpStatusCode.FORBIDDEN_403, ignoreCache: true })
    })

    it('Should succeed with the new token', async function () {
      const token = await servers[0].users.getMyScopedTokens({ token: userAccessToken })
      userFeedToken = token.feedToken

      const query = { accountId: userAccountId, token: userFeedToken }
      await servers[0].feed.getJSON({ feed: 'subscriptions', query, ignoreCache: true })
    })
  })

  describe('Cache', function () {
    const uuids: string[] = []

    function doPodcastRequest () {
      return makeGetRequest({
        url: servers[0].url,
        path: '/feeds/podcast/videos.xml',
        query: { videoChannelId: servers[0].store.channel.id },
        accept: 'application/xml',
        expectedStatus: HttpStatusCode.OK_200
      })
    }

    // The cache is filled and cleared in the background
    function waitUntilPodcastCache (options: { cached: boolean }) {
      return waitUntilAssertionsPass(async () => {
        const res = await doPodcastRequest()

        if (options.cached) expect(res.headers['x-api-cache-cached']).to.exist
        else expect(res.headers['x-api-cache-cached']).to.not.exist
      })
    }

    function doVideosRequest (query: { [id: string]: string } = {}) {
      return makeGetRequest({
        url: servers[0].url,
        path: '/feeds/videos.xml',
        query,
        accept: 'application/xml',
        expectedStatus: HttpStatusCode.OK_200
      })
    }

    before(async function () {
      {
        const { uuid } = await servers[0].videos.quickUpload({ name: 'cache 1' })
        uuids.push(uuid)
      }

      {
        const { uuid } = await servers[0].videos.quickUpload({ name: 'cache 2' })
        uuids.push(uuid)
      }
    })

    it('Should serve the videos endpoint as a cached request', async function () {
      await doVideosRequest()

      const res = await doVideosRequest()

      expect(res.headers['x-api-cache-cached']).to.equal('true')
    })

    it('Should not serve the videos endpoint as a cached request', async function () {
      const res = await doVideosRequest({ v: '186' })

      expect(res.headers['x-api-cache-cached']).to.not.exist
    })

    it('Should invalidate the podcast feed cache after video deletion', async function () {
      await waitUntilPodcastCache({ cached: true })

      await servers[0].videos.remove({ id: uuids[0] })

      await waitUntilPodcastCache({ cached: false })
    })

    it('Should invalidate the podcast feed cache after video deletion, even after server restart', async function () {
      this.timeout(120000)

      await waitUntilPodcastCache({ cached: true })

      await servers[0].kill()
      await servers[0].run()

      await servers[0].videos.remove({ id: uuids[1] })

      await waitUntilPodcastCache({ cached: false })
    })
  })

  after(async function () {
    await servers[0].plugins.uninstall({ npmName: 'peertube-plugin-test-podcast-custom-tags' })

    await cleanupTests([ ...servers, serverHLSOnly ])
  })
})
