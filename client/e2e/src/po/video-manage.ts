import { join } from 'node:path'
import { clickOnRadio, getCheckbox, go, isRadioSelected, selectCustomSelect, setCheckboxEnabled } from '../utils'

export abstract class VideoManage {
  async clickOnSave () {
    const button = this.getSaveButton()
    await button.waitForClickable()
    await button.click()

    await this.waitForSaved()
  }

  async clickOnWatch () {
    // Simulate the click, because the button opens a new tab
    const button = $('.watch-save > my-button[icon=external-link] a')
    await button.waitForClickable()

    await go(await button.getAttribute('href'))
  }

  // ---------------------------------------------------------------------------

  async setAsNSFW (options: {
    violent?: boolean
    summary?: string
  } = {}) {
    await this.goOnPage('Moderation')

    const checkbox = await getCheckbox('nsfw')
    await checkbox.waitForClickable()

    await checkbox.click()

    if (options.violent) {
      await setCheckboxEnabled('nsfwFlagViolent', true)
    }

    if (options.summary) {
      await $('#nsfwSummary').setValue(options.summary)
    }
  }

  // ---------------------------------------------------------------------------

  async setAsPublic () {
    await this.goOnPage('Main information')

    return selectCustomSelect('privacy', 'Public')
  }

  async setAsPrivate () {
    await this.goOnPage('Main information')

    return selectCustomSelect('privacy', 'Private')
  }

  async setAsPasswordProtected (videoPassword: string) {
    await this.goOnPage('Main information')

    selectCustomSelect('privacy', 'Password protected')

    const videoPasswordInput = $('input#videoPassword')
    await videoPasswordInput.waitForClickable()
    await videoPasswordInput.clearValue()

    return videoPasswordInput.setValue(videoPassword)
  }

  // ---------------------------------------------------------------------------

  async scheduleUpload () {
    await this.goOnPage('Main information')

    selectCustomSelect('privacy', 'Scheduled')

    const input = this.getScheduleInput()
    await input.waitForClickable()
    await input.click()

    const nextMonth = $('.p-datepicker-next-button')
    await nextMonth.click()

    await $('.p-datepicker-calendar td[aria-label="1"] > span').click()
    await $('.p-datepicker-calendar').waitForDisplayed({ reverse: true, timeout: 15000 }) // Can be slow
  }

  getScheduleInput () {
    return $('#schedulePublicationAt input')
  }

  // ---------------------------------------------------------------------------

  async setNormalLive () {
    await this.goOnPage('Live settings')

    await clickOnRadio('permanentLiveFalse')
  }

  async setPermanentLive () {
    await this.goOnPage('Live settings')

    await clickOnRadio('permanentLiveTrue')
  }

  async getLiveState () {
    await this.goOnPage('Live settings')

    if (await isRadioSelected('permanentLiveTrue')) return 'permanent'

    return 'normal'
  }

  // ---------------------------------------------------------------------------

  // The page is not available until the video is transcoded
  waitUntilAudioTracksPageIsAvailable () {
    return browser.waitUntil(async () => {
      await browser.refresh()
      await $('my-video-manage-container .menu').waitForDisplayed()

      return $('my-video-manage-container .menu a[href*="/audio-tracks"]').isExisting()
    }, { timeout: 60000, interval: 2000 })
  }

  async addAudioTrack (options: {
    language: string
    fixtureName: 'video.mp4' | 'video2.mp4' | 'video3.mp4'
    label?: string
  }) {
    await this.goOnPage('Audio tracks')

    const addButton = $('my-video-audio-tracks .peertube-create-button')
    await addButton.waitForClickable()
    await addButton.click()

    await $('.modal-content input#audiofile').waitForExist()

    await selectCustomSelect('language', options.language, { filter: true })
    if (options.label) await $('#audioTrackLabel').setValue(options.label)

    await this.submitAudioTrackFile(options.fixtureName)
  }

  async replaceAudioTrack (languageId: string, fixtureName: 'video.mp4' | 'video2.mp4' | 'video3.mp4') {
    await this.goOnPage('Audio tracks')

    const replaceButton = this.getAudioTrack(languageId).$('.audio-track-replace button')
    await replaceButton.waitForClickable()
    await replaceButton.click()

    await $('.modal-content input#audiofile').waitForExist()
    await this.submitAudioTrackFile(fixtureName)
  }

  private async submitAudioTrackFile (fixtureName: string) {
    await $('.modal-content input#audiofile').chooseFile(join(__dirname, '../../fixtures/' + fixtureName))

    const submit = $('.modal-content .modal-footer button[type=submit]')
    await submit.waitForClickable()
    await submit.click()
    await submit.waitForExist({ reverse: true })
  }

  async deleteAudioTrack (languageId: string) {
    await this.goOnPage('Audio tracks')

    const deleteButton = this.getAudioTrack(languageId).$('my-delete-button button')
    await deleteButton.waitForClickable()
    await deleteButton.click()
  }

  getAudioTrack (languageId: string) {
    return $(`.audio-track-entry[data-language="${languageId}"]`)
  }

  waitUntilAudioTrackIsPublished (languageId: string) {
    return browser.waitUntil(async () => {
      await browser.refresh()
      await this.getAudioTrack(languageId).waitForDisplayed()

      return (await this.getAudioTrack(languageId).getText()).includes('Uploaded on')
    }, { timeout: 60000, interval: 2000 })
  }

  // ---------------------------------------------------------------------------

  async getSupportValue () {
    const supportInput = $('#support')
    await supportInput.waitForDisplayed()

    return supportInput.getValue()
  }

  // ---------------------------------------------------------------------------

  async refresh (videoName: string) {
    await browser.refresh()
    await browser.waitUntil(async () => {
      const url = await browser.getUrl()

      return url.includes('/videos/manage')
    })

    await browser.waitUntil(async () => {
      return await $('#name').getValue() === videoName
    })
  }

  // ---------------------------------------------------------------------------

  protected getSaveButton () {
    return $('.save-button > button:not([disabled])')
  }

  protected waitForSaved () {
    return $('.save-button > button[disabled], my-manage-errors').waitForDisplayed()
  }

  protected async goOnPage (page: 'Main information' | 'Moderation' | 'Audio tracks' | 'Live settings') {
    const urls = {
      'Main information': '',
      'Moderation': 'moderation',
      'Audio tracks': 'audio-tracks',
      'Live settings': 'live'
    }

    const el = $(`my-video-manage-container .menu a[href*="/${urls[page]}"]`)
    await el.waitForClickable()
    await el.click()
  }
}
