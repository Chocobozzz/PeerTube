import { UserNotificationType_Type } from '@peertube/peertube-models'
import { AbstractListQuery, AbstractListQueryOptions } from '@server/models/shared/abstract-list-query.js'
import {
  JSONQuery,
  buildJSONAssociation,
  getAccountJSONQuery,
  getActorJSONQuery,
  getChannelJSONQuery,
  getServerJSONQuery
} from '@server/models/shared/sql/json-query-helpers.js'
import { Sequelize } from 'sequelize'

export interface ListNotificationsOptions extends AbstractListQueryOptions {
  userId: number
  unread?: boolean
  typeOneOf?: UserNotificationType_Type[]
}

export class UserNotificationListQueryBuilder extends AbstractListQuery {
  constructor (
    protected readonly sequelize: Sequelize,
    protected readonly options: ListNotificationsOptions
  ) {
    super(sequelize, { modelName: 'UserNotificationModel', tableName: 'userNotification' }, options)
  }

  protected buildSubQueryWhere () {
    this.subQueryWhere = 'WHERE "UserNotificationModel"."userId" = :userId '
    this.replacements.userId = this.options.userId

    if (this.options.unread === true) {
      this.subQueryWhere += 'AND "UserNotificationModel"."read" = false '
    } else if (this.options.unread === false) {
      this.subQueryWhere += 'AND "UserNotificationModel"."read" = true '
    }

    if (this.options.typeOneOf) {
      this.subQueryWhere += 'AND "UserNotificationModel"."type" IN (:typeOneOf) '
      this.replacements.typeOneOf = this.options.typeOneOf
    }
  }

  protected buildSubQueryJoin () {
  }

  protected buildSubQueryAttributes () {
    this.subQueryAttributes = [
      ...this.subQueryAttributes,

      `*`
    ]
  }

