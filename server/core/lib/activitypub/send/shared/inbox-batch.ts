type BatchItem<T> = {
  item: T
  bytes: number
}

/**
 * Group items (activities, video statistics...) so an inbox receives several of them in a single request
 *
 * Inboxes can receive different items: an inbox only receives the items that were added for it
 */
export class InboxBatch<T> {
  private readonly batchItems: BatchItem<T>[] = []
  private readonly indexesPerInbox = new Map<string, number[]>()

  constructor (
    private readonly options: {
      maxItems: number
      maxBytes: number

      // What is really sent for this item, to respect `maxBytes`. Default to the item
      getContent?: (item: T) => unknown

      // Items that don't have the same key are never in the same request
      getSplitKey?: (item: T) => string | number
    }
  ) {
  }

  add (item: T, uris: string[]) {
    if (uris.length === 0) return

    const content = this.options.getContent?.(item) ?? item

    const index = this.batchItems.length
    this.batchItems.push({ item, bytes: Buffer.byteLength(JSON.stringify(content)) })

    for (const uri of new Set(uris)) {
      const indexes = this.indexesPerInbox.get(uri)

      if (indexes) indexes.push(index)
      else this.indexesPerInbox.set(uri, [ index ])
    }
  }

  get size () {
    return this.batchItems.length
  }

  buildGroups (): { uris: string[], items: T[] }[] {
    const urisPerIndexes = new Map<string, { indexes: number[], uris: string[] }>()

    for (const [ uri, allIndexes ] of this.indexesPerInbox) {
      for (const indexes of this.splitByKey(allIndexes)) {
        const key = indexes.join(',')
        const existing = urisPerIndexes.get(key)

        if (existing) existing.uris.push(uri)
        else urisPerIndexes.set(key, { indexes, uris: [ uri ] })
      }
    }

    return Array.from(urisPerIndexes.values())
      .flatMap(({ indexes, uris }) => {
        return this.splitByRequestLimits(indexes.map(i => this.batchItems[i]))
          .map(batchItems => ({ uris, items: batchItems.map(b => b.item) }))
      })
  }

  private splitByKey (indexes: number[]) {
    const { getSplitKey } = this.options
    if (!getSplitKey) return [ indexes ]

    const indexesPerKey = new Map<string | number, number[]>()

    for (const index of indexes) {
      const key = getSplitKey(this.batchItems[index].item)
      const existing = indexesPerKey.get(key)

      if (existing) existing.push(index)
      else indexesPerKey.set(key, [ index ])
    }

    return Array.from(indexesPerKey.values())
  }

  private splitByRequestLimits (batchItems: BatchItem<T>[]) {
    const chunks: BatchItem<T>[][] = []

    let current: BatchItem<T>[] = []
    let currentBytes = 0

    for (const batchItem of batchItems) {
      const isFull = current.length >= this.options.maxItems || currentBytes + batchItem.bytes > this.options.maxBytes

      if (isFull && current.length !== 0) {
        chunks.push(current)
        current = []
        currentBytes = 0
      }

      current.push(batchItem)
      currentBytes += batchItem.bytes
    }

    if (current.length !== 0) chunks.push(current)

    return chunks
  }
}
