/* oxlint-disable @typescript-eslint/no-unused-expressions,@typescript-eslint/require-await */

import { HttpStatusCode } from '@peertube/peertube-models'
import { buildAbsoluteFixturePath, execPromise, root } from '@peertube/peertube-node-utils'
import {
  convertSVGToPNG,
  InvalidImageError,
  isDecodableImageExtension,
  processImage,
  processSVG
} from '@peertube/peertube-server/core/helpers/image-utils.js'
import { CONSTRAINTS_FIELDS, MIMETYPES } from '@peertube/peertube-server/core/initializers/constants.js'
import { expect } from 'chai'
import { ensureDir, pathExists, remove } from 'fs-extra/esm'
import { readFile, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import sharp from 'sharp'

async function checkBuffers (path1: string, path2: string, equals: boolean) {
  const [ buf1, buf2 ] = await Promise.all([
    readFile(path1),
    readFile(path2)
  ])

  if (equals) {
    expect(buf1.equals(buf2)).to.be.true
  } else {
    expect(buf1.equals(buf2)).to.be.false
  }
}

async function hasTitleExif (path: string) {
  const result = JSON.parse(await execPromise(`exiftool -json ${path}`))

  return result[0]?.Title === 'should be removed'
}

describe('Image helpers', function () {
  const imageDestDir = join(root(), 'test-images')

  const imageDestJPG = join(imageDestDir, 'test.jpg')
  const imageDestPNG = join(imageDestDir, 'test.png')

  const thumbnailSize = { width: 280, height: 157 }

  it('Should skip processing if the source image is okay', async function () {
    const input = buildAbsoluteFixturePath('custom-thumbnail-280x157.jpg')
    await processImage({ path: input, destination: imageDestJPG, newSize: thumbnailSize, keepOriginal: true })

    await checkBuffers(input, imageDestJPG, true)
  })

  it('Should not skip processing if the source image does not have the appropriate extension', async function () {
    const input = buildAbsoluteFixturePath('custom-thumbnail.png')
    await processImage({ path: input, destination: imageDestJPG, newSize: thumbnailSize, keepOriginal: true })

    await checkBuffers(input, imageDestJPG, false)
  })

  it('Should not skip processing if the source image does not have the appropriate size', async function () {
    const input = buildAbsoluteFixturePath('custom-thumbnail-big.jpg')
    await processImage({ path: input, destination: imageDestJPG, newSize: thumbnailSize, keepOriginal: true })

    await checkBuffers(input, imageDestJPG, false)
  })

  it('Should strip exif for a jpg file that can not be copied', async function () {
    const input = buildAbsoluteFixturePath('exif.jpg')
    expect(await hasTitleExif(input)).to.be.true

    await processImage({ path: input, destination: imageDestJPG, newSize: { width: 100, height: 100 }, keepOriginal: true })
    await checkBuffers(input, imageDestJPG, false)

    expect(await hasTitleExif(imageDestJPG)).to.be.false
  })

  it('Should strip exif for a jpg file that could be copied', async function () {
    const input = buildAbsoluteFixturePath('exif.jpg')
    expect(await hasTitleExif(input)).to.be.true

    await processImage({ path: input, destination: imageDestJPG, newSize: thumbnailSize, keepOriginal: true })
    await checkBuffers(input, imageDestJPG, false)

    expect(await hasTitleExif(imageDestJPG)).to.be.false
  })

  it('Should strip exif for png', async function () {
    const input = buildAbsoluteFixturePath('exif.png')
    expect(await hasTitleExif(input)).to.be.true

    await processImage({ path: input, destination: imageDestPNG, newSize: thumbnailSize, keepOriginal: true })
    expect(await hasTitleExif(imageDestPNG)).to.be.false
  })

  it('Should process animated gif', async function () {
    const ext = '.gif'

    const input = buildAbsoluteFixturePath(`animated${ext}`)

    const dest = join(imageDestDir, `animated${ext}`)
    await processImage({ path: input, destination: dest, newSize: thumbnailSize, keepOriginal: true })

    const inputBuffer = await readFile(dest)

    const sharpInstance = sharp(inputBuffer, { animated: true })
    const metadata = await sharpInstance.metadata()

    expect(metadata.pages).to.equal(25)
  })

  it('Should not process animated gif/webp with too many frames', async function () {
    const ext = '.gif'

    const input = buildAbsoluteFixturePath(`animated-many-frames${ext}`)

    const dest = join(imageDestDir, `animated-many-frames${ext}`)
    await processImage({ path: input, destination: dest, newSize: thumbnailSize, keepOriginal: true })

    const inputBuffer = await readFile(dest)

    const sharpInstance = sharp(inputBuffer, { animated: true })
    const metadata = await sharpInstance.metadata()

    expect(metadata.pages).to.equal(1)
  })

  describe('Aspect ratio', function () {
    async function createRedImage (options: { width: number, height: number, orientation?: number }) {
      await ensureDir(imageDestDir)

      const path = join(imageDestDir, `source-${options.width}x${options.height}-${options.orientation ?? 1}.jpg`)

      await sharp({ create: { width: options.width, height: options.height, channels: 3, background: '#f00' } })
        .jpeg()
        .withMetadata({ orientation: options.orientation ?? 1 })
        .toFile(path)

      return path
    }

    async function isWholeImageKept (path: string) {
      const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true })
      const center = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels

      return data[0] < data[center] - 50
    }

    it('Should keep the whole image with avoidCrop when cropping would remove too much of it', async function () {
      for (
        const { width, height, avoidCrop, expected } of [
          { width: 400, height: 300, avoidCrop: false, expected: false },
          { width: 400, height: 300, avoidCrop: true, expected: true },
          { width: 400, height: 250, avoidCrop: true, expected: false } // 16:10 is only slightly cropped
        ]
      ) {
        const input = await createRedImage({ width, height })
        await processImage({ path: input, destination: imageDestJPG, newSize: thumbnailSize, keepOriginal: true, avoidCrop })

        expect(await isWholeImageKept(imageDestJPG), `${width}x${height} avoidCrop=${avoidCrop}`).to.equal(expected)
      }
    })

    it('Should apply EXIF orientation', async function () {
      const input = await createRedImage({ width: 400, height: 300, orientation: 6 })
      await processImage({
        path: input,
        destination: imageDestJPG,
        newSize: { width: 150, height: 200 },
        keepOriginal: true,
        avoidCrop: true
      })

      expect(await isWholeImageKept(imageDestJPG)).to.be.false
      expect((await sharp(imageDestJPG).metadata()).orientation).to.not.exist
    })

    it('Should add black bars to each frame of an animated gif when the orientation changes', async function () {
      for (const avoidCrop of [ true, false ]) {
        // 320x180
        const dest = join(imageDestDir, `animated-letterboxed-${avoidCrop}.gif`)
        await processImage({
          path: buildAbsoluteFixturePath('animated.gif'),
          destination: dest,
          newSize: { width: 120, height: 120 },
          keepOriginal: true,
          avoidCrop
        })

        const { data, info } = await sharp(dest, { animated: true }).raw().toBuffer({ resolveWithObject: true })
        expect(info.pages).to.equal(25)
        expect(info.pageHeight).to.equal(120)

        for (let page = 0; page < info.pages; page++) {
          const offset = page * info.pageHeight * info.width * info.channels

          expect(data[offset] + data[offset + 1] + data[offset + 2], `frame ${page} avoidCrop=${avoidCrop}`).to.be.below(30)
        }
      }
    })
  })

  it('Should refuse to process a SVG file with processImage()', async function () {
    const input = join(tmpdir(), 'not-really-an-image.svg')
    await writeFile(input, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

    try {
      await processImage({ path: input, destination: join(imageDestDir, 'out.svg'), keepOriginal: true })
      expect.fail('Should not process a SVG file with processImage()')
    } catch (err) {
      expect(err.message).to.contain('processSVG')
    } finally {
      await remove(input)
    }
  })

  it('Should refuse to decode a SVG file disguised as a jpg file', async function () {
    await ensureDir(imageDestDir)

    const input = join(imageDestDir, 'svg-disguised-as.jpg')
    await writeFile(input, '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>')

    try {
      await processImage({ path: input, destination: imageDestJPG, newSize: thumbnailSize, keepOriginal: true })
      expect.fail('Should not decode a SVG file disguised as a jpg file')
    } catch (err) {
      expect(err.message).to.contain('unsupported image format')
      expect(err.status).to.equal(HttpStatusCode.BAD_REQUEST_400)
    } finally {
      await remove(input)
    }
  })

  it('Should process webp', async function () {
    const input = buildAbsoluteFixturePath('avatar.webp')
    const dest = join(imageDestDir, 'avatar.webp')

    await processImage({ path: input, destination: dest, newSize: { width: 48, height: 48 }, keepOriginal: true })

    const metadata = await sharp(await readFile(dest)).metadata()
    expect(metadata.format).to.equal('webp')
    expect(metadata.width).to.equal(48)
  })

  it('Should process avif and tiff', async function () {
    await ensureDir(imageDestDir)

    const source = buildAbsoluteFixturePath('custom-thumbnail-big.jpg')

    for (const ext of [ '.avif', '.tiff' ]) {
      const input = join(imageDestDir, 'source' + ext)
      await sharp(source).toFile(input)

      const dest = join(imageDestDir, 'from-' + ext.slice(1) + '.jpg')
      await processImage({ path: input, destination: dest, newSize: thumbnailSize, keepOriginal: true })

      const metadata = await sharp(await readFile(dest)).metadata()
      expect(metadata.format).to.equal('jpeg')
      expect(metadata.width).to.equal(thumbnailSize.width)
    }
  })

  it('Should refuse an image over the pixel limit', async function () {
    this.timeout(60000)

    await ensureDir(imageDestDir)

    const input = join(imageDestDir, 'too-many-pixels.png')
    await sharp({ create: { width: 10000, height: 10000, channels: 3, background: 'red' } }).png().toFile(input)

    try {
      await processImage({ path: input, destination: imageDestJPG, newSize: thumbnailSize, keepOriginal: true })
      expect.fail('Should not process an image over the pixel limit')
    } catch (err) {
      expect(err.message).to.contain('pixel limit')
      expect(err.status).to.equal(HttpStatusCode.BAD_REQUEST_400)
    } finally {
      await remove(input)
    }
  })

  it('Should refuse a destination without an image extension', async function () {
    const input = buildAbsoluteFixturePath('avatar.png')

    for (const ext of [ '.html', '.svg', '' ]) {
      try {
        await processImage({
          path: input,
          destination: join(imageDestDir, 'avatar' + ext),
          newSize: { width: 48, height: 48 },
          keepOriginal: true
        })
        expect.fail('Should not process an image to a ' + ext + ' file')
      } catch (err) {
        expect(err.message).to.not.contain('Should not process')
      }
    }
  })

  it('Should be able to decode all accepted image extensions', async function () {
    const extensions = [
      ...Object.values(MIMETYPES.IMAGE.MIMETYPE_EXT),
      ...Object.values(MIMETYPES.LOGO_IMAGE.MIMETYPE_EXT),
      ...CONSTRAINTS_FIELDS.VIDEOS.IMAGE.EXTNAME,
      ...CONSTRAINTS_FIELDS.VIDEO_PLAYLISTS.IMAGE.EXTNAME,
      ...CONSTRAINTS_FIELDS.ACTORS.IMAGE.EXTNAME,
      ...CONSTRAINTS_FIELDS.LOGO.IMAGE.EXTNAME
    ].filter(ext => ext !== '.svg') // SVG files are sanitized, not decoded

    await ensureDir(imageDestDir)

    const formats: { [ext: string]: 'jpeg' | 'png' | 'gif' | 'webp' } = {
      '.jpg': 'jpeg',
      '.jpeg': 'jpeg',
      '.png': 'png',
      '.gif': 'gif',
      '.webp': 'webp'
    }

    for (const ext of new Set(extensions)) {
      expect(isDecodableImageExtension(ext), ext).to.be.true

      expect(formats[ext], `no test format for ${ext}`).to.exist

      const input = join(imageDestDir, 'accepted' + ext)
      await sharp(buildAbsoluteFixturePath('custom-thumbnail-big.jpg')).toFormat(formats[ext]).toFile(input)

      const dest = join(imageDestDir, 'accepted-' + ext.slice(1) + '-processed.jpg')
      await processImage({ path: input, destination: dest, newSize: thumbnailSize, keepOriginal: true })

      const metadata = await sharp(await readFile(dest)).metadata()
      expect(metadata.format, ext).to.equal('jpeg')
      expect(metadata.width, ext).to.equal(thumbnailSize.width)
    }
  })

  after(async function () {
    await remove(imageDestDir)
  })
})

