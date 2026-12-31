import {
  AutomaticTagPolicyType,
  AutomaticTagsModeration,
  BuildObjectAutomaticTagsPayload,
  CommentAutomaticTagsTrigger,
  VideoAutomaticTagsTrigger
} from '@peertube/peertube-models'
import { afterCommitIfTransaction, retryTransactionWrapper, runTransaction } from '@server/helpers/database-utils.js'
import { createLogger } from '@server/helpers/logger.js'
import { JOB_TTL } from '@server/initializers/constants.js'
import { getServerAccount } from '@server/models/application/application.js'
import { AccountAutomaticTagPolicyModel } from '@server/models/automatic-tag/account-automatic-tag-policy.js'
import { AutomaticTagModel } from '@server/models/automatic-tag/automatic-tag.js'
import { CommentAutomaticTagModel } from '@server/models/automatic-tag/comment-automatic-tag.js'
import { VideoAutomaticTagModel } from '@server/models/automatic-tag/video-automatic-tag.js'
import {
  MAccountId,
  MCommentAutomaticTagWithTag,
  MCommentId,
  MCommentVideo,
  MVideo,
  MVideoAutomaticTagWithTag,
  MVideoId
} from '@server/types/models/index.js'
import { ModelStatic, Op, Transaction } from 'sequelize'
import { acquireDistributedLock } from '../distributed-lock.js'
import { CreateJobOptions, CreateJobTypeAndPayload, JobQueue } from '../job-queue/job-queue.js'
import { AutomaticTagger } from './automatic-tagger.js'

const logger = createLogger('automatic-tags')

export async function saveCommentAutomaticTags (options: {
  comment: MCommentId
  automaticTagsByAccount: Record<number, string[]>
}) {
  const { comment, automaticTagsByAccount } = options

  const accountIds = Object.keys(automaticTagsByAccount).map(id => Number(id))
  if (accountIds.length === 0) return

  await saveAutomaticTags({
    model: CommentAutomaticTagModel,
    object: { commentId: comment.id },
    existing: await CommentAutomaticTagModel.listByAccountIdsAndCommentId({ commentId: comment.id, accountIds }),
    automaticTagsByAccount
  })
}

export async function saveVideoAutomaticTags (options: {
  video: MVideoId
  automaticTagsByAccount: Record<number, string[]>
}) {
  const { video, automaticTagsByAccount } = options

  const accountIds = Object.keys(automaticTagsByAccount).map(id => Number(id))
  if (accountIds.length === 0) return

  await retryTransactionWrapper(() => {
    return runTransaction(async transaction => {
      await saveAutomaticTags({
        model: VideoAutomaticTagModel,
        object: { videoId: video.id },
        existing: await VideoAutomaticTagModel.listByAccountIdsAndVideoId({ videoId: video.id, accountIds, transaction }),
        automaticTagsByAccount,
        transaction
      })
    })
  })
}

// Keep the automatic tags that already exist, because they may have been reviewed
async function saveAutomaticTags (options: {
  model: ModelStatic<CommentAutomaticTagModel | VideoAutomaticTagModel>
  object: { commentId: number } | { videoId: number }
  existing: (MCommentAutomaticTagWithTag | MVideoAutomaticTagWithTag)[]
  automaticTagsByAccount: Record<number, string[]>
  transaction?: Transaction
}) {
  const { model, object, existing, automaticTagsByAccount, transaction } = options

  const buildKey = (accountId: number, name: string) => `${accountId}:${name}`

  const wanted = Object.entries(automaticTagsByAccount)
    .flatMap(([ accountId, names ]) => names.map(name => ({ accountId: Number(accountId), name })))

  const wantedKeys = new Set(wanted.map(t => buildKey(t.accountId, t.name)))
  const existingKeys = new Set(existing.map(t => buildKey(t.accountId, t.AutomaticTag.name)))

  const toDelete = existing.filter(t => !wantedKeys.has(buildKey(t.accountId, t.AutomaticTag.name)))
  if (toDelete.length !== 0) {
    await model.destroy({
      where: { ...object, [Op.or]: toDelete.map(({ accountId, automaticTagId }) => ({ accountId, automaticTagId })) },
      transaction
    })
  }

  const toCreate = wanted.filter(t => !existingKeys.has(buildKey(t.accountId, t.name)))
  if (toCreate.length === 0) return

  const tags = await AutomaticTagModel.findOrCreateMultiple({ tags: toCreate.map(t => t.name), transaction })
  const tagIds = new Map(tags.map(t => [ t.name, t.id ]))

  await model.bulkCreate(
    toCreate.map(({ accountId, name }) => ({ ...object, accountId, automaticTagId: tagIds.get(name) })),
    { ignoreDuplicates: true, transaction }
  )
}

// ---------------------------------------------------------------------------

export async function setAccountAutomaticTagsPolicy (options: {
  account: MAccountId
  tags: string[]
  policy: AutomaticTagPolicyType
  transaction?: Transaction
}) {
  const { account, policy, tags, transaction } = options

  await AccountAutomaticTagPolicyModel.deleteOfAccount({ account, policy, transaction })

  const automaticTags = await AutomaticTagModel.findOrCreateMultiple({ tags, transaction })

  await AccountAutomaticTagPolicyModel.bulkCreate(
    automaticTags.map(({ id }) => ({ policy, accountId: account.id, automaticTagId: id })),
    { transaction }
  )
}

export async function createRebuildAutomaticTagsJob (options: {
  accountId: number
}) {
  const { accountId } = options

  return JobQueue.Instance.createJob({
    type: 'build-automatic-tags',
    payload: {
      accountId,
      ofComments: true,
      ofVideos: (await getServerAccount()).id === accountId
    },
    deduplicationId: `build-automatic-tags:${accountId}`
  })
}

