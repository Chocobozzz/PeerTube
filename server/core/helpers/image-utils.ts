import { getImageResizeFit, getSanitizeSVGOptions } from '@peertube/peertube-core-utils'
import { HttpStatusCode } from '@peertube/peertube-models'
import { buildUUID, getLowercaseExtension } from '@peertube/peertube-node-utils'
import { execFile } from 'child_process'
import { copy, remove } from 'fs-extra/esm'
import { readFile, writeFile } from 'fs/promises'
import { extname } from 'path'
import sanitizeHtml from 'sanitize-html'
import sharp, { type Metadata, type Sharp } from 'sharp'
import { fileURLToPath } from 'url'
import { promisify } from 'util'
import { createLogger } from './logger.js'

const logger = createLogger()
// SVG files are sanitized by processSVG()
const IMAGE_LOADERS: { [extension: string]: string } = {
  '.jpg': 'VipsForeignLoadJpeg',
  '.jpeg': 'VipsForeignLoadJpeg',
  '.png': 'VipsForeignLoadPng',
  '.gif': 'VipsForeignLoadNsgif',
  '.webp': 'VipsForeignLoadWebp',
  '.avif': 'VipsForeignLoadHeif',
  '.heic': 'VipsForeignLoadHeif',
  '.tif': 'VipsForeignLoadTiff',
  '.tiff': 'VipsForeignLoadTiff',
  '.jxl': 'VipsForeignLoadJxl'
}

const MAX_INPUT_PIXELS = 8192 * 8192

sharp.block({ operation: [ 'VipsForeignLoad' ] })
sharp.unblock({ operation: [ ...new Set(Object.values(IMAGE_LOADERS)) ] })

export function isDecodableImageExtension (extension: string) {
  return !!IMAGE_LOADERS[extension.toLowerCase()]
}

export class InvalidImageError extends Error {
  status = HttpStatusCode.BAD_REQUEST_400

  constructor (message: string) {
    super(message)
    this.name = 'InvalidImageError'
  }
}

export function generateImageFilename (extension = '.jpg') {
  return buildUUID() + extension
}

// ---------------------------------------------------------------------------

const svgSanitizeOptions = getSanitizeSVGOptions()

// Sanitize a SVG to strip potential XSS
// It only allows a safe subset of SVG tags and attributes
// Would be better to use dompurify, but it's very heavy in NodeJS so prefer using the already imported sanitize-html module
export async function processSVG (options: {
  path: string
  destination: string
}) {
  const { path, destination } = options

  logger.debug('Sanitizing SVG %s to %s.', path, destination)

  const svg = await readFile(path, 'utf-8')
  const sanitized = sanitizeHtml(svg, svgSanitizeOptions)

  await writeFile(destination, sanitized, 'utf-8')
}

const svgRasterizeSanitizeOptions = {
  ...svgSanitizeOptions,

  // The output is only rasterized, never served, so <style> can be kept (design tools put fill colors there)
  allowedTags: [ ...svgSanitizeOptions.allowedTags, 'style' ],
  allowVulnerableTags: true,

  allowedSchemes: [] as string[],
  allowProtocolRelative: false,

  transformTags: {
    '*': (tagName: string, attribs: Record<string, string>) => ({
      tagName,
      attribs: Object.fromEntries(Object.entries(attribs).filter(([ _, value ]) => !hasExternalCSSReference(value)))
    })
  }
}

// Expects a sanitized SVG
function removeUnsafeStyles (svg: string) {
  return svg.replace(/<style[^>]*>(.*?)<\/style>/gs, (style, css: string) => {
    // librsvg ignores tags inside <style>, so they can be used to hide a reference: url<desc>x</desc>(data:...)
    if (css.includes('<') || hasExternalCSSReference(css)) return ''

    return style
  })
}