describe('SVG sanitization', function () {
  const svgDir = join(tmpdir(), 'test-svg')
  const svgSrc = join(svgDir, 'input.svg')
  const svgDest = join(svgDir, 'output.svg')

  async function sanitize (content: string) {
    await ensureDir(svgDir)
    await writeFile(svgSrc, content)

    await processSVG({ path: svgSrc, destination: svgDest })

    return readFile(svgDest, 'utf-8')
  }

  it('Should remove script tags', async function () {
    const result = await sanitize(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle cx="5" cy="5" r="5"/></svg>'
    )

    expect(result).to.not.contain('script')
    expect(result).to.not.contain('alert')
    expect(result).to.contain('circle')
  })

  it('Should keep the text of CDATA sections but not their markup', async function () {
    const result = await sanitize(
      '<svg xmlns="http://www.w3.org/2000/svg">' +
        '<text><![CDATA[a < b & c]]></text>' +
        '<text><![CDATA[<script>alert(1)</script><circle onload="alert(1)"/>]]></text>' +
        '<style><![CDATA[.a > .b{fill:#f00}]]></style>' +
        '</svg>'
    )

    expect(result).to.contain('<text>a &lt; b &amp; c</text>')
    expect(result).to.not.contain('<script')
    expect(result).to.not.contain('<circle')
    expect(result).to.not.contain('CDATA')
    expect(result).to.not.contain('fill:#f00')
  })

  it('Should remove event handler attributes', async function () {
    const result = await sanitize(
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10" onclick="alert(2)"/></svg>'
    )

    expect(result).to.not.contain('onload')
    expect(result).to.not.contain('onclick')
    expect(result).to.not.contain('alert')
    expect(result).to.contain('rect')
  })

  it('Should remove foreignObject that can embed arbitrary HTML', async function () {
    const result = await sanitize(
      '<svg xmlns="http://www.w3.org/2000/svg">' +
        '<foreignObject width="100" height="100"><body xmlns="http://www.w3.org/1999/xhtml"><img src=x onerror="alert(1)"></body></foreignObject>' +
        '</svg>'
    )

    expect(result).to.not.contain('foreignObject')
    expect(result).to.not.contain('onerror')
    expect(result).to.not.contain('alert')
  })

  it('Should remove javascript: hrefs', async function () {
    const result = await sanitize(
      '<svg xmlns="http://www.w3.org/2000/svg">' +
        '<a href="javascript:alert(1)"><text x="0" y="0">click</text></a>' +
        '<use xlink:href="javascript:alert(2)"/>' +
        '</svg>'
    )

    // oxlint-disable-next-line no-script-url
    expect(result).to.not.contain('javascript:')
    expect(result).to.not.contain('alert')
  })

  it('Should remove animation elements that can inject event handlers', async function () {
    const result = await sanitize(
      '<svg xmlns="http://www.w3.org/2000/svg">' +
        '<rect width="10" height="10"><set attributeName="onload" to="alert(1)"/></rect>' +
        '<animate attributeName="href" to="javascript:alert(2)"/>' +
        '</svg>'
    )

    expect(result).to.not.contain('animate')
    expect(result.toLowerCase()).to.not.contain('<set')
    expect(result).to.not.contain('alert')
    // oxlint-disable-next-line no-script-url
    expect(result).to.not.contain('javascript:')
  })

  it('Should keep valid SVG content and case sensitive attributes', async function () {
    const input = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      '<defs><linearGradient id="g" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff"/></linearGradient></defs>' +
      '<path d="M10 10 H 90 V 90 H 10 Z" fill="url(#g)" stroke="#000"/>' +
      '<circle cx="50" cy="50" r="40"/>' +
      '</svg>'

    const result = await sanitize(input)

    expect(result).to.contain('viewBox="0 0 100 100"')
    expect(result).to.contain('linearGradient')
    expect(result).to.contain('gradientUnits="userSpaceOnUse"')
    expect(result).to.contain('d="M10 10 H 90 V 90 H 10 Z"')
    expect(result).to.contain('fill="url(#g)"')
    expect(result).to.contain('circle')
  })

  after(async function () {
    await remove(svgDir)
  })
})

