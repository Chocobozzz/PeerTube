import * as Sequelize from 'sequelize'

async function up (utils: {
  transaction: Sequelize.Transaction
  queryInterface: Sequelize.QueryInterface
  sequelize: Sequelize.Sequelize
}): Promise<void> {
  await utils.queryInterface.addColumn('videoChannel', 'defaultVideoSort', {
    type: Sequelize.STRING,
    allowNull: false,
    defaultValue: '-publishedAt'
  }, { transaction: utils.transaction })
}

function down () {
  throw new Error('Not implemented.')
}

export {
  down,
  up
}
