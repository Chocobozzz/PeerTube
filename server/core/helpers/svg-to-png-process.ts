// Main process blocks SVG loader, so we must create a dedicated process to convert SVGs
// Arguments: <destination> <min width> <min height> <max pixels>
import sharp from 'sharp'

// sharp limit
const MAX_DENSITY = 100_000

run()
  .catch(err => {
    process.stderr.write(err?.message || String(err))
    process.exitCode = 1
  })

async function run () {
  const [ destination, widthArg, heightArg, maxPixelsArg ] = process.argv.slice(2)

  const minWidth = parseInt(widthArg, 10)
  const minHeight = parseInt(heightArg, 10)
  const maxPixels = parseInt(maxPixelsArg, 10)

  if (!destination || !minWidth || !minHeight || !maxPixels) throw new Error('Invalid arguments')

  sharp.block({ operation: [ 'VipsForeignLoad' ] })
  sharp.unblock({ operation: [ 'VipsForeignLoadSvg' ] })
  sharp.cache(false)
  sharp.concurrency(1)

  const input = await readStdin()

  const { width, height, format } = await sharp(input, { limitInputPixels: false }).metadata()
  if (format !== 'svg') throw new Error('Input is not an SVG image')
  if (!width || !height) throw new Error('Cannot get SVG image size')

  // Render the SVG large enough to cover the requested size
  const scale = Math.max(minWidth / width, minHeight / height)
  const density = Math.min(Math.max(72 * scale, 1), MAX_DENSITY)

  await sharp(input, { density, limitInputPixels: maxPixels })
    .png()
    .toFile(destination)
}

async function readStdin () {
  const chunks: Buffer[] = []

  for await (const chunk of process.stdin) {
    chunks.push(chunk)
  }

  return Buffer.concat(chunks)
}