// ---------------------------------------------------------------------------
// Automatic tags are built by the `build-object-automatic-tags` job so plugin auto taggers never run inside a
// transaction and are allowed to take a long time (they may analyze the video files or call an external service)
// ---------------------------------------------------------------------------

// Run it under `runUnderObjectAutomaticTagsLock`
export async function buildAndSaveVideoAutomaticTags (options: {
  video: Pick<MVideo, 'id' | 'name' | 'description'>
  trigger: VideoAutomaticTagsTrigger
}) {
  const { video, trigger } = options

  const automaticTagsByAccount = await new AutomaticTagger().buildVideoAutomaticTags({
    serverAccount: await getServerAccount(),
    video,
    trigger
  })

  await saveVideoAutomaticTags({ video, automaticTagsByAccount })

  return automaticTagsByAccount
}

export async function buildAndSaveCommentAutomaticTags (options: {
  comment: MCommentVideo
  trigger: CommentAutomaticTagsTrigger
  ofServerAccount?: boolean // default true
  ofOwnerAccount?: boolean // default true
}) {
  const { comment, trigger, ofServerAccount = true, ofOwnerAccount = true } = options

  const automaticTagsByAccount = await new AutomaticTagger().buildCommentsAutomaticTags({
    serverAccount: ofServerAccount
      ? await getServerAccount()
      : null,
    ownerAccount: ofOwnerAccount
      ? comment.Video.VideoChannel.Account
      : null,
    comment,
    trigger
  })

  await saveCommentAutomaticTags({ comment, automaticTagsByAccount })

  return automaticTagsByAccount
}

export async function runUnderObjectAutomaticTagsLock<T> (
  options: Pick<BuildObjectAutomaticTagsPayload, 'objectType' | 'objectId'>,
  fn: () => Promise<T>
) {
  const release = await acquireDistributedLock(`${options.objectType}-automatic-tags-${options.objectId}`, {
    timeoutMs: JOB_TTL['build-object-automatic-tags']
  })

  try {
    return await fn()
  } finally {
    await release()
  }
}

// ---------------------------------------------------------------------------

export function createVideoAutomaticTagsJob (options: Parameters<typeof createAwaitableVideoAutomaticTagsJob>[0]) {
  void createAwaitableVideoAutomaticTagsJob(options)
}

// Same, but resolves when the job has been added to the queue
// Never resolves if the transaction is rolled back
export function createAwaitableVideoAutomaticTagsJob (options: {
  video: MVideoId
  moderation: AutomaticTagsModeration
  trigger: VideoAutomaticTagsTrigger
  federate?: boolean // default false
  transaction?: Transaction
}) {
  const { video, moderation, trigger, federate = false, transaction } = options

  return createBuildObjectAutomaticTagsJob({
    payload: { objectType: 'video', objectId: video.id, moderation, notify: null, trigger, federate },
    transaction
  })
}

export async function waitForVideoAutomaticTagsJob (options: {
  video: MVideoId
  trigger: VideoAutomaticTagsTrigger
  timeoutMs: number
}) {
  const { video, trigger, timeoutMs } = options

  try {
    await JobQueue.Instance.waitForDeduplicatedJob({
      type: 'build-object-automatic-tags',
      deduplicationId: buildAutomaticTagsJobDeduplication({ objectType: 'video', objectId: video.id, trigger }).deduplicationId,
      timeoutMs
    })
  } catch (err) {
    logger.debug('Stop waiting for automatic tags job of video %d.', video.id, { err })
  }
}

// Same job, but returned instead of created so the caller can insert it in a job flow
// We can't use a deduplicated job in a job flow
export function buildNonDuplicatedVideoAutomaticTagsJob (options: {
  video: MVideoId
  moderation: AutomaticTagsModeration
  trigger: VideoAutomaticTagsTrigger
}): CreateJobTypeAndPayload & CreateJobOptions {
  const { video, moderation, trigger } = options

  return {
    type: 'build-object-automatic-tags',
    payload: { objectType: 'video', objectId: video.id, moderation, notify: null, trigger }
  }
}

export function createCommentAutomaticTagsJob (options: {
  comment: MCommentId
  moderation: AutomaticTagsModeration
  notify: boolean
  transaction?: Transaction
}) {
  const { comment, moderation, notify, transaction } = options

  void createBuildObjectAutomaticTagsJob({
    payload: { objectType: 'comment', objectId: comment.id, moderation, notify },
    transaction
  })
}

// The promise resolves when the job has been added to the queue (or failed to be added), after the commit of the transaction
// It never rejects
function createBuildObjectAutomaticTagsJob (options: {
  payload: BuildObjectAutomaticTagsPayload
  transaction?: Transaction
}) {
  const { payload, transaction } = options

  return new Promise<void>(res => {
    afterCommitIfTransaction(transaction, () => {
      Promise.resolve()
        .then(() => {
          return JobQueue.Instance.createJob({
            type: 'build-object-automatic-tags',
            payload,

            ...buildAutomaticTagsJobDeduplication(payload)
          })
        })
        .catch(err => logger.error('Cannot create build object automatic tags job.', { err, payload }))
        .finally(() => res())
    })
  })
}

function buildAutomaticTagsJobDeduplication (options: Pick<BuildObjectAutomaticTagsPayload, 'objectType' | 'objectId' | 'trigger'>) {
  const suffix = options.trigger
    ? `-${options.trigger}`
    : ''

  return {
    deduplicationId: `build-object-automatic-tags-${options.objectType}-${options.objectId}${suffix}`,
    deduplicationKeepLastIfActive: true
  }
}
