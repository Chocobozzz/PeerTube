import { LoginPage } from '../po/login.po'
import { PlayerPage } from '../po/player.po'
import { VideoPublishPage } from '../po/video-publish.po'
import { VideoUpdatePage } from '../po/video-update.po'
import { VideoWatchPage } from '../po/video-watch.po'
import { go, isSafari, prepareWebBrowser, waitServerUp } from '../utils'

describe('Audio tracks', () => {
  let videoPublishPage: VideoPublishPage
  let videoUpdatePage: VideoUpdatePage
  let loginPage: LoginPage
  let videoWatchPage: VideoWatchPage
  let playerPage: PlayerPage

  let watchUrl: string
  let manageUrl: string

  async function goOnWatchPage () {
    await go(watchUrl)
    await videoWatchPage.waitWatchVideoName('video')
    await playerPage.waitUntilPlayerWrapper()
  }

  before(async function () {
    this.timeout(120000)

    await waitServerUp()

    loginPage = new LoginPage()
    videoPublishPage = new VideoPublishPage()
    videoUpdatePage = new VideoUpdatePage()
    videoWatchPage = new VideoWatchPage(isSafari())
    playerPage = new PlayerPage()

    await prepareWebBrowser()

    await loginPage.loginAsRootUser()

    await videoPublishPage.navigateTo()
    await videoPublishPage.uploadVideo('video.mp4')
    await videoPublishPage.validSecondStep('video')

    await videoPublishPage.refresh('video')
    manageUrl = await browser.getUrl()

    await videoUpdatePage.waitUntilAudioTracksPageIsAvailable()

    await videoUpdatePage.clickOnWatch()
    await videoWatchPage.waitWatchVideoName('video')
    watchUrl = await browser.getUrl()
  })

  it('Should not have an audio track menu if there is only the original audio', async function () {
    await goOnWatchPage()
    await playerPage.playAndPauseVideo(false, 2)

    expect(await playerPage.hasAudioTrackMenu()).toBeFalsy()
  })

  it('Should add an audio track', async function () {
    this.timeout(90000)

    await go(manageUrl)
    await videoUpdatePage.addAudioTrack({ language: 'French', fixtureName: 'video2.mp4' })
    await videoUpdatePage.clickOnSave()

    await videoUpdatePage.waitUntilAudioTrackIsPublished('fr')
  })

  it('Should switch the audio track without loading the video again', async function () {
    await goOnWatchPage()
    await playerPage.playAndPauseVideo(false, 3)

    expect(await playerPage.getSelectedAudioTrack()).toContain('Original')

    const time = await playerPage.getWatchVideoPlayerCurrentTime()
    const mediaSourceUrl = await playerPage.getMediaSourceUrl()

    await playerPage.selectAudioTrack('French')

    expect(await playerPage.getSelectedAudioTrack()).toEqual('French')
    expect(await playerPage.getWatchVideoPlayerCurrentTime()).toEqual(time)
    expect(await playerPage.getMediaSourceUrl()).toEqual(mediaSourceUrl)
  })

  it('Should remember the audio track in the embed', async function () {
    await videoWatchPage.goOnAssociatedEmbed()
    await playerPage.playVideo()
    await playerPage.waitUntilPlaying()

    expect(await playerPage.getSelectedAudioTrack()).toEqual('French')

    await playerPage.selectAudioTrack('Original')
    expect(await playerPage.getSelectedAudioTrack()).toContain('Original')
  })

  it('Should keep the position when switching the audio track in audio only mode', async function () {
    await goOnWatchPage()
    await playerPage.playAndPauseVideo(false, 3)
    const videoTime = await playerPage.getWatchVideoPlayerCurrentTime()

    await playerPage.selectAudioOnlyAndAudioTrack('French')
    await playerPage.waitUntilQualityIsUpdated()

    const frenchTime = await playerPage.getWatchVideoPlayerCurrentTime()
    expect(frenchTime).toBeGreaterThanOrEqual(videoTime)
    expect(await playerPage.getSelectedAudioTrack()).toEqual('French')

    await playerPage.selectAudioTrack('Original')
    await playerPage.waitUntilQualityIsUpdated()

    expect(await playerPage.getWatchVideoPlayerCurrentTime()).toBeGreaterThanOrEqual(frenchTime)
    expect(await playerPage.getSelectedAudioTrack()).toContain('Original')

    await playerPage.selectQuality('Auto')
  })

  it('Should replace an audio track and keep its label', async function () {
    this.timeout(180000)

    await go(manageUrl)
    await videoUpdatePage.addAudioTrack({ language: 'German', fixtureName: 'video2.mp4', label: 'Narration' })
    await videoUpdatePage.clickOnSave()
    await videoUpdatePage.waitUntilAudioTrackIsPublished('de')

    await videoUpdatePage.replaceAudioTrack('de', 'video3.mp4')
    await browser.waitUntil(async () => {
      return (await videoUpdatePage.getAudioTrack('de').getText()).includes('Will be replaced on update')
    })

    await videoUpdatePage.clickOnSave()
    await videoUpdatePage.waitUntilAudioTrackIsPublished('de')

    expect(await videoUpdatePage.getAudioTrack('de').getText()).toContain('Narration')
  })

  it('Should delete the audio tracks', async function () {
    await go(manageUrl)
    await videoUpdatePage.deleteAudioTrack('fr')
    await videoUpdatePage.deleteAudioTrack('de')
    await videoUpdatePage.clickOnSave()

    await goOnWatchPage()
    await playerPage.playAndPauseVideo(false, 2)

    expect(await playerPage.hasAudioTrackMenu()).toBeFalsy()
  })
})