  protected buildQueryAttributes () {
    this.attributes = [
      ...this.attributes,

      buildJSONAssociation('Video', {
        ...this.getVideoQuery('"UserNotificationModel"."videoId"'),

        required: { VideoChannel: getChannelJSONQuery('"video"."channelId"') }
      }),

      buildJSONAssociation('VideoComment', {
        table: 'videoComment',
        attributes: [ 'id', 'originCommentId', 'heldForReview' ],
        where: '"videoComment"."id" = "UserNotificationModel"."commentId"',
        required: {
          Account: getAccountJSONQuery('"videoComment"."accountId"'),
          Video: this.getVideoQuery('"videoComment"."videoId"')
        }
      }),

      buildJSONAssociation('Abuse', {
        table: 'abuse',
        attributes: [ 'id', 'state' ],
        where: '"abuse"."id" = "UserNotificationModel"."abuseId"',
        optional: {
          VideoAbuse: {
            table: 'videoAbuse',
            attributes: [ 'id' ],
            where: '"videoAbuse"."abuseId" = "abuse"."id"',
            optional: { Video: this.getVideoQuery('"videoAbuse"."videoId"') }
          },
          VideoCommentAbuse: {
            table: 'commentAbuse',
            attributes: [ 'id' ],
            where: '"commentAbuse"."abuseId" = "abuse"."id"',
            optional: {
              VideoComment: {
                table: 'videoComment',
                attributes: [ 'id', 'originCommentId' ],
                where: '"videoComment"."id" = "commentAbuse"."videoCommentId"',
                optional: { Video: this.getVideoQuery('"videoComment"."videoId"') }
              }
            }
          },
          FlaggedAccount: getAccountJSONQuery('"abuse"."flaggedAccountId"')
        }
      }),

      buildJSONAssociation('VideoBlacklist', {
        table: 'videoBlacklist',
        attributes: [ 'id' ],
        where: '"videoBlacklist"."id" = "UserNotificationModel"."videoBlacklistId"',
        required: { Video: this.getVideoQuery('"videoBlacklist"."videoId"') }
      }),

      buildJSONAssociation('VideoImport', {
        table: 'videoImport',
        attributes: [ 'id', 'magnetUri', 'targetUrl', 'torrentName' ],
        where: '"videoImport"."id" = "UserNotificationModel"."videoImportId"',
        optional: { Video: this.getVideoQuery('"videoImport"."videoId"') }
      }),

      buildJSONAssociation('Plugin', {
        table: 'plugin',
        attributes: [ 'id', 'name', 'type', 'latestVersion' ],
        where: '"plugin"."id" = "UserNotificationModel"."pluginId"'
      }),

      buildJSONAssociation('Application', {
        table: 'application',
        attributes: [ 'id', 'latestPeerTubeVersion' ],
        where: '"application"."id" = "UserNotificationModel"."applicationId"'
      }),

      buildJSONAssociation('ActorFollow', {
        table: 'actorFollow',
        attributes: [ 'id', 'state' ],
        where: '"actorFollow"."id" = "UserNotificationModel"."actorFollowId"',
        required: {
          ActorFollower: {
            ...getActorJSONQuery('"actor"."id" = "actorFollow"."actorId"'),

            required: {
              Account: {
                table: 'account',
                attributes: [ 'id', 'name' ],
                where: '"account"."id" = "actor"."accountId"'
              }
            }
          },
          ActorFollowing: {
            table: 'actor',
            attributes: [ 'id', 'preferredUsername', 'type' ],
            where: '"actor"."id" = "actorFollow"."targetActorId"',
            optional: {
              VideoChannel: {
                table: 'videoChannel',
                attributes: [ 'id', 'name' ],
                where: '"videoChannel"."id" = "actor"."videoChannelId"'
              },
              Account: {
                table: 'account',
                attributes: [ 'id', 'name' ],
                where: '"account"."id" = "actor"."accountId"'
              },
              Server: getServerJSONQuery()
            }
          }
        }
      }),

      buildJSONAssociation('Account', getAccountJSONQuery('"UserNotificationModel"."accountId"')),

      buildJSONAssociation('UserRegistration', {
        table: 'userRegistration',
        attributes: [ 'id', 'username' ],
        where: '"userRegistration"."id" = "UserNotificationModel"."userRegistrationId"'
      }),

      buildJSONAssociation('VideoCaption', {
        table: 'videoCaption',
        attributes: [ 'id', 'language' ],
        where: '"videoCaption"."id" = "UserNotificationModel"."videoCaptionId"',
        required: { Video: this.getVideoQuery('"videoCaption"."videoId"') }
      }),

      buildJSONAssociation('VideoChannelCollaborator', {
        table: 'videoChannelCollaborator',
        attributes: [ 'id', 'state' ],
        where: '"videoChannelCollaborator"."id" = "UserNotificationModel"."channelCollaboratorId"',
        required: {
          Account: getAccountJSONQuery('"videoChannelCollaborator"."accountId"'),
          Channel: getChannelJSONQuery('"videoChannelCollaborator"."channelId"', {
            Account: getAccountJSONQuery('"videoChannel"."accountId"')
          })
        }
      }),

      buildJSONAssociation('ChangeOwnership', {
        table: 'changeOwnership',
        attributes: [ 'id', 'state' ],
        where: '"changeOwnership"."id" = "UserNotificationModel"."changeOwnershipId"',
        required: {
          Initiator: getAccountJSONQuery('"changeOwnership"."initiatorAccountId"'),
          NextOwner: getAccountJSONQuery('"changeOwnership"."nextOwnerAccountId"')
        },
        optional: {
          Video: this.getVideoQuery('"changeOwnership"."videoId"'),
          VideoChannel: getChannelJSONQuery('"changeOwnership"."videoChannelId"')
        }
      })
    ]
  }

  protected buildQueryJoin () {
  }

  // ---------------------------------------------------------------------------

  private getVideoQuery (id: string): JSONQuery {
    return {
      table: 'video',
      attributes: [ 'id', 'uuid', 'name', 'state' ],
      where: `"video"."id" = ${id}`
    }
  }
}
