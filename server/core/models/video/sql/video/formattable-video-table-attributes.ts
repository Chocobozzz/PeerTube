import { Memoize } from '@server/helpers/memoize.js'
import { AccountModel } from '@server/models/account/account.js'
import { ActorImageModel } from '@server/models/actor/actor-image.js'
import { ActorModel } from '@server/models/actor/actor.js'
import { ServerModel } from '@server/models/server/server.js'
import { getAvatarsJSONAttributes, getAvatarsJSONJoin, getChannelJoin } from '@server/models/shared/sql/actor-helpers.js'
import { getThumbnailsJSONAttributes, getThumbnailsJSONJoin } from '@server/models/shared/sql/thumbnail-helpers.js'
import { ThumbnailModel } from '../../thumbnail.js'
import { VideoChannelModel } from '../../video-channel.js'
import { VideoModel } from '../../video.js'

/**
 * Everything needed by video.toFormattedJSON() for tables that are linked to a video
 */
export class FormattableVideoTableAttributes {
  @Memoize()
  getFormattableVideoAttributes () {
    const channelTable = 'Video->VideoChannel'
    const channelAlias = 'Video.VideoChannel'

    return [
      ...VideoModel.getSQLAttributes('Video', 'Video.'),
      getThumbnailsJSONAttributes('Video->'),

      ...VideoChannelModel.getSQLSummaryAttributes(channelTable, `${channelAlias}.`),
      ...this.getActorAttributes(channelTable, channelAlias),

      ...AccountModel.getSQLSummaryAttributes(`${channelTable}->Account`, `${channelAlias}.Account.`),
      ...this.getActorAttributes(`${channelTable}->Account`, `${channelAlias}.Account`)
    ].join(', ')
  }

  getFormattableVideoJoin (options: {
    // Must be the SQL column that contains the video id
    on: string
    required: boolean
  }) {
    const { on, required } = options

    const channelJoin = getChannelJoin({
      base: 'Video->',
      on: '"Video"."channelId"',
      includeAccount: true,
      includeActors: true,
      includeAvatars: false,
      required: true
    })

    return `${required ? 'INNER' : 'LEFT'} JOIN ("video" "Video" ${channelJoin}) ON "Video"."id" = ${on} ` +
      getThumbnailsJSONJoin({
        attributes: ThumbnailModel.getSQLAttributesJSON().join(', '),
        base: 'Video->',
        on: '"Video"."id"',
        type: 'video'
      }) +
      this.getAvatarsJoin('Video->VideoChannel->Actor') +
      this.getAvatarsJoin('Video->VideoChannel->Account->Actor')
  }

  private getActorAttributes (table: string, alias: string) {
    return [
      ...ActorModel.getSQLSummaryAttributes(`${table}->Actor`, `${alias}.Actor.`),
      ...ServerModel.getSQLSummaryAttributes(`${table}->Actor->Server`, `${alias}.Actor.Server.`),

      getAvatarsJSONAttributes(`${table}->Actor->`)
    ]
  }

  private getAvatarsJoin (actorTable: string) {
    return getAvatarsJSONJoin({
      attributes: ActorImageModel.getSQLAttributesJSON().join(', '),
      base: `${actorTable}->`,
      on: `"${actorTable}"."id"`
    })
  }
}
