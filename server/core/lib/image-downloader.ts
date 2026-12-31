import { remove } from 'fs-extra/esm'
import { join } from 'path'
import { processImage } from '@server/helpers/image-utils.js'
import { doRequestAndSaveToFile } from '@server/helpers/requests.js'
import { CONFIG } from '@server/initializers/config.js'

async function downloadImage (options: {
  url: string
  destDir: string
  destName: string
  size?: { width: number, height: number }
  avoidCrop?: boolean // default false
}) {
  const { url, destDir, destName, size, avoidCrop = false } = options

  const tmpPath = join(CONFIG.STORAGE.TMP_DIR, 'pending-' + destName)
  await doRequestAndSaveToFile(url, tmpPath)

  const destPath = join(destDir, destName)

  try {
    await processImage({ path: tmpPath, destination: destPath, newSize: size, avoidCrop })
  } catch (err) {
    await remove(tmpPath)

    throw err
  }

  return destPath
}

export default downloadImage
