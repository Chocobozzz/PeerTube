/* oxlint-disable @typescript-eslint/no-unused-expressions */

import { VideoRedundancyStrategy, VideoRedundancyStrategyWithManual } from '@peertube/peertube-models'
import { createMultipleServers, doubleFollow, PeerTubeServer, setAccessTokensToServers, waitJobs } from '@peertube/peertube-server-commands'
import { expect } from 'chai'
import { readdir } from 'fs/promises'
import { basename, join } from 'path'
import { checkSegmentHash } from './streaming-playlists.js'

export function createRedundancyServers (
  strategy: VideoRedundancyStrategy | null,
  additionalParams: any = {},
  options: {
    withWebVideo?: boolean // default true
    splitAudioAndVideo?: boolean // default false
  } = {}
) {
  const { withWebVideo = true, splitAudioAndVideo = false } = options

  const strategies: any[] = []

  if (strategy !== null) {
    strategies.push(
      {
        min_lifetime: '1 hour',
        strategy,
        size: '200KB',

        ...additionalParams
      }
    )
  }

  const config = {
    transcoding: {
      web_videos: {
        enabled: withWebVideo
      },
      hls: {
        enabled: true,
        split_audio_and_video: splitAudioAndVideo
      }
    },
    redundancy: {
      videos: {
        check_interval: '5 seconds',
        strategies
      }
    }
  }

  return createMultipleServers(3, config)
}

// Upload a video on server 2 and make the 3 servers follow each other
export async function prepareRedundancyServers (servers: PeerTubeServer[]) {
  // Get the access tokens
  await setAccessTokensToServers(servers)

  const { id } = await servers[1].videos.upload({ attributes: { name: 'video 1 server 2' } })
  const video = await servers[1].videos.get({ id })

  await servers[1].views.simulateView({ id: video.uuid })

  await waitJobs(servers)

  // Server 1 and server 2 follow each other
  await doubleFollow(servers[0], servers[1])
  // Server 1 and server 3 follow each other
  await doubleFollow(servers[0], servers[2])
  // Server 2 and server 3 follow each other
  await doubleFollow(servers[1], servers[2])

  await waitJobs(servers)

  return video
}

async function ensureSameFilenames (servers: PeerTubeServer[], videoUUID: string) {
  let hlsFilenames: string[]

  for (const server of servers) {
    const video = await server.videos.getWithToken({ id: videoUUID })

    // Ensure we use the same filenames as the origin
    const localHLSFilenames = video.streamingPlaylists[0].files.map(f => basename(f.fileUrl)).sort()

    if (hlsFilenames) expect(hlsFilenames).to.deep.equal(localHLSFilenames)
    else hlsFilenames = localHLSFilenames
  }

  return { hlsFilenames }
}

export async function check0PlaylistRedundancies (servers: PeerTubeServer[], videoUUID: string) {
  for (const server of servers) {
    // With token to avoid issues with video follow constraints
    const video = await server.videos.getWithToken({ id: videoUUID })

    expect(video.streamingPlaylists).to.be.an('array')
    expect(video.streamingPlaylists).to.have.lengthOf(1)
    expect(video.streamingPlaylists[0].redundancies).to.have.lengthOf(0)
  }

  await ensureSameFilenames(servers, videoUUID)
}

export async function check1PlaylistRedundancies (servers: PeerTubeServer[], videoUUID: string) {
  for (const server of servers) {
    const video = await server.videos.get({ id: videoUUID })

    expect(video.streamingPlaylists).to.have.lengthOf(1)
    expect(video.streamingPlaylists[0].redundancies).to.have.lengthOf(1)

    const redundancy = video.streamingPlaylists[0].redundancies[0]

    expect(redundancy.baseUrl).to.equal(servers[0].url + '/static/redundancy/hls/' + videoUUID)
  }

  const baseUrlPlaylist = servers[1].url + '/static/streaming-playlists/hls/' + videoUUID
  const baseUrlSegment = servers[0].url + '/static/redundancy/hls/' + videoUUID

  const video = await servers[0].videos.get({ id: videoUUID })
  const hlsPlaylist = video.streamingPlaylists[0]

  for (const resolution of hlsPlaylist.files.map(f => f.resolution.id)) {
    await checkSegmentHash({ server: servers[1], baseUrlPlaylist, baseUrlSegment, resolution, hlsPlaylist })
  }

  const { hlsFilenames } = await ensureSameFilenames(servers, videoUUID)

  const directories = [
    servers[0].getDirectoryPath('redundancy/hls'),
    servers[1].getDirectoryPath('streaming-playlists/hls')
  ]

  for (const directory of directories) {
    const files = await readdir(join(directory, videoUUID))
    expect(files).to.have.length.at.least(4)

    // Ensure all files exist on disk
    for (const hlsFilename of hlsFilenames) {
      expect(files, `${hlsFilename} is missing in ${directory}`).to.include(hlsFilename)
    }
  }
}

async function checkStatsGlobal (server: PeerTubeServer, strategy: VideoRedundancyStrategyWithManual) {
  let totalSize: number = null
  let statsLength = 1

  if (strategy !== 'manual') {
    totalSize = 204800
    statsLength = 2
  }

  const data = await server.stats.get()
  expect(data.videosRedundancy).to.have.lengthOf(statsLength)

  const stat = data.videosRedundancy[0]
  expect(stat.strategy).to.equal(strategy)
  expect(stat.totalSize).to.equal(totalSize)

  return stat
}

export async function checkStatsWith1Redundancy (
  server: PeerTubeServer,
  strategy: VideoRedundancyStrategyWithManual,
  totalVideoFiles = 4
) {
  const stat = await checkStatsGlobal(server, strategy)

  expect(stat.totalUsed).to.be.at.least(1).and.below(204801)
  expect(stat.totalVideoFiles).to.equal(totalVideoFiles)
  expect(stat.totalVideos).to.equal(1)
}

export async function checkStatsWithoutRedundancy (server: PeerTubeServer, strategy: VideoRedundancyStrategyWithManual) {
  const stat = await checkStatsGlobal(server, strategy)

  expect(stat.totalUsed).to.equal(0)
  expect(stat.totalVideoFiles).to.equal(0)
  expect(stat.totalVideos).to.equal(0)
}

async function findServerFollows (servers: PeerTubeServer[]) {
  const body = await servers[0].follows.getFollowings({ start: 0, count: 5, sort: '-createdAt' })
  const follows = body.data
  const server2 = follows.find(f => f.following.host === `${servers[1].host}`)
  const server3 = follows.find(f => f.following.host === `${servers[2].host}`)

  return { server2, server3 }
}

export async function enableRedundancyOnServer1 (servers: PeerTubeServer[]) {
  await servers[0].redundancy.updateRedundancy({ host: servers[1].host, redundancyAllowed: true })

  const { server2, server3 } = await findServerFollows(servers)

  expect(server3).to.not.be.undefined
  expect(server3.following.hostRedundancyAllowed).to.be.false

  expect(server2).to.not.be.undefined
  expect(server2.following.hostRedundancyAllowed).to.be.true
}

export async function disableRedundancyOnServer1 (servers: PeerTubeServer[]) {
  await servers[0].redundancy.updateRedundancy({ host: servers[1].host, redundancyAllowed: false })

  const { server2, server3 } = await findServerFollows(servers)

  expect(server3).to.not.be.undefined
  expect(server3.following.hostRedundancyAllowed).to.be.false

  expect(server2).to.not.be.undefined
  expect(server2.following.hostRedundancyAllowed).to.be.false
}
