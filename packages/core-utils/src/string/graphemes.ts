// Keep at most the first `end` UTF-16 code units of `str` (like `str.slice(0, end)`)
// The cut never lands inside a grapheme cluster (emoji, etc.)
export function sliceWithoutSplittingGraphemes (str: string, end: number) {
  if (end <= 0) return ''
  if (end >= str.length) return str

  let result = ''

  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(str)) {
    if (result.length + segment.length > end) break

    result += segment
  }

  return result
}
