import { AbuseFilter, AbuseStateType, AbuseVideoIs } from '@peertube/peertube-models'
import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import { buildLikeSearch } from '@server/models/shared/query.js'
import { buildBlockedAccountSQL } from '@server/models/shared/sql/common-helpers.js'
import { buildJSONAssociation, getAccountJSONQuery, getChannelJSONQuery } from '@server/models/shared/sql/json-query-helpers.js'
import { thumbnailAPIAttributes } from '@server/models/video/thumbnail.js'
import { Sequelize } from 'sequelize'

export interface ListAbusesOptions extends AbstractListQueryOptions {
  search?: string
  searchReporter?: string
  searchReportee?: string

  searchVideo?: string
  searchVideoChannel?: string
  videoIs?: AbuseVideoIs

  id?: number
  predefinedReasonId?: number
  filter?: AbuseFilter

  state?: AbuseStateType

  // Hide abuses of reporters blocked by these accounts
  blockerAccountIds?: number[]

  reporterAccountId?: number

  // Count the reports of the video, the reporter and the reportee
  includeReportCounts: boolean
}

const videoAbuseJoin = 'LEFT JOIN "videoAbuse" ON "videoAbuse"."abuseId" = "AbuseModel"."id"'
const videoJoin = 'LEFT JOIN "video" ON "video"."id" = "videoAbuse"."videoId"'
const videoBlacklistJoin = 'LEFT JOIN "videoBlacklist" ON "videoBlacklist"."videoId" = "videoAbuse"."videoId"'
const videoChannelJoin = 'LEFT JOIN "videoChannel" ON "videoChannel"."id" = "video"."channelId"'
const commentAbuseJoin = 'LEFT JOIN "commentAbuse" ON "commentAbuse"."abuseId" = "AbuseModel"."id"'
const reporterAccountJoin = 'LEFT JOIN "account" "reporterAccount" ON "reporterAccount"."id" = "AbuseModel"."reporterAccountId"'
const flaggedAccountJoin = 'LEFT JOIN "account" "flaggedAccount" ON "flaggedAccount"."id" = "AbuseModel"."flaggedAccountId"'

