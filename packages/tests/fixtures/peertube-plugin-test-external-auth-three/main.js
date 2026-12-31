async function register ({
  registerExternalAuth,
  peertubeHelpers
}) {
  {
    const result = registerExternalAuth({
      authName: 'external-auth-7',
      authDisplayName: () => 'External Auth 7',
      onAuthRequest: (req, res) => {
        result.userAuthenticated({
          req,
          res,
          username: 'cid',
          email: 'cid@example.com',
          displayName: 'Cid Marquez'
        })
      },
      onLogout: (user, req) => {
        return 'https://example.com/redirectUrl'
      }
    })
  }

  {
    const result = registerExternalAuth({
      authName: 'external-auth-8',
      authDisplayName: () => 'External Auth 8',
      onAuthRequest: (req, res) => {
        result.userAuthenticated({
          req,
          res,
          username: 'cid',
          email: 'cid@example.com',
          displayName: 'Cid Marquez'
        })
      },
      onLogout: (user, req) => {
        return 'https://example.com/redirectUrl' +
          '?access_token=' + req.headers['authorization'].split(' ')[1] +
          '&session_id=' + req.cookies['session_id']
      }
    })
  }

  const result = registerExternalAuth({
    authName: 'external-auth-9',
    authDisplayName: () => 'External Auth 9',
    onAuthRequest: (req, res) => {
      result.userAuthenticated({
        req,
        res,
        username: 'cid',
        email: 'cid@example.com',
        displayName: 'Cid Marquez',
        externalRedirectUri: 'https://external.com/some/redirect/path'
      })
    },
    onLogout: (user, req) => {
      return 'https://example.com/redirectUrl'
    }
  })

  registerExternalAuth({
    authName: 'external-auth-sync-error',
    authDisplayName: () => 'External Auth sync error',
    onAuthRequest: (req, res) => {
      // Express 4 syntax, that throws with express 5
      res.redirect('https://example.com/auth', 302)
    }
  })

  registerExternalAuth({
    authName: 'external-auth-async-error',
    authDisplayName: () => 'External Auth async error',
    onAuthRequest: async () => {
      throw new Error('async auth error')
    }
  })
}

async function unregister () {

}

module.exports = {
  register,
  unregister
}

// ###########################################################################
