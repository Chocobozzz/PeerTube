import { wait } from '@peertube/peertube-core-utils'
import { sequelizeTypescript } from '@server/initializers/database.js'
import { ModelStatic, Model as SequelizeModel, Transaction, TransactionOptions } from 'sequelize'
import { Model } from 'sequelize-typescript'
import { addAfterCommitCallback, runSequelizeTransaction } from './database-transaction.js'
import { createLogger } from './logger.js'

const logger = createLogger()

export type RetryTransactionWrapperOptions = {
  // Also retry when the transaction failed because of a unique constraint violation
  retryUniqueConstraintViolation?: boolean // default false
}

const RETRY_BASE_DELAY_MS = 50
const RETRY_MAX_DELAY_MS = 1000

export async function retryTransactionWrapper<T> (
  functionToRetry: () => Promise<T>,
  options: RetryTransactionWrapperOptions = {}
): Promise<T> {
  const maxAttempts = 5
  let attempts = 0

  while (true) {
    try {
      return await functionToRetry()
    } catch (err) {
      attempts++

      const willRetry = attempts < maxAttempts && (
        err?.name === 'SequelizeDatabaseError' ||
        (options?.retryUniqueConstraintViolation === true && err?.name === 'SequelizeUniqueConstraintError')
      )

      logger.debug('Maybe retrying the transaction function.', { willRetry, err, tags: [ 'sql', 'retry' ] })

      if (!willRetry) {
        // The error is rethrown so the caller logs it at the level it deems appropriate.
        // Only warn if we actually burned our retries, since in that case the caller has no way to know
        const level = attempts > 1
          ? 'warn'
          : 'debug'

        logger.log(level, `Cannot execute function with many retries.`, { err, attempts, stack: err?.stack })

        throw err
      }

      await wait(getRetryDelayMs(attempts))
    }
  }
}

// Random delay so we don't collide concurrent serializations
// Always wait at least half of the max delay: the conflict persists until the other transaction ends, and its commit can be slow
function getRetryDelayMs (attempts: number) {
  const maxDelay = Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** (attempts - 1))

  return Math.floor(maxDelay / 2 + Math.random() * maxDelay / 2)
}

export function runTransaction<T> (fn: (t: Transaction) => PromiseLike<T>): Promise<T>
export function runTransaction<T> (options: TransactionOptions, fn: (t: Transaction) => PromiseLike<T>): Promise<T>
export function runTransaction<T> (
  optionsOrFn: TransactionOptions | ((t: Transaction) => PromiseLike<T>),
  fn?: (t: Transaction) => PromiseLike<T>
): Promise<T> {
  if (typeof optionsOrFn === 'function') return runSequelizeTransaction(sequelizeTypescript, {}, optionsOrFn)

  return runSequelizeTransaction(sequelizeTypescript, optionsOrFn, fn)
}

export function saveInTransactionWithRetries<T extends Pick<Model, 'save'>> (
  model: T,
  isolationLevel: Transaction.ISOLATION_LEVELS = Transaction.ISOLATION_LEVELS.SERIALIZABLE
) {
  return retryTransactionWrapper(() => {
    return runTransaction({ isolationLevel }, async transaction => {
      await model.save({ transaction })
    })
  })
}

export function deleteInTransactionWithRetries<T extends Pick<Model, 'destroy'>> (model: T) {
  return retryTransactionWrapper(() => {
    return runTransaction(async transaction => {
      await model.destroy({ transaction })
    })
  })
}

// ---------------------------------------------------------------------------

export function resetSequelizeInstance<T> (instance: Model<T>) {
  return instance.reload()
}

export function filterNonExistingModels<T extends { hasSameUniqueKeysThan(other: T): boolean }> (
  fromDatabase: T[],
  newModels: T[]
) {
  return fromDatabase.filter(f => !newModels.find(newModel => newModel.hasSameUniqueKeysThan(f)))
}

export async function deleteAllModels<T extends Pick<Model, 'destroy'>> (models: T[], transaction: Transaction) {
  for (const model of models) {
    await model.destroy({ transaction })
  }
}

// ---------------------------------------------------------------------------

// `pg` module deprecates concurrent queries on a single transaction connection
export async function runQueryTasks<T extends (() => Promise<unknown>)[]> (
  transaction: Transaction | undefined,
  tasks: [...T]
): Promise<{ [K in keyof T]: T[K] extends () => Promise<infer R> ? R : never }> {
  if (!transaction) return Promise.all(tasks.map(task => task())) as any

  const results: unknown[] = []

  for (const task of tasks) {
    results.push(await task())
  }

  return results as any
}

// Prevent concurrent queries that leads to `pg` deprecation notice, see above
export async function setBelongsToManyRows (options: {
  throughModel: ModelStatic<SequelizeModel>
  sourceKey: string
  sourceId: number
  targetKey: string
  targetIds: number[]
  transaction?: Transaction
}) {
  const { throughModel, sourceKey, sourceId, targetKey, targetIds, transaction } = options

  const currentRows = await throughModel.findAll({
    attributes: [ targetKey ],
    where: { [sourceKey]: sourceId },
    raw: true,
    transaction
  })

  const currentIds = new Set<number>(currentRows.map(r => r[targetKey]))
  const newIds = new Set(targetIds)

  const toRemove = Array.from(currentIds).filter(id => !newIds.has(id))
  if (toRemove.length !== 0) {
    await throughModel.destroy({ where: { [sourceKey]: sourceId, [targetKey]: toRemove }, transaction })
  }

  const toAdd = Array.from(newIds).filter(id => !currentIds.has(id))
  if (toAdd.length !== 0) {
    await throughModel.bulkCreate(toAdd.map(id => ({ [sourceKey]: sourceId, [targetKey]: id })), { transaction })
  }
}

// ---------------------------------------------------------------------------

export function runInReadCommittedTransaction<T> (fn: (t: Transaction) => Promise<T>) {
  const options = { isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }

  return runTransaction(options, t => fn(t))
}

export function afterCommitIfTransaction (t: Transaction, fn: Function) {
  if (t) return addAfterCommitCallback(t, () => fn())

  return fn()
}
