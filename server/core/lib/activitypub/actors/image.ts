import { ActorImageType, ActorImageType_Type, FileStorage, type FileStorageType } from '@peertube/peertube-models'
import { createLogger } from '@server/helpers/logger.js'
import { ActorImageModel } from '@server/models/actor/actor-image.js'
import { bulkSaveInstances } from '@server/models/shared/index.js'
import { MActorImage, MActorImages } from '@server/types/models/index.js'
import { Transaction } from 'sequelize'

const logger = createLogger()

type ImageInfo = {
  name: string
  fileUrl: string
  height: number
  width: number
  cached?: boolean

  // Only meaningful for local images
  storage?: FileStorageType
}

async function updateActorImages (actor: MActorImages, type: ActorImageType_Type, imagesInfo: ImageInfo[], t: Transaction) {
  const getAvatarsOrBanners = () => {
    const result = type === ActorImageType.AVATAR
      ? actor.Avatars
      : actor.Banners

    return result || []
  }

  if (imagesInfo.length === 0) {
    await deleteActorImages(actor, type, t)
  }

  const newWidths = new Set(imagesInfo.map(i => i.width).filter(w => !!w))

  // Cleanup old images that did not have a width, or whose size is not sent anymore
  for (const oldImageModel of getAvatarsOrBanners()) {
    if (oldImageModel.width && newWidths.has(oldImageModel.width)) continue

    await safeDeleteActorImage(actor, oldImageModel, type, t)
  }

  const toInsert: MActorImage[] = []

  // Only one image per width: keep the last one
  const lastByWidth = new Map(imagesInfo.map(i => [ i.width, i ]))

  for (const imageInfo of imagesInfo) {
    if (imageInfo.width && lastByWidth.get(imageInfo.width) !== imageInfo) continue

    const oldImageModel = getAvatarsOrBanners().find(i => imageInfo.width && i.width === imageInfo.width)

    if (oldImageModel) {
      // Don't update the avatar if the file URL did not change
      if (imageInfo.fileUrl && oldImageModel.fileUrl === imageInfo.fileUrl) {
        continue
      }

      await safeDeleteActorImage(actor, oldImageModel, type, t)
    }

    toInsert.push(
      new ActorImageModel({
        filename: imageInfo.name,
        cached: imageInfo.cached ?? false,
        storage: imageInfo.storage ?? FileStorage.FILE_SYSTEM,
        fileUrl: imageInfo.fileUrl,
        height: imageInfo.height,
        width: imageInfo.width,
        type,
        actorId: actor.id
      })
    )
  }

  await bulkSaveInstances({ model: ActorImageModel, instances: toInsert, transaction: t })

  for (const image of toInsert) {
    addActorImage(actor, type, image)
  }

  return actor
}

async function deleteActorImages (actor: MActorImages, type: ActorImageType_Type, t: Transaction) {
  try {
    const association = buildAssociationName(type)

    for (const image of actor[association]) {
      await image.destroy({ transaction: t })
    }

    actor[association] = []
  } catch (err) {
    logger.error('Cannot remove old image of actor %s.', actor.url, { err })
  }

  return actor
}

async function safeDeleteActorImage (actor: MActorImages, toDelete: MActorImage, type: ActorImageType_Type, t: Transaction) {
  try {
    await toDelete.destroy({ transaction: t })

    const association = buildAssociationName(type)
    actor[association] = actor[association].filter(image => image.id !== toDelete.id)
  } catch (err) {
    logger.error('Cannot remove old actor image of actor %s.', actor.url, { err })
  }
}

// ---------------------------------------------------------------------------

export {
  deleteActorImages,
  updateActorImages,
  type ImageInfo
}

// ---------------------------------------------------------------------------

function addActorImage (actor: MActorImages, type: ActorImageType_Type, imageModel: MActorImage) {
  const association = buildAssociationName(type)
  if (!actor[association]) actor[association] = []

  actor[association].push(imageModel)
}

function buildAssociationName (type: ActorImageType_Type) {
  return type === ActorImageType.AVATAR
    ? 'Avatars'
    : 'Banners'
}
