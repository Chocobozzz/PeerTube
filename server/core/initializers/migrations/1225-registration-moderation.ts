import * as Sequelize from 'sequelize'

async function up (utils: {
  transaction: Sequelize.Transaction
  queryInterface: Sequelize.QueryInterface
  sequelize: Sequelize.Sequelize
}): Promise<void> {
  const { transaction } = utils

  await utils.queryInterface.addColumn('userRegistration', 'moderationEmailSent', {
    type: Sequelize.BOOLEAN,
    allowNull: true,
    defaultValue: null
  }, { transaction })

  await utils.queryInterface.addColumn('userRegistration', 'moderationComment', {
    type: Sequelize.TEXT,
    allowNull: true,
    defaultValue: null
  }, { transaction })

  await utils.queryInterface.addColumn('userRegistration', 'previousRejections', {
    type: Sequelize.JSONB,
    allowNull: true,
    defaultValue: null
  }, { transaction })
}

function down () {
  throw new Error('Not implemented.')
}

export {
  down,
  up
}
