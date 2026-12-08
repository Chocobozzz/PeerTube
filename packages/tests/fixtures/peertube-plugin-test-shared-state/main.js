async function register ({
  getRouter,
  sharedStateManager
}) {
  const received = []

  sharedStateManager.onBroadcast('test', payload => {
    received.push(payload)
  })

  const router = getRouter()

  function handle (path, fn) {
    router.post(path, async (req, res) => {
      try {
        res.json(await fn(req.body))
      } catch (err) {
        res.status(400).json({ error: err.message })
      }
    })
  }

  handle('/get', async ({ key }) => ({ value: await sharedStateManager.get(key) }))

  handle('/set', async ({ key, value, valueSize, ttl }) => {
    await sharedStateManager.set(key, valueSize ? 'a'.repeat(valueSize) : value, { ttl })

    return {}
  })

  handle('/delete', async ({ key }) => {
    await sharedStateManager.delete(key)

    return {}
  })

  handle('/lock', async ({ key, duration, timeout, fail }) => {
    const startedAt = Date.now()

    const finishedAt = await sharedStateManager.withLock(key, async () => {
      await new Promise(res => setTimeout(res, duration))

      if (fail) throw new Error('Function holding the lock failed')

      return Date.now()
    }, { timeout })

    return { startedAt, finishedAt }
  })

  handle('/broadcast', async ({ channel, payload, includeSelf }) => {
    await sharedStateManager.broadcast(channel, payload, { includeSelf })

    return {}
  })

  router.get('/received', (req, res) => res.json({ received }))
}

async function unregister () {
  return
}

module.exports = {
  register,
  unregister
}