export class AbuseListQueryBuilder extends AbstractListQuery {
  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: ListAbusesOptions
  ) {
    super(sequelize, { modelName: 'AbuseModel', tableName: 'abuse' }, options)
  }

  // ---------------------------------------------------------------------------

  protected buildSubQueryWhere () {
    const { options } = this

    const where: string[] = []
    const joins = new Set<string>()

    const addWhere = (sql: string, requiredJoins: string[] = []) => {
      where.push(sql)

      for (const join of requiredJoins) joins.add(join)
    }

    if (options.blockerAccountIds) {
      addWhere(
        '(' +
          '"AbuseModel"."reporterAccountId" IS NULL OR ' +
          `"AbuseModel"."reporterAccountId" NOT IN (${buildBlockedAccountSQL(options.blockerAccountIds)})` +
          ')'
      )
    }

    if (options.reporterAccountId) {
      addWhere('"AbuseModel"."reporterAccountId" = :reporterAccountId')
      this.replacements.reporterAccountId = options.reporterAccountId
    }

    if (options.id !== undefined) {
      addWhere('"AbuseModel"."id" = :id')
      this.replacements.id = options.id
    }

    if (options.state) {
      addWhere('"AbuseModel"."state" = :state')
      this.replacements.state = options.state
    }

    if (options.predefinedReasonId) {
      addWhere(':predefinedReasonId = ANY("AbuseModel"."predefinedReasons")')
      this.replacements.predefinedReasonId = options.predefinedReasonId
    }

    if (options.videoIs === 'deleted') {
      addWhere('"videoAbuse"."deletedVideo" IS NOT NULL', [ videoAbuseJoin ])
    } else if (options.videoIs === 'blacklisted') {
      addWhere('"videoBlacklist"."id" IS NOT NULL', [ videoAbuseJoin, videoBlacklistJoin ])
    }

    if (options.filter === 'video') {
      addWhere('"videoAbuse"."id" IS NOT NULL', [ videoAbuseJoin ])
    } else if (options.filter === 'comment') {
      addWhere('"commentAbuse"."id" IS NOT NULL', [ commentAbuseJoin ])
    } else if (options.filter === 'account') {
      addWhere('"videoAbuse"."id" IS NULL AND "commentAbuse"."id" IS NULL', [ videoAbuseJoin, commentAbuseJoin ])
    }

    if (options.search) {
      addWhere(
        '(' +
          [
            '"video"."name" ILIKE :search',
            '"videoChannel"."name" ILIKE :search',
            `"videoAbuse"."deletedVideo"->>'name' ILIKE :search`,
            `"videoAbuse"."deletedVideo"->'channel'->>'displayName' ILIKE :search`,
            '"reporterAccount"."name" ILIKE :search',
            '"flaggedAccount"."name" ILIKE :search'
          ].join(' OR ') +
          ')',
        [ videoAbuseJoin, videoJoin, videoChannelJoin, reporterAccountJoin, flaggedAccountJoin ]
      )
      this.replacements.search = buildLikeSearch(options.search)
    }

    if (options.searchVideo) {
      addWhere('"video"."name" ILIKE :searchVideo', [ videoAbuseJoin, videoJoin ])
      this.replacements.searchVideo = buildLikeSearch(options.searchVideo)
    }

    if (options.searchVideoChannel) {
      addWhere('"videoChannel"."name" ILIKE :searchVideoChannel', [ videoAbuseJoin, videoJoin, videoChannelJoin ])
      this.replacements.searchVideoChannel = buildLikeSearch(options.searchVideoChannel)
    }

    if (options.searchReporter) {
      addWhere('"reporterAccount"."name" ILIKE :searchReporter', [ reporterAccountJoin ])
      this.replacements.searchReporter = buildLikeSearch(options.searchReporter)
    }

    if (options.searchReportee) {
      addWhere('"flaggedAccount"."name" ILIKE :searchReportee', [ flaggedAccountJoin ])
      this.replacements.searchReportee = buildLikeSearch(options.searchReportee)
    }

    this.subQueryJoin = [ ...joins ].join(' ')

    if (where.length !== 0) {
      this.subQueryWhere = `WHERE ${where.join(' AND ')}`
    }
  }

  protected buildSubQueryJoin () {
    // Joins depend on the filters: see buildSubQueryWhere()
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [ '"AbuseModel".*' ]
  }

  // ---------------------------------------------------------------------------

  protected buildQueryJoin () {
  }

  protected buildQueryAttributes () {
    this.attributes = [
      ...this.attributes,

      '(SELECT COUNT(*) FROM "abuseMessage" WHERE "abuseId" = "AbuseModel"."id") AS "countMessages"',

      buildJSONAssociation('ReporterAccount', getAccountJSONQuery('"AbuseModel"."reporterAccountId"')),
      buildJSONAssociation('FlaggedAccount', getAccountJSONQuery('"AbuseModel"."flaggedAccountId"')),

      buildJSONAssociation('VideoCommentAbuse', {
        table: 'commentAbuse',
        attributes: [ 'id' ],
        where: '"commentAbuse"."abuseId" = "AbuseModel"."id"',
        optional: {
          VideoComment: {
            table: 'videoComment',
            attributes: [ 'id', 'url', 'originCommentId', 'text', 'deletedAt' ],
            where: '"videoComment"."id" = "commentAbuse"."videoCommentId"',
            required: {
              Video: {
                table: 'video',
                attributes: [ 'id', 'uuid', 'url', 'name', 'state' ],
                where: '"video"."id" = "videoComment"."videoId"'
              }
            }
          }
        }
      }),

      buildJSONAssociation('VideoAbuse', {
        table: 'videoAbuse',
        attributes: [ 'id', 'startAt', 'endAt', 'deletedVideo' ],
        where: '"videoAbuse"."abuseId" = "AbuseModel"."id"',
        optional: {
          Video: {
            table: 'video',
            attributes: [ 'id', 'uuid', 'url', 'name', 'nsfw', 'state' ],
            where: '"video"."id" = "videoAbuse"."videoId"',
            required: {
              VideoChannel: getChannelJSONQuery('"video"."channelId"')
            },
            optional: {
              Thumbnails: {
                table: 'thumbnail',
                attributes: [ 'id', ...thumbnailAPIAttributes ],
                where: '"thumbnail"."videoId" = "video"."id"',
                multiple: true
              },
              VideoBlacklist: {
                table: 'videoBlacklist',
                attributes: [ 'id', 'reason', 'unfederated' ],
                where: '"videoBlacklist"."videoId" = "video"."id"'
              }
            }
          }
        }
      })
    ]

    if (this.options.includeReportCounts) {
      this.attributes.push(...this.getReportCountsAttributes())
    }
  }

  private getReportCountsAttributes () {
    const abuseVideoId = '(SELECT "videoId" FROM "videoAbuse" WHERE "abuseId" = "AbuseModel"."id")'

    return [
      // We don't care about these counts for deleted videos, so they are not included
      `(SELECT COUNT(*) FROM "videoAbuse" WHERE "videoId" = ${abuseVideoId}) AS "countReportsForVideo"`,

      // Only number the reports of the abuse video: computing the window on the whole table is very slow
      `(` +
      `  SELECT "t"."nth" FROM (` +
      `    SELECT "abuseId", row_number() OVER (ORDER BY "createdAt") AS "nth" FROM "videoAbuse" WHERE "videoId" = ${abuseVideoId}` +
      `  ) "t" WHERE "t"."abuseId" = "AbuseModel"."id"` +
      `) AS "nthReportForVideo"`,

      `(SELECT COUNT(*) FROM "abuse" WHERE "reporterAccountId" = "AbuseModel"."reporterAccountId") AS "countReportsForReporter"`,
      `(SELECT COUNT(*) FROM "abuse" WHERE "flaggedAccountId" = "AbuseModel"."flaggedAccountId") AS "countReportsForReportee"`
    ]
  }
}
