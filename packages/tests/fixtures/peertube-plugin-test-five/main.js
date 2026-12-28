async function register ({
  getRouter
}) {
  const router = getRouter()
  router.get('/ping', (req, res) => res.json({ message: 'pong' }))

  router.get('/is-authenticated', (req, res) => res.json({ isAuthenticated: res.locals.authenticated }))

  router.post('/form/post/mirror', (req, res) => {
    res.json(req.body)
  })

  router.post('/form/post/mirror-raw-body', (req, res) => {
    res.json(JSON.parse(req.rawBody))
  })

  router.get('/wildcard/*path', (req, res) => {
    res.json({ path: req.params.path })
  })

  router.get(/^\/proxy\/(.*)$/, (req, res) => {
    res.json({ url: req.params[0] })
  })

  router.get('/update-query', (req, res) => {
    req.query.added = 'value'

    res.json({ query: req.query })
  })

  router.get('/default-body', (req, res) => {
    res.json({ body: req.body })
  })

  // Same check as body-parser 1.x, that can be embedded by plugins
  router.post('/already-parsed-body', (req, res) => {
    res.json({ alreadyParsed: req._body === true })
  })

  router.get('/async-error', async () => {
    throw new Error('async plugin error')
  })

  router.get('/invalid-error-status', () => {
    throw Object.assign(new Error('plugin error'), { status: 'invalid' })
  })
}

async function unregister () {
  return
}

module.exports = {
  register,
  unregister
}

// ###########################################################################
