import { createPrivateAndPublicKeys } from '@server/helpers/peertube-crypto.js'
import { ActorModel } from '@server/models/actor/actor.js'
import { MActor } from '@server/types/models/index.js'

export async function generateAndSaveActorKeys<T extends MActor> (actor: T) {
  const { publicKey, privateKey } = await createPrivateAndPublicKeys()

  actor.publicKey = publicKey
  actor.privateKey = privateKey

  return actor.save()
}

export async function ensureLocalActorKeys<T extends MActor> (actor: T) {
  if (!actor.isLocal() || (actor.publicKey && actor.privateKey)) return actor

  const { publicKey, privateKey } = await createPrivateAndPublicKeys()

  await ActorModel.unscoped().update({ publicKey, privateKey }, { where: { id: actor.id, privateKey: null } })

  const fromDB = await ActorModel.unscoped().findByPk(actor.id, { attributes: [ 'publicKey', 'privateKey' ] })
  if (!fromDB) throw new Error(`Cannot generate keys of actor ${actor.url} that does not exist anymore`)

  actor.publicKey = fromDB.publicKey
  actor.privateKey = fromDB.privateKey

  return actor
}
