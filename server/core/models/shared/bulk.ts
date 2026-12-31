import { Model, ModelStatic, Transaction } from 'sequelize'
import { trackInstanceSavedInTransaction } from '../../helpers/database-transaction.js'

export async function bulkSaveInstances<T extends Model> (options: {
  model: ModelStatic<T>
  instances: Pick<T, 'validate' | 'set' | 'changed' | 'dataValues' | 'isNewRecord'>[]
  transaction?: Transaction
}) {
  const { model, instances, transaction } = options
  if (instances.length === 0) return

  // `bulkCreate` can also validate models, but it throws another error than `save()`
  await Promise.all(instances.map(i => i.validate()))

  // Restore instances if the transaction is rolled back, like `save()`
  for (const instance of instances) {
    trackInstanceSavedInTransaction(instance as T, transaction)
  }

  const rows = await model.bulkCreate(instances.map(i => ({ ...i.dataValues })), { returning: true, transaction })

  for (const [ index, instance ] of instances.entries()) {
    instance.set(rows[index].dataValues, { raw: true })
    instance.isNewRecord = false

    const changed = instance.changed()
    if (changed) changed.forEach(key => instance.changed(key as any, false))
  }
}

// Same as calling `findOrCreate()`  but only insert the missing rows, with a single query
export async function findOrCreateMultiple<T extends Model> (options: {
  model: ModelStatic<T>
  uniqueColumn: string
  values: string[]
  transaction?: Transaction
}): Promise<T[]> {
  const { model, uniqueColumn, transaction } = options

  // Prevent deletion but doesn't block other transactions
  const lock = transaction
    ? Transaction.LOCK.KEY_SHARE
    : undefined

  const values = Array.from(new Set(options.values))
  const rows = new Map<string, T>()

  const loadRows = async (toLoad: string[]) => {
    if (toLoad.length === 0) return

    for (const row of await model.findAll({ where: { [uniqueColumn]: toLoad } as any, transaction, lock })) {
      rows.set(row.dataValues[uniqueColumn], row)
    }
  }

  await loadRows(values)

  // Always insert in the same order to prevent deadlocks with concurrent inserts
  const missing = values.filter(v => !rows.has(v)).sort()

  // Another process may insert the same values
  await model.bulkCreate(missing.map(v => ({ [uniqueColumn]: v }) as any), { validate: true, ignoreDuplicates: true, transaction })
  await loadRows(missing)

  return values.map(v => rows.get(v))
}
