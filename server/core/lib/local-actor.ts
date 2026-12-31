import { ActivityPubActorType, ActorImageType, ActorImageType_Type, FileStorage, FileStorageType } from '@peertube/peertube-models'
import { buildUUID, getLowercaseExtension } from '@peertube/peertube-node-utils'
import { convertSVGToPNG, InvalidImageError, processImage, processImagesOrCleanup } from '@server/helpers/image-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { removeCommonFileObjectStorage, storeCommonFile, withLocalCommonFile } from '@server/lib/object-storage/common-files.js'
import { ActorImageModel } from '@server/models/actor/actor-image.js'
import { ActorReservedModel } from '@server/models/actor/actor-reserved.js'
import { ActorModel } from '@server/models/actor/actor.js'
import { remove } from 'fs-extra/esm'
import { join } from 'path'
import { Transaction } from 'sequelize'
import { retryTransactionWrapper, runTransaction } from '../helpers/database-utils.js'
import { CONFIG } from '../initializers/config.js'
import { ACTOR_IMAGES_SIZE, MIMETYPES, WEBSERVER } from '../initializers/constants.js'
import { MAccountDefault, MActor, MActorImages, MChannelDefault } from '../types/models/index.js'
import { deleteActorImages, updateActorImages } from './activitypub/actors/index.js'
import { sendUpdateActor } from './activitypub/send/index.js'

const logger = createLogger()

export function buildActorInstance (type: ActivityPubActorType, url: string, preferredUsername: string) {
  return new ActorModel({
    type,
    url,
    preferredUsername,
    publicKey: null,
    privateKey: null,
    followersCount: 0,
    followingCount: 0,
    inboxUrl: url + '/inbox',
    outboxUrl: url + '/outbox',
    sharedInboxUrl: WEBSERVER.URL + '/inbox',
    followersUrl: url + '/followers',
    followingUrl: url + '/following'
  }) as MActor
}

export async function updateLocalActorImageFiles (options: {
  accountOrChannel: MAccountDefault | MChannelDefault
  imagePhysicalFile: { path: string }
  type: ActorImageType_Type
  sendActorUpdate: boolean

  // Convert SVG to PNG, before generating the image sizes
  allowSVG?: boolean // default false
}) {
  const { accountOrChannel, imagePhysicalFile, type, sendActorUpdate, allowSVG = false } = options

  let processedImages: ProcessedActorImage[]
  let pngPath: string

  try {
    let imagePath = imagePhysicalFile.path

    if (getLowercaseExtension(imagePath) === '.svg') {
      if (allowSVG !== true) throw new InvalidImageError('SVG files are not supported for this actor image')

      pngPath = join(CONFIG.STORAGE.TMP_DIR, buildUUID() + '.png')
      await convertSVGToPNG({ path: imagePath, destination: pngPath, minSize: getMaxActorImageSize(type) })

      imagePath = pngPath
    }

    // Uploads happen here, before the transaction is opened
    processedImages = await generateActorImageSizes(imagePath, type)
  } finally {
    await remove(imagePhysicalFile.path)
    if (pngPath) await remove(pngPath)
  }

  return saveLocalActorImages({ accountOrChannel, processedImages, type, sendActorUpdate })
}

export async function deleteLocalActorImageFile (accountOrChannel: MAccountDefault | MChannelDefault, type: ActorImageType_Type) {
  return retryTransactionWrapper(() => {
    return runTransaction(async t => {
      await reloadActorImages(accountOrChannel.Actor, type, t)

      const updatedActor = await deleteActorImages(accountOrChannel.Actor, type, t)
      await updatedActor.save({ transaction: t })

      await sendUpdateActor(accountOrChannel, t)

      return updatedActor.Avatars
    })
  })
}

export async function regenerateActorImageFiles (options: {
  accountOrChannel: MAccountDefault | MChannelDefault
  type: ActorImageType_Type
}) {
  const { accountOrChannel, type } = options

  if (accountOrChannel.Actor.isLocal() !== true) {
    throw new Error('Cannot regenerate actor image files for a remote actor')
  }

  const image = accountOrChannel.Actor.getMaxQualityImage(type)
  if (!image) return

  return withLocalCommonFile('avatars', image, async physicalFilePath => {
    // Keep the original image: it is still used by the actor until the new images are saved, that remove the old ones
    const processedImages = await generateActorImageSizes(physicalFilePath, type)

    return saveLocalActorImages({ accountOrChannel, processedImages, type, sendActorUpdate: true })
  })
}

// ---------------------------------------------------------------------------

