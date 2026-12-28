// Build JSON directly in PostgreSQL to number of rows
export function getThumbnailsJSONJoin (options: {
  attributes: string
  base?: string
  on: string
  type: 'video' | 'playlist'
}) {
  const { attributes, base = '', on, type } = options

  const column = type === 'video'
    ? 'videoId'
    : 'videoPlaylistId'

  return `LEFT JOIN LATERAL (` +
    `  SELECT COALESCE(json_agg(jsonb_build_object(${attributes})), '[]'::json) AS "Thumbnails" ` +
    `  FROM "thumbnail" WHERE "${column}" = ${on}` +
    `) AS "${base}ThumbnailsJSON" ON TRUE `
}

export function getThumbnailsJSONAttributes (base = '') {
  return `"${base}ThumbnailsJSON"."Thumbnails" AS "${base.replace(/->/g, '.')}Thumbnails"`
}