describe('SVG to PNG conversion', function () {
  const svgDir = join(tmpdir(), 'test-svg-to-png')
  const svgSrc = join(svgDir, 'input.svg')
  const pngDest = join(svgDir, 'output.png')
  const minSize = { width: 1500, height: 1500 }

  async function convert (content: string | Buffer) {
    await writeFile(svgSrc, content)

    await convertSVGToPNG({ path: svgSrc, destination: pngDest, minSize })

    return sharp(pngDest).metadata()
  }

  async function expectConversionFailure (content: string | Buffer) {
    try {
      await convert(content)
    } catch (err) {
      expect(err).to.be.instanceOf(InvalidImageError)
      expect(err.status).to.equal(HttpStatusCode.BAD_REQUEST_400)
      // Do not leak the child process command line
      expect(err.message).to.equal('Cannot convert SVG image')
      expect(await pathExists(pngDest)).to.be.false

      return
    }

    expect.fail('Should not convert this file')
  }

  async function getMaxAlpha () {
    const { channels } = await sharp(pngDest).ensureAlpha().stats()

    return channels[3].max
  }

  async function getMaxRed () {
    const { channels } = await sharp(pngDest).stats()

    return channels[0].max
  }

  function redRect (attributes = '') {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">${attributes}</svg>`
  }

  before(async function () {
    await ensureDir(svgDir)
  })

  it('Should convert an SVG into a PNG covering the requested size', async function () {
    const metadata = await convert(await readFile(buildAbsoluteFixturePath('peertube.svg')))

    expect(metadata.format).to.equal('png')
    // 512x682 SVG
    expect(metadata.width).to.equal(1500)
    expect(metadata.height).to.be.closeTo(1998, 2)
  })

  it('Should render a small SVG at the requested size', async function () {
    const metadata = await convert(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><circle cx="12" cy="12" r="10"/></svg>'
    )

    expect(metadata.width).to.equal(1500)
    expect(metadata.height).to.equal(1500)
  })

  it('Should fail with an extreme aspect ratio', async function () {
    await expectConversionFailure('<svg xmlns="http://www.w3.org/2000/svg" width="10000" height="1"><rect width="10000" height="1"/></svg>')
  })

  it('Should fail with a file that is not an SVG', async function () {
    await expectConversionFailure(await readFile(buildAbsoluteFixturePath('avatar.png')))
    await expectConversionFailure('not an svg')
  })

  it('Should not load external files', async function () {
    const fixture = buildAbsoluteFixturePath('avatar.png')

    for (const href of [ 'file://' + fixture, fixture, 'http://127.0.0.1:9001/avatar.png', '//127.0.0.1:9001/avatar.png' ]) {
      await convert(
        `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="100">` +
          `<image href="${href}" width="100" height="100"/>` +
          `<image xlink:href="${href}" width="100" height="100"/>` +
          `<filter id="f"><feImage href="${href}"/></filter><rect width="100" height="100" filter="url(#f)"/>` +
          `</svg>`
      )

      expect(await getMaxAlpha(), href).to.equal(0)
    }
  })

  it('Should convert an SVG with an XML declaration and a DOCTYPE', async function () {
    const metadata = await convert(
      '<?xml version="1.0" encoding="UTF-8" standalone="no"?>' +
        '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">' +
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100"/></svg>'
    )

    expect(metadata.width).to.equal(1500)
  })

  it('Should convert an SVG with a large declared size', async function () {
    const metadata = await convert(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10000" height="10000" viewBox="0 0 10000 10000">' +
        '<rect width="10000" height="10000"/>' +
        '</svg>'
    )

    expect(metadata.width).to.equal(1500)
    expect(metadata.height).to.equal(1500)
  })

  it('Should apply the SVG stylesheet', async function () {
    const gradient = '<linearGradient id="g"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#f00"/></linearGradient>'

    for (
      const content of [
        '<style>.a{fill:#f00}</style><rect class="a" width="100" height="100"/>',
        '<style type="text/css"><![CDATA[.a > .b{fill:#f00}]]></style><g class="a"><rect class="b" width="100" height="100"/></g>',
        `${gradient}<style>.a{fill:url(#g)}</style><rect class="a" width="100" height="100"/>`,
        `${gradient}<style>.a{fill:url( "#g" )}</style><rect class="a" width="100" height="100"/>`,
        `${gradient}<rect fill="url(#g)" width="100" height="100"/>`,
        `${gradient}<rect style="fill: url('#g')" width="100" height="100"/>`
      ]
    ) {
      await convert(redRect(content))

      expect(await getMaxRed(), content).to.equal(255)
    }
  })

  it('Should not load external resources referenced by CSS', async function () {
    this.timeout(120000)

    const png = (await sharp({ create: { width: 10, height: 10, channels: 3, background: '#f00' } }).png().toBuffer()).toString('base64')
    const pattern = '<pattern id="p" width="100" height="100" patternUnits="userSpaceOnUse">' +
      `<image href="data:image/png;base64,${png}" width="100" height="100"/>` +
      '</pattern>'
    const dataSVG = 'data:image/svg+xml;base64,' +
      Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${pattern}</svg>`).toString('base64')
    const dataCSS = 'data:text/css,.a{fill:%23f00}'

    for (
      const content of [
        `<rect fill="url(${dataSVG}#p)" width="100" height="100"/>`,
        `<rect style="fill:url('${dataSVG}#p')" width="100" height="100"/>`,
        `<g fill="url(${dataSVG}#p)"><rect width="100" height="100"/></g>`,
        `<style>.a{fill:url(${dataSVG}#p)}</style><rect class="a" width="100" height="100"/>`,
        `<style>.a{fill:URL(/**/"${dataSVG}#p")}</style><rect class="a" width="100" height="100"/>`,
        `<style>.b{x:"/*"} .a{fill:url(${dataSVG}#p)} .c{x:"*/"}</style><rect class="a" width="100" height="100"/>`,
        `<style>.a{fill:\\75 rl(${dataSVG}#p)}</style><rect class="a" width="100" height="100"/>`,
        `<style>.a{fill:&#117;rl(${dataSVG}#p)}</style><rect class="a" width="100" height="100"/>`,
        `<style>.a{fill:url("\\64 ata${dataSVG.substring(4)}#p")}</style><rect class="a" width="100" height="100"/>`,
        `<style><![CDATA[.a{fill:url(${dataSVG}#p)}]]></style><rect class="a" width="100" height="100"/>`,
        `<style>.a{fill:u<![CDATA[rl(${dataSVG}#p)]]>}</style><rect class="a" width="100" height="100"/>`,
        `<style><![CDATA[.a{fill:&#117;rl(${dataSVG}#p)}]]></style><rect class="a" width="100" height="100"/>`,
        `<style>.a{fill:url<desc>x</desc>(${dataSVG}#p)}</style><rect class="a" width="100" height="100"/>`,
        `<style>.a{fill:url<desc/>(${dataSVG}#p)}</style><rect class="a" width="100" height="100"/>`,
        `<style>.a{fill:url<unknown>x</unknown>(${dataSVG}#p)}</style><rect class="a" width="100" height="100"/>`,
        `<style>@import url("${dataCSS}");</style><rect class="a" width="100" height="100"/>`,
        `<style>@\\69mport "${dataCSS}";</style><rect class="a" width="100" height="100"/>`
      ]
    ) {
      await convert(redRect(content))

      expect(await getMaxRed(), content).to.equal(0)
    }

    await convert(
      `<?xml-stylesheet type="text/css" href="${dataCSS}"?>` +
        redRect('<rect class="a" width="100" height="100"/>')
    )
    expect(await getMaxRed()).to.equal(0)
  })

  it('Should not expand XML entities', async function () {
    const entities = Array.from({ length: 10 }, (_, i) => `<!ENTITY a${i + 1} "${`&a${i};`.repeat(10)}">`)

    await expectConversionFailure(
      '<?xml version="1.0"?>' +
        `<!DOCTYPE svg [<!ENTITY a0 "lol">${entities.join('')}<!ENTITY xxe SYSTEM "file:///etc/passwd">]>` +
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><text x="0" y="50">&a10;&xxe;</text></svg>'
    )
  })

  after(async function () {
    await remove(svgDir)
  })
})
