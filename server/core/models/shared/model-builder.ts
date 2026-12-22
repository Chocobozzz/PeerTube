import { arrayify } from '@peertube/peertube-core-utils'
import { createLogger } from '@server/helpers/logger.js'
import isPlainObject from 'lodash-es/isPlainObject.js'
import { DataTypes, ModelStatic, Sequelize, Model as SequelizeModel } from 'sequelize'

const logger = createLogger()

const dateAttributesCache = new WeakMap<ModelStatic<any>, string[]>()

/**
 * Build Sequelize models from sequelize raw query (that must use { nest: true } options)
 *
 * In order to sequelize to correctly build the JSON this class will ingest,
 * the columns selected in the raw query should be in the following form:
 *   * All tables must be Pascal Cased (for example "VideoChannel")
 *   * Root table must end with `Model` (for example "VideoCommentModel")
 *   * Joined tables must contain the origin table name + '->JoinedTable'. For example:
 *     * "Actor" is joined to "Account": "Actor" table must be renamed "Account->Actor"
 *     * "Account->Actor" is joined to "Server": "Server" table must be renamed to "Account->Actor->Server"
 *   * Selected columns must be renamed to contain the JSON path:
 *     * "videoComment"."id": "VideoCommentModel"."id"
 *     * "Account"."Actor"."Server"."id": "Account.Actor.Server.id"
 *   * All tables must contain the row id
 *
 * Children can also be built in PostgreSQL as a JSON array (json_agg), to not multiply the number of rows returned:
 *   * The JSON array must be renamed to contain the JSON path: "Actor.Avatars"
 *   * The array must not be null if there are no children (use COALESCE(json_agg(...), '[]'::json)): it sets an empty array to the model
 */

export class ModelBuilder<T extends SequelizeModel> {
  private readonly modelRegistry = new Map<string, T>()

  private readonly aliasToTableName = {
    ChannelCollab: 'VideoChannelCollaborator',
    Collabs: 'VideoChannelCollaborators'
  }

  private readonly tableNameToModelName = {
    Avatars: 'ActorImageModel',
    Banners: 'ActorImageModel',
    ActorFollowing: 'ActorModel',
    ActorFollower: 'ActorModel',
    FlaggedAccount: 'AccountModel',
    CommentAutomaticTags: 'CommentAutomaticTagModel',
    OwnerAccount: 'AccountModel',
    Thumbnails: 'ThumbnailModel',
    Channel: 'VideoChannelModel',
    VideoChannels: 'VideoChannelModel',
    VideoPlaylists: 'VideoPlaylistModel',
    NotificationSetting: 'UserNotificationSettingModel',
    VideoChannelCollaborators: 'VideoChannelCollaboratorModel',
    Tags: 'TagModel',
    Initiator: 'AccountModel',
    NextOwner: 'AccountModel'
  }

  constructor (private readonly sequelize: Sequelize) {
  }

  createModels (jsonArray: any[], baseModelName: string): T[] {
    const result: T[] = []

    for (const json of jsonArray) {
      const { created, model } = this.createModel(json, baseModelName, json.id + '.' + baseModelName)

      if (created) result.push(model)
    }

    return result
  }

  private createModel (json: any, rootTableName: string, keyPath: string) {
    if (!json.id) return { created: false, model: null }

    const { created, model } = this.createOrFindModel(json, rootTableName, keyPath)

    for (const key of Object.keys(json)) {
      const valueOrArray = json[key]
      if (!valueOrArray) continue

      const tableName = this.buildTableName(key)

      // No children built by a JSON aggregate
      if (Array.isArray(valueOrArray) && valueOrArray.length === 0) {
        const association = this.findModelBuilder(rootTableName).associations[tableName]

        if (association?.isMultiAssociation && !Array.isArray(model[tableName])) {
          model[tableName] = []
        }

        continue
      }

      // Child model?
      // Array of children or plain object
      if ((Array.isArray(valueOrArray) && valueOrArray.length !== 0 && isPlainObject(valueOrArray[0])) || isPlainObject(valueOrArray)) {
        const Model = this.findModelBuilder(rootTableName)
        const association = Model.associations[tableName]

        if (!association) {
          if (!Model.getAttributes()[tableName]) {
            logger.error(`Cannot find association ${tableName} from key ${key} of model ${rootTableName}`, {
              associations: Object.keys(Model.associations),
              model: Model.getAttributes()
            })
          }

          continue
        }

        const valueArray = arrayify(valueOrArray)

        for (const value of valueArray) {
          const { created, model: subModel } = this.createModel(value, tableName, `${keyPath}.${json.id}.${key}`)

          if (association.isMultiAssociation && !Array.isArray(model[tableName])) {
            model[tableName] = []
          }

          if (!created || !subModel) continue

          if (Array.isArray(model[tableName])) {
            model[tableName].push(subModel)
          } else {
            model[tableName] = subModel
          }
        }
      }
    }

    return { created, model }
  }

  private createOrFindModel (json: any, tableName: string, keyPath: string) {
    const registryKey = this.getModelRegistryKey(json, keyPath)
    if (this.modelRegistry.has(registryKey)) {
      return {
        created: false,
        model: this.modelRegistry.get(registryKey)
      }
    }

    const Model = this.findModelBuilder(tableName)
    if (!Model) {
      throw new Error(`Cannot find model builder for ${tableName}. You may have to add an alias in ModelBuilder class`)
    }

    const model = Model.build(this.castJSONDates(Model, json), { raw: true, isNewRecord: false })

    this.modelRegistry.set(registryKey, model)

    return { created: true, model }
  }

  // Dates of children built by a JSON aggregate are strings
  private castJSONDates (Model: ModelStatic<T>, json: any) {
    for (const key of this.getDateAttributes(Model)) {
      const value = json[key]

      if (typeof value === 'string') json[key] = new Date(value)
    }

    return json
  }

  private getDateAttributes (Model: ModelStatic<T>) {
    let dateAttributes = dateAttributesCache.get(Model)

    if (!dateAttributes) {
      const attributes = Model.getAttributes()

      dateAttributes = Object.keys(attributes).filter(key => attributes[key].type instanceof DataTypes.DATE)
      dateAttributesCache.set(Model, dateAttributes)
    }

    return dateAttributes
  }

  private findModelBuilder (tableName: string) {
    return this.sequelize.modelManager.getModel(this.buildSequelizeModelName(tableName)) as ModelStatic<T>
  }

  private buildSequelizeModelName (tableNameArg: string) {
    const tableName = this.buildTableName(tableNameArg)

    return this.tableNameToModelName[tableName] ?? tableName + 'Model'
  }

  private buildTableName (tableName: string) {
    return this.aliasToTableName[tableName] ?? tableName
  }

  private getModelRegistryKey (json: any, keyPath: string) {
    return keyPath + json.id
  }
}
