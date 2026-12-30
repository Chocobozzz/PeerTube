import { UserAdminFlagType } from './user-flag.model.js'
import { UserRoleType } from './user-role.js'

export interface UserCreate {
  username: string
  password: string
  email: string
  videoQuota: number
  videoQuotaDaily: number
  maxVideoChannels?: number | null
  role: UserRoleType
  adminFlags?: UserAdminFlagType
  channelName?: string

  // Required to create an administrator if password confirmation is enabled
  currentPassword?: string
}
