import { browserSleep, isIOS, isMobileDevice, isSafari } from '../utils'

export class PlayerPage {
  getWatchVideoPlayerCurrentTime () {
    const elem = $('video')

    const p = isIOS()
      ? elem.getAttribute('currentTime')
      : elem.getProperty('currentTime')

    return p.then(t => parseInt(t + '', 10))
      .then(t => Math.ceil(t))
  }

  waitUntilPlaylistInfo (text: string, maxTime: number) {
    return browser.waitUntil(async () => {
      // The next video may not be autoplayed (on iOS for example)
      // Don't click if the video is playing: it would pause it
      if (await $('.video-js.vjs-paused:not(.vjs-ended)').isExisting()) {
        await $('.video-js').click()
      }

      // Use textContent because the control bar is hidden when the user is inactive
      // Read it using a script: getProperty() is not implemented on iOS
      const playlistInfo = await browser.execute(() => document.querySelector('.video-js .vjs-playlist-info')?.textContent || '')

      return playlistInfo.includes(text)
    }, { timeout: maxTime, interval: 1000 })
  }

  waitUntilPlayerWrapper () {
    return $('#video-wrapper').waitForExist()
  }

  waitUntilPlaying () {
    return $('.video-js.vjs-playing').waitForDisplayed()
  }

  async playAndPauseVideo (isAutoplay: boolean, waitUntilSec: number) {
    // Autoplay is disabled on mobile and Safari
    if (isIOS() || isSafari() || isMobileDevice() || isAutoplay === false) {
      await this.playVideo()
    }

    await $('div.video-js.vjs-has-started').waitForExist()

    await browserSleep(2000)

    await browser.waitUntil(async () => {
      return (await this.getWatchVideoPlayerCurrentTime()) >= waitUntilSec
    }, { timeout: Math.max(waitUntilSec * 2 * 1000, 30000) })

    // Pause video
    await $('div.video-js').click()
  }

  async playVideo () {
    await $('div.video-js.vjs-paused, div.video-js.vjs-playing').waitForExist()

    if (await $('div.video-js.vjs-playing').isExisting()) {
      if (!isIOS()) return

      // On iOS, the web browser may have aborted player autoplay, so check the video is still autoplayed
      await browserSleep(5000)
      if (await $('div.video-js.vjs-playing').isExisting()) return
    }

    // Autoplay is disabled on iOS and Safari
    if (isIOS() || isSafari() || isMobileDevice()) {
      // We can't play the video if it is not muted
      await browser.execute(`document.querySelector('video').muted = true`)
    }

    return this.clickOnPlayButton()
  }

  // ---------------------------------------------------------------------------
  // Audio tracks
  // ---------------------------------------------------------------------------

  async hasAudioTrackMenu () {
    await this.toggleSettingsMenu(true)
    const hasMenu = await this.getAudioTrackMenuEntry().isDisplayed()
    await this.toggleSettingsMenu(false)

    return hasMenu
  }

  async getSelectedAudioTrack () {
    await this.toggleSettingsMenu(true)
    await this.getAudioTrackMenuEntry().waitForDisplayed()
    const label = await this.getAudioTrackMenuEntry().$('.vjs-settings-sub-menu-value').getText()
    await this.toggleSettingsMenu(false)

    return label
  }

  selectAudioTrack (label: string) {
    return this.selectSetting({ entry: this.getAudioTrackMenuEntry(), menuClass: 'vjs-audio-track-button', label })
  }

  async selectQuality (label: string) {
    await this.selectSetting({ entry: this.getSettingsMenuEntry('Quality'), menuClass: 'vjs-resolution-button', label })
    await this.waitUntilQualityIsUpdated()
  }

  // Use a script: WebDriver clicks are too slow to change the audio track before the end of the quality update
  selectAudioOnlyAndAudioTrack (label: string) {
    return browser.execute(audioTrackLabel => {
      const click = (menuClass: string, text: string) => {
        const items = document.querySelectorAll<HTMLElement>(`.vjs-settings-sub-menu.${menuClass} .vjs-menu-item`)
        Array.from(items).find(i => i.textContent.includes(text)).click()
      }

      click('vjs-resolution-button', 'Audio only')
      click('vjs-audio-track-button', audioTrackLabel)
    }, label)
  }

  // The player loads the video again to play the audio only
  waitUntilQualityIsUpdated () {
    return $('.video-js.vjs-updating-resolution').waitForExist({ reverse: true })
  }

  // URL built by hls.js: it changes when the player loads the video again
  getMediaSourceUrl () {
    return browser.execute(() => document.querySelector('video').src)
  }

  private getAudioTrackMenuEntry () {
    return this.getSettingsMenuEntry('Audio Track')
  }

  private getSettingsMenuEntry (title: string) {
    return $(`//*[contains(@class, "vjs-main-menu")]//*[contains(@class, "vjs-menu-item")][.//*[text()="${title}"]]`)
  }

  private async selectSetting (options: {
    entry: ChainablePromiseElement
    menuClass: string
    label: string
  }) {
    const { entry, menuClass, label } = options

    await this.toggleSettingsMenu(true)

    await entry.waitForClickable()
    await entry.click()

    const item = $(`.vjs-settings-sub-menu.${menuClass}`).$(`.vjs-menu-item*=${label}`)
    await item.waitForClickable()
    await item.click()

    await browser.keys('Escape')
    await $('.vjs-settings-dialog').waitForDisplayed({ reverse: true })
  }

  private async toggleSettingsMenu (opened: boolean) {
    const dialog = $('.vjs-settings-dialog')
    if (await dialog.isDisplayed() === opened) return

    // The control bar is hidden when the user is inactive
    await $('.video-js').moveTo()

    const button = $('.vjs-settings')
    await button.waitForClickable()
    await button.click()

    await dialog.waitForDisplayed({ reverse: !opened })
  }

  // ---------------------------------------------------------------------------

  getPlayButton () {
    return $('.vjs-big-play-button')
  }

  getNSFWContentText () {
    return $('.video-js .nsfw-info').getText()
  }

  getNSFWDetailsContent () {
    return $('.video-js .nsfw-details-content')
  }

  getMoreNSFWInfoButton () {
    return $('.video-js .nsfw-info button')
  }

  async hasPoster () {
    const img = $('.video-js .vjs-poster img')

    return await img.isDisplayed() && (await img.getAttribute('src')).startsWith('http')
  }

  private async clickOnPlayButton () {
    await this.getPlayButton().waitForClickable()
    await this.getPlayButton().click()
  }

  async fillEmbedVideoPassword (videoPassword: string) {
    const videoPasswordInput = $('input#video-password-input')
    const confirmButton = $('button#video-password-submit')

    await videoPasswordInput.clearValue()
    await videoPasswordInput.setValue(videoPassword)
    await confirmButton.waitForClickable()

    return confirmButton.click()
  }
}