// librsvg loads `data:` URLs referenced by CSS: only allow url(#fragment)
function hasExternalCSSReference (css: string) {
  if (!css) return false

  const lower = css.toLowerCase()
  if (/[\\&]|\/\*|@import/.test(lower)) return true

  return lower.split('url(').slice(1).some(argument => !/^\s*['"]?#/.test(argument))
}

const SVG_TO_PNG_TIMEOUT_MS = 30_000
const execFilePromise = promisify(execFile)

export async function convertSVGToPNG (options: {
  path: string
  destination: string
  minSize: { width: number, height: number }
}) {
  const { path, destination, minSize } = options

  if (getLowercaseExtension(destination) !== '.png') {
    throw new Error(`SVG conversion destination ${destination} must be a PNG.`)
  }

  logger.debug('Converting SVG %s to %s.', path, destination)

  const svg = await readFile(path, 'utf-8')
  const sanitized = removeUnsafeStyles(sanitizeHtml(svg, svgRasterizeSanitizeOptions))

  const processPath = fileURLToPath(
    // .ts for tests, .js for production
    new URL('./svg-to-png-process' + extname(fileURLToPath(import.meta.url)), import.meta.url)
  )

  const promise = execFilePromise(
    process.execPath,
    [ processPath, destination, minSize.width + '', minSize.height + '', MAX_INPUT_PIXELS + '' ],
    { timeout: SVG_TO_PNG_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 }
  )

  promise.child.stdin.on('error', err => logger.debug('Cannot write SVG to conversion process stdin.', { err }))
  promise.child.stdin.end(sanitized)

  try {
    await promise
  } catch (err) {
    await remove(destination)

    let reason: string
    if (err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') reason = 'too much output'
    else if (err.killed) reason = 'conversion timeout'
    else reason = err.stderr || err.message

    logger.info('Cannot convert SVG %s to PNG: %s.', path, reason)

    // Reason may contain server paths: keep it in the logs
    throw new InvalidImageError('Cannot convert SVG image')
  }

  logger.debug('Finished converting SVG %s to %s.', path, destination)
}

export async function processImage (options: {
  path: string
  destination: string
  newSize?: { width: number, height: number }
  keepOriginal?: boolean // default false
  // Fit the whole image on a darkened background instead of cropping it when its aspect ratio is too different from newSize
  avoidCrop?: boolean // default false
}) {
  const { path, destination, newSize, keepOriginal = false, avoidCrop = false } = options

  const extension = getLowercaseExtension(path)

  if (path === destination) {
    throw new Error('Input path must be different from output path.')
  }

  // Defensive check: SVG must always go through processSVG() to be sanitized
  if (extension === '.svg' || getLowercaseExtension(destination) === '.svg') {
    throw new Error('SVG images must be sanitized using processSVG(), not processImage().')
  }

  if (!isDecodableImageExtension(getLowercaseExtension(destination))) {
    throw new Error(`Image destination ${destination} must have an image extension.`)
  }

  logger.debug('Processing image %s to %s.', path, destination)

  await sharpProcessor({ path, destination, newSize, avoidCrop, inputExt: extension, animated: extension.toLowerCase() === '.gif' })

  if (keepOriginal !== true) await remove(path)

  logger.debug('Finished processing image %s to %s.', path, destination)
}

// Process images one after the other: each task decodes the source image, that can use a lot of memory
export async function processImagesOrCleanup<T> (tasks: { destination: string, process: () => Promise<T> }[]) {
  const results: T[] = []

  try {
    for (const task of tasks) {
      results.push(await task.process())
    }
  } catch (err) {
    await Promise.all(tasks.map(t => remove(t.destination)))

    throw err
  }

  return results
}

export async function getImageSize (path: string) {
  const metadata = await getMetadata(sharp(path, { limitInputPixels: MAX_INPUT_PIXELS }))

  return getDisplayedSize({ metadata, animated: false })
}

// Build new size if height or width is missing, to keep the aspect ratio
export async function buildImageSize (imagePath: string, sizeArg: { width?: number, height?: number }) {
  if (sizeArg.width && sizeArg.height) {
    return sizeArg as { width: number, height: number }
  }

  const size = await getImageSize(imagePath)
  const ratio = size.width / size.height

  return {
    width: sizeArg.width ?? Math.round(sizeArg.height * ratio),
    height: sizeArg.height ?? Math.round(sizeArg.width / ratio)
  }
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

async function sharpProcessor (options: {
  path: string
  destination: string
  newSize?: {
    width: number
    height: number
  }
  avoidCrop: boolean
  inputExt: string
  animated: boolean
}) {
  const { path, newSize, avoidCrop, inputExt, destination, animated } = options

  const inputBuffer = await readFile(path)

  const sharpInstance = buildSharp({
    inputBuffer,
    animated
  })

  let metadata: Metadata

  try {
    metadata = await getMetadata(sharpInstance)
  } catch (err) {
    // With animation, the pixel limit applies to all the frames: retry with the first one only
    if (animated) {
      logger.info('Cannot read animated image ' + path + ', skipping animation', { err })

      return sharpProcessor({ ...options, animated: false })
    }

    throw err
  }

  if (animated && metadata.pages > 200) {
    logger.info('Too much frames in animated image ' + path + ', skipping animation')

    return sharpProcessor({ ...options, animated: false })
  }

  await remove(destination)

  const size = getDisplayedSize({ metadata, animated })

  // Optimization if the source file has the appropriate size

  if (
    skipProcessing({
      metadata,
      size,
      newSize,
      imageBytes: inputBuffer.byteLength,
      inputExt,
      outputExt: getLowercaseExtension(destination)
    })
  ) {
    return copy(path, destination)
  }

  if (newSize) {
    await autoResize({ sharpInstance, size, animated, hasAlpha: metadata.hasAlpha, newSize, avoidCrop, destination })
  } else {
    await writeSharp({ sharpInstance, destination })
  }
}

async function getMetadata (sharpInstance: Sharp) {
  try {
    return await sharpInstance.metadata()
  } catch (err) {
    throw new InvalidImageError('Cannot read image: ' + err.message)
  }
}

function getDisplayedSize (options: {
  metadata: Metadata
  animated: boolean
}) {
  const { metadata, animated } = options

  // Size of one frame: an animated image is loaded with all its frames stacked vertically
  if (animated && metadata.pageHeight) {
    return { width: metadata.width, height: metadata.pageHeight }
  }

  return {
    width: metadata.autoOrient?.width ?? metadata.width,
    height: metadata.autoOrient?.height ?? metadata.height
  }
}

async function autoResize (options: {
  sharpInstance: Sharp
  size: { width: number, height: number }
  animated: boolean
  hasAlpha: boolean
  newSize: { width: number, height: number }
  avoidCrop: boolean
  destination: string
}) {
  const { sharpInstance, size, animated, hasAlpha, newSize, avoidCrop, destination } = options

  const fit = getImageResizeFit({ source: size, dest: newSize, avoidCrop })

  // Special treatment for animated images, that would not work with composite
  if (animated) {
    return writeSharp({
      sharpInstance: fit === 'contain'
        ? sharpInstance.resize(newSize.width, newSize.height, { fit: 'contain', background: '#000' })
        : sharpInstance.resize(newSize.width, newSize.height, { fit: 'cover' }),

      destination
    })
  }

  if (fit === 'contain') {
    // Can't use an image with transparency as background
    if (hasAlpha && !(await sharpInstance.clone().stats()).isOpaque) {
      return writeSharp({
        sharpInstance: sharpInstance.resize(newSize.width, newSize.height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }),
        destination
      })
    }

    const foregroundImage = sharpInstance.clone()
      .resize(newSize.width, newSize.height, { fit: 'inside' })

    return writeSharp({
      sharpInstance: sharpInstance
        .resize(newSize.width, newSize.height, { fit: 'cover' })
        .modulate({ brightness: 0.5 })
        .composite([ { input: await foregroundImage.toBuffer(), gravity: 'center' } ]),

      destination
    })
  }

  return writeSharp({
    sharpInstance: sharpInstance
      .resize(newSize.width, newSize.height, { fit: 'cover' }),

    destination
  })
}

function skipProcessing (options: {
  metadata: Metadata
  size: { width: number, height: number }
  newSize?: { width: number, height: number }
  imageBytes: number
  inputExt: string
  outputExt: string
}) {
  const { metadata, size, newSize, imageBytes, inputExt, outputExt } = options

  if (metadata.exif) return false
  if (newSize && (size.width !== newSize.width || size.height !== newSize.height)) return false
  if (inputExt !== outputExt) return false

  const kB = 1000

  if (newSize) {
    if (newSize.height >= 1000) return imageBytes <= 200 * kB
    if (newSize.height >= 500) return imageBytes <= 100 * kB
  }

  return imageBytes <= 15 * kB
}

function buildSharp (options: {
  inputBuffer: Buffer
  animated: boolean
}) {
  const { inputBuffer, animated } = options

  return sharp(inputBuffer, { animated, autoOrient: true, limitInputPixels: MAX_INPUT_PIXELS })
}

function writeSharp (options: {
  sharpInstance: Sharp
  destination: string
}) {
  const { sharpInstance, destination } = options

  if (destination.endsWith('.jpg')) {
    return sharpInstance
      .jpeg({ quality: 85 }) // mozjpeg option seems to cause some issues to ffmpeg (probe difficulties), so prefer to not enable it
      .toFile(destination)
  }

  if (destination.endsWith('.png')) {
    return sharpInstance
      .png({ palette: true })
      .toFile(destination)
  }

  return sharpInstance.toFile(destination)
}
