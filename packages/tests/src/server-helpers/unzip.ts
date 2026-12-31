/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { wait } from '@peertube/peertube-core-utils'
import { buildUUID } from '@peertube/peertube-node-utils'
import { unzip } from '@peertube/peertube-server/core/helpers/unzip.js'
import { expect } from 'chai'
import { ensureDir, pathExists, remove } from 'fs-extra/esm'
import { readFile, writeFile } from 'fs/promises'
import JSZip from 'jszip'
import { tmpdir } from 'os'
import { join } from 'path'

describe('Unzip helper', function () {
  const baseDir = join(tmpdir(), 'peertube-test-unzip-' + buildUUID())

  async function createZip (name: string, build: (zip: JSZip) => void) {
    const zip = new JSZip()
    build(zip)

    const path = join(baseDir, name)
    await writeFile(path, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))

    return path
  }

  before(async function () {
    await ensureDir(baseDir)
  })

  it('Should unzip an archive', async function () {
    const source = await createZip('valid.zip', zip => {
      zip.file('dir/file.txt', 'hello')
      zip.file('root.txt', 'world')
    })

    const destination = join(baseDir, 'valid')
    await unzip({ source, destination, maxSize: 1000, maxFiles: 10 })

    expect(await readFile(join(destination, 'dir', 'file.txt'), 'utf-8')).to.equal('hello')
    expect(await readFile(join(destination, 'root.txt'), 'utf-8')).to.equal('world')
  })

  it('Should stop extracting after a failed entry', async function () {
    this.timeout(30000)

    const big = Buffer.alloc(20 * 1024 * 1024)

    const source = await createZip('failing.zip', zip => {
      zip.folder('d')
      // Writing a file where a directory exists fails
      zip.file('d', 'not a directory')
      zip.file('later/big1.bin', big)
      zip.file('later/big2.bin', big)
    })

    const destination = join(baseDir, 'failing')

    let error: Error
    try {
      await unzip({ source, destination, maxSize: 100 * 1024 * 1024, maxFiles: 10 })
    } catch (err) {
      error = err
    }

    expect(error).to.exist

    // The caller removes the destination on error: nothing must be written afterwards
    await remove(destination)
    await wait(2000)

    expect(await pathExists(destination)).to.be.false
  })

  it('Should stop extracting when the archive exceeds the limits', async function () {
    const source = await createZip('too-many.zip', zip => {
      for (let i = 0; i < 5; i++) {
        zip.file(`file-${i}.txt`, 'content')
      }
    })

    const destination = join(baseDir, 'too-many')

    let error: Error
    try {
      await unzip({ source, destination, maxSize: 1000, maxFiles: 2 })
    } catch (err) {
      error = err
    }

    expect(error?.message).to.contain('files count exceeds')

    await remove(destination)
    await wait(500)

    expect(await pathExists(destination)).to.be.false
  })

  after(async function () {
    await remove(baseDir)
  })
})
