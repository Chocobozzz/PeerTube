import { AdminUserPage } from '../po/admin-user.po'
import { LoginPage } from '../po/login.po'
import { VideoPublishPage } from '../po/video-publish.po'
import { VideoWatchPage } from '../po/video-watch.po'
import { go, isSafari, prepareWebBrowser, waitServerUp } from '../utils'

describe('Comment moderation', () => {
  const rows = 'my-video-comment-list-admin-owner tbody tr'
  const badges = rows + ' my-account-block-badges'

  async function expectBothBadges (text: string) {
    await expect($$(badges)).toBeElementsArrayOfSize(2)
    await expect($$(badges)).toHaveText([ text, text ])
  }

  async function selectAction (row: number, action: 'Mute account' | 'Unmute account') {
    await $$(rows)[row].$('my-action-dropdown .dropdown-toggle').click()
    await $('.dropdown-menu.show').$('.dropdown-item=' + action).click()
  }

  before(async () => {
    await waitServerUp()
    await prepareWebBrowser()

    const loginPage = new LoginPage()
    const videoPublishPage = new VideoPublishPage()
    const videoWatchPage = new VideoWatchPage(isSafari())
    const author = { username: 'commenter', password: 'user password' }

    await loginPage.loginAsRootUser()
    await new AdminUserPage().createUser(author)
    await loginPage.logout()

    await loginPage.login(author)
    await videoPublishPage.navigateTo()
    await videoPublishPage.uploadVideo('video.mp4')
    await videoPublishPage.validSecondStep('Comment moderation')
    await videoPublishPage.clickOnWatch()
    await videoWatchPage.createThread('First comment')
    await videoWatchPage.createReply('Second comment')
    await loginPage.logout()

    await loginPage.loginAsRootUser()
    await go('/admin/overview/comments/list')
    await expectBothBadges('')
  })

  it('Should update both comments when muting and unmuting their author', async () => {
    await selectAction(0, 'Mute account')
    await expectBothBadges('Muted')

    await selectAction(1, 'Unmute account')
    await expectBothBadges('')
  })

  it('Should show a mute badge on both comments after reloading the list', async () => {
    await selectAction(0, 'Mute account')
    await expect($(badges)).toHaveText('Muted')

    await browser.refresh()
    await expectBothBadges('Muted')
  })
})
