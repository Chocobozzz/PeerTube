export function encodeVideoPasswordHeader (password: string) {
  // encodeURIComponent throws on lone UTF-16 surrogates: replace them by U+FFFD, as done when the password is stored
  return encodeURIComponent(password.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD'))
}

// Old clients send the raw password, so we also keep the header value as is
export function getVideoPasswordHeaderCandidates (headerValue: string) {
  const result = [ headerValue ]

  if (!headerValue.includes('%')) return result

  try {
    const decoded = decodeURIComponent(headerValue)
    if (decoded !== headerValue) result.push(decoded)
  } catch {
    // Not a percent-encoded value
  }

  return result
}