export async function findAvailableLocalActorName (baseName: string, transaction?: Transaction) {
  let actor = await loadReservedActorName(baseName, transaction)
  if (!actor) return baseName

  for (let i = 1; i < 30; i++) {
    const name = `${baseName}-${i}`

    actor = await loadReservedActorName(name, transaction)
    if (!actor) return name
  }

  throw new Error('Cannot find available actor local name (too much iterations).')
}

export async function loadReservedActorName (baseName: string, transaction?: Transaction) {
  return await ActorModel.loadLocalByName(baseName, transaction) ?? await ActorReservedModel.loadByName(baseName, transaction)
}

// ---------------------------------------------------------------------------
// Private
// ---------------------------------------------------------------------------

type ProcessedActorImage = { imageName: string, imageSize: { width: number, height: number }, storage: FileStorageType }

function getMaxActorImageSize (type: ActorImageType_Type) {
  return {
    width: Math.max(...ACTOR_IMAGES_SIZE[type].map(s => s.width)),
    height: Math.max(...ACTOR_IMAGES_SIZE[type].map(s => s.height))
  }
}

function getActorImageExtension (path: string) {
  const extension = getLowercaseExtension(path)

  if (MIMETYPES.IMAGE.EXT_MIMETYPE[extension]) return extension

  return '.jpg'
}

async function generateActorImageSizes (path: string, type: ActorImageType_Type): Promise<ProcessedActorImage[]> {
  const extension = getActorImageExtension(path)
  const onObjectStorage = CONFIG.OBJECT_STORAGE.ENABLED

  const generated = await processImagesOrCleanup(ACTOR_IMAGES_SIZE[type].map(imageSize => {
    const imageName = buildUUID() + extension

    // Generate in tmp when the final destination is object storage
    const destination = join(onObjectStorage ? CONFIG.STORAGE.TMP_DIR : CONFIG.STORAGE.ACTOR_IMAGES_DIR, imageName)

    return {
      destination,
      process: async () => {
        await processImage({ path, destination, newSize: imageSize, keepOriginal: true })

        return { imageName, imageSize, destination }
      }
    }
  }))

  if (onObjectStorage) {
    // Upload only when all sizes have been generated, so an invalid image doesn't leave orphan objects
    try {
      await Promise.all(generated.map(({ imageName, destination }) => storeCommonFile('avatars', destination, imageName)))
    } finally {
      await Promise.all(generated.map(({ destination }) => remove(destination)))
    }
  }

  return generated.map(({ imageName, imageSize }) => ({
    imageName,
    imageSize,
    storage: onObjectStorage
      ? FileStorage.OBJECT_STORAGE
      : FileStorage.FILE_SYSTEM
  }))
}

async function saveLocalActorImages (options: {
  accountOrChannel: MAccountDefault | MChannelDefault
  processedImages: ProcessedActorImage[]
  type: ActorImageType_Type
  sendActorUpdate: boolean
}) {
  const { processedImages } = options

  try {
    return await saveLocalActorImagesInDB(options)
  } catch (err) {
    await Promise.all(processedImages.map(({ imageName, storage }) => {
      const promise = storage === FileStorage.OBJECT_STORAGE
        ? removeCommonFileObjectStorage('avatars', imageName)
        : remove(join(CONFIG.STORAGE.ACTOR_IMAGES_DIR, imageName))

      return promise.catch(removeErr => logger.error('Cannot remove generated actor image %s.', imageName, { err: removeErr }))
    }))

    throw err
  }
}

function saveLocalActorImagesInDB (options: {
  accountOrChannel: MAccountDefault | MChannelDefault
  processedImages: ProcessedActorImage[]
  type: ActorImageType_Type
  sendActorUpdate: boolean
}) {
  const { accountOrChannel, processedImages, type, sendActorUpdate } = options

  return retryTransactionWrapper(() =>
    runTransaction(async t => {
      const actorImagesInfo = processedImages.map(({ imageName, imageSize, storage }) => ({
        name: imageName,
        fileUrl: null,
        height: imageSize.height,
        width: imageSize.width,
        cached: false,
        storage
      }))

      await reloadActorImages(accountOrChannel.Actor, type, t)

      const updatedActor = await updateActorImages(accountOrChannel.Actor, type, actorImagesInfo, t)
      await updatedActor.save({ transaction: t })

      if (sendActorUpdate) {
        await sendUpdateActor(accountOrChannel, t)
      }

      return type === ActorImageType.AVATAR
        ? updatedActor.Avatars
        : updatedActor.Banners
    })
  )
}

async function reloadActorImages (actor: MActorImages, type: ActorImageType_Type, transaction: Transaction) {
  const images = await ActorImageModel.listByActor(actor, type, transaction)

  if (type === ActorImageType.AVATAR) actor.Avatars = images
  else actor.Banners = images
}
