import { ActorImageType } from '@peertube/peertube-models'
import { AccountModel, accountSummaryAttributes } from '@server/models/account/account.js'
import { ActorImageModel } from '@server/models/actor/actor-image.js'
import { ActorModel, actorSummaryAttributes } from '@server/models/actor/actor.js'
import { ServerModel, serverSummaryAttributes } from '@server/models/server/server.js'
import { channelSummaryAttributes } from '@server/models/video/video-channel.js'

/**
 * Build linked entities as JSON in sub queries
 * Prefer it to joins when a table has many optional associations: PostgreSQL spends too much time to plan the joins
 */

export interface JSONQuery {
  table: string
  attributes: readonly string[]
  where: string

  multiple?: boolean // default false

  // The entity is null if one of them doesn't exist
  required?: Record<string, JSONQuery>
  optional?: Record<string, JSONQuery>
}

export function buildJSONAssociation (name: string, query: JSONQuery) {
  return `(${buildJSONQuery(query)}) AS "${name}"`
}

function buildJSONQuery (query: JSONQuery): string {
  const { table, attributes, where, required = {}, optional = {}, multiple = false } = query

  const keys = [
    ...attributes.map(a => `'${a}', "${table}"."${a}"`),
    ...Object.keys(required).map(name => `'${name}', "${name}"."json"`),
    ...Object.entries(optional).map(([ name, query ]) => `'${name}', (${buildJSONQuery(query)})`)
  ]

  const json = multiple
    ? `COALESCE(json_agg(json_build_object(${keys.join(', ')})), '[]'::json)`
    : `json_build_object(${keys.join(', ')})`

  const joins = Object.entries(required)
    .map(([ name, query ]) => `INNER JOIN LATERAL (${buildJSONQuery(query)}) AS "${name}" ON TRUE `)

  return `SELECT ${json} AS "json" FROM "${table}" ${joins.join('')}WHERE ${where}`
}

// ---------------------------------------------------------------------------

export function getAccountJSONQuery (id: string): JSONQuery {
  return {
    table: 'account',
    attributes: accountSummaryAttributes,
    where: `"account"."id" = ${id}`,
    required: { Actor: getActorJSONQuery('"actor"."accountId" = "account"."id"') }
  }
}

export function getChannelJSONQuery (id: string, required: Record<string, JSONQuery> = {}): JSONQuery {
  return {
    table: 'videoChannel',
    attributes: channelSummaryAttributes,
    where: `"videoChannel"."id" = ${id}`,
    required: { Actor: getActorJSONQuery('"actor"."videoChannelId" = "videoChannel"."id"'), ...required }
  }
}

export function getActorJSONQuery (where: string): JSONQuery {
  return {
    table: 'actor',
    attributes: actorSummaryAttributes,
    where,
    optional: {
      Server: getServerJSONQuery(),
      Avatars: {
        table: 'actorImage',
        attributes: Object.keys(ActorImageModel.getAttributes()),
        where: `"actorImage"."actorId" = "actor"."id" AND "actorImage"."type" = ${ActorImageType.AVATAR}`,
        multiple: true
      }
    }
  }
}

export function getServerJSONQuery (attributes: readonly string[] = serverSummaryAttributes): JSONQuery {
  return {
    table: 'server',
    attributes,
    where: '"server"."id" = "actor"."serverId"'
  }
}

// ---------------------------------------------------------------------------

export function getFullAccountJSONQuery (id: string): JSONQuery {
  return {
    ...getAccountJSONQuery(id),

    attributes: Object.keys(AccountModel.getAttributes()),
    required: { Actor: getFullActorJSONQuery('"actor"."accountId" = "account"."id"') }
  }
}

export function getFullActorJSONQuery (where: string, optional: Record<string, JSONQuery> = {}): JSONQuery {
  const query = getActorJSONQuery(where)

  return {
    ...query,

    attributes: Object.keys(ActorModel.getAttributes()),
    optional: { ...query.optional, Server: getServerJSONQuery(Object.keys(ServerModel.getAttributes())), ...optional }
  }
}
