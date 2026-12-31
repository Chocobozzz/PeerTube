import { createWriteStream } from 'fs'
import { ensureDir } from 'fs-extra/esm'
import { dirname, isAbsolute, join, relative } from 'path'
import { pipeline, Readable } from 'stream'
import * as yauzl from 'yauzl'
import { createLogger } from './logger.js'

const logger = createLogger('unzip')

export async function unzip (options: {
  source: string
  destination: string
  maxSize: number // in bytes
  maxFiles: number
}) {
  const { source, destination } = options

  await ensureDir(destination)

  logger.info(`Unzip ${source} to ${destination}`)

  return new Promise<void>((res, rej) => {
    yauzl.open(source, { lazyEntries: true }, (err, zipFile) => {
      if (err) return rej(err)

      let decompressedSize = 0
      let entries = 0

      // Settle the promise only once, and only when nothing is written anymore: the caller removes the destination
      let settled = false
      let currentReadStream: Readable
      let pendingError: Error

      const fail = (err: Error) => {
        if (settled) return
        settled = true

        try {
          zipFile.close()
        } catch (closeErr) {
          logger.debug('Cannot close zip file ' + source, { err: closeErr })
        }

        // Reject when the pipeline of the current entry has stopped
        if (currentReadStream) {
          pendingError = err
          currentReadStream.destroy(err)
          return
        }

        rej(err)
      }

      zipFile.on('error', err => fail(err))

      zipFile.readEntry()

      zipFile.on('entry', async entry => {
        if (settled) return

        decompressedSize += entry.uncompressedSize
        entries++

        if (decompressedSize > options.maxSize) {
          return fail(new Error(`Unzipped size exceeds ${options.maxSize} bytes`))
        }

        if (entries > options.maxFiles) {
          return fail(new Error(`Unzipped files count exceeds ${options.maxFiles}`))
        }

        const entryPath = join(destination, entry.fileName)
        const rel = relative(destination, entryPath)
        if (rel.startsWith('..') || isAbsolute(rel)) {
          return fail(new Error('Unsafe zip entry'))
        }

        try {
          if (entry.fileName.endsWith('/')) {
            await ensureDir(entryPath)
            logger.debug(`Creating directory from zip ${entryPath}`)

            if (!settled) zipFile.readEntry()
            return
          }

          await ensureDir(dirname(entryPath))
        } catch (err) {
          return fail(err)
        }

        if (settled) return

        zipFile.openReadStream(entry, (readErr, readStream) => {
          if (readErr) return fail(readErr)

          if (settled) {
            readStream.destroy()
            return
          }

          logger.debug(`Creating file from zip ${entryPath}`)

          currentReadStream = readStream

          pipeline(readStream, createWriteStream(entryPath), pipelineErr => {
            currentReadStream = undefined

            if (pendingError) return rej(pendingError)
            if (pipelineErr) return fail(pipelineErr)

            // Only extract the next entry when this one has been successfully written
            if (!settled) zipFile.readEntry()
          })
        })
      })

      zipFile.on('end', () => {
        if (settled) return
        settled = true

        res()
      })
    })
  })
}
