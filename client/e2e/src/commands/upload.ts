import JSZip from 'jszip'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'

browser.addCommand('chooseFile', async function (this: WebdriverIO.Element, localFilePath: string) {
  try {
    // Remote browsers (BrowserStack) cannot read local files: send the file to the remote node first
    const remoteFile = await browser.file(await zipFile(localFilePath))

    return this.addValue(remoteFile)
  } catch {
    // The driver of local browsers may not support the file endpoint, but they can read the local file
    if (browser.isBidi) return this.setFiles(localFilePath)

    return this.addValue(localFilePath)
  }
}, { attachToElement: true })

async function zipFile (localFilePath: string) {
  const zip = new JSZip()
  zip.file(basename(localFilePath), await readFile(localFilePath))

  return zip.generateAsync({ type: 'base64' })
}
