import { UserRegistrationStateType } from './user-registration-state.model.js'

// Rejected registration of the same email/username
export interface UserRegistrationPreviousRejection {
  username: string
  email: string
  channelHandle: string

  registrationReason: string

  moderationResponse: string
  moderationComment: string
  moderationEmailSent: boolean

  createdAt: Date
  processedAt: Date
}

export interface UserRegistration {
  id: number

  state: {
    id: UserRegistrationStateType
    label: string
  }

  registrationReason: string
  moderationResponse: string

  // Internal note, only visible by moderators
  moderationComment: string

  username: string
  email: string
  emailVerified: boolean

  accountDisplayName: string

  channelHandle: string
  channelDisplayName: string

  // null if the registration has not been processed yet
  moderationEmailSent: boolean | null

  createdAt: Date
  updatedAt: Date
  processedAt: Date

  // Most recent first
  previousRejections: UserRegistrationPreviousRejection[]

  user?: {
    id: number
  }
}
