import { ThumbnailAspectRatio } from '@peertube/peertube-models'
import { maxBy } from './array.js'

export function findAppropriateThumbnail<T extends { width: number, aspectRatio: ThumbnailAspectRatio }> (
  images: T[],
  wantedWidth: number,
  ratio: ThumbnailAspectRatio
) {
  if (!images) return null

  return findAppropriateImage(
    images.filter(img => img.aspectRatio === ratio),
    wantedWidth
  )
}

export function findAppropriateImage<T extends { width: number }> (images: T[], wantedWidth: number) {
  if (!wantedWidth) throw new Error('Invalid width to find appropriate image')
  if (!images || images.length === 0) return undefined

  let candidate: T

  for (const img of images) {
    if (img.width >= wantedWidth && (!candidate || img.width < candidate.width)) {
      candidate = img
    }
  }

  return candidate || maxBy(images, 'width')
}

export function guessAspectRatio (width: number, height: number): ThumbnailAspectRatio {
  const ratio = width / height

  if (ratio >= 1.77) return '16:9'
  if (ratio >= 1.6) return '16:10'
  if (ratio >= 1.33) return '4:3'
  if (ratio >= 1.25) return '5:4'

  return '1:1'
}

// ---------------------------------------------------------------------------

// Crop 16:10, 1.85:1..., keep the whole image otherwise (3:2, 4:3, 21:9...)
const MAX_CROPPED_RATIO = 0.12

// How an image is resized to fit a destination size ("cover": crop, "contain": keep the whole image with dark black bars)
export function getImageResizeFit (options: {
  source: { width: number, height: number }
  dest: { width: number, height: number }
  // Returns "contain" when its aspect ratio is too different from the destination one
  avoidCrop: boolean
}): 'cover' | 'contain' {
  const { source, dest, avoidCrop } = options

  if (isImageOrientationChanged(source, dest)) return 'contain'
  if (avoidCrop && getImageCroppedRatio(source, dest) > MAX_CROPPED_RATIO) return 'contain'

  return 'cover'
}

// Portrait (or square) source to landscape destination, or the opposite
function isImageOrientationChanged (source: { width: number, height: number }, dest: { width: number, height: number }) {
  const sourceIsPortraitOrSquare = source.width <= source.height
  const destIsPortraitOrSquare = dest.width <= dest.height

  return sourceIsPortraitOrSquare !== destIsPortraitOrSquare
}

// Part of the source image (width or height) that would be removed by a "cover" resize
// For example 0.25 for a 4:3 image resized to 16:9, 0.1 for a 16:10 image resized to 16:9
function getImageCroppedRatio (source: { width: number, height: number }, dest: { width: number, height: number }) {
  const sourceRatio = source.width / source.height
  const destRatio = dest.width / dest.height

  return 1 - Math.min(sourceRatio, destRatio) / Math.max(sourceRatio, destRatio)
}
