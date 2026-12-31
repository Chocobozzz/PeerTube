import { pick } from '@peertube/peertube-core-utils'
import {
  HttpStatusCode,
  ResultList,
  UserRegistration,
  UserRegistrationRequest,
  UserRegistrationStateType,
  UserRegistrationUpdate,
  UserRegistrationUpdateState
} from '@peertube/peertube-models'
import { unwrapBody } from '../requests/index.js'
import { AbstractCommand, OverrideCommandOptions } from '../shared/index.js'

export class RegistrationsCommand extends AbstractCommand {
  register (
    options:
      & OverrideCommandOptions
      & Partial<UserRegistrationRequest>
      & Pick<UserRegistrationRequest, 'username'>
      & { headers?: { [name: string]: string } }
  ) {
    const { password = 'password', email = options.username + '@example.com' } = options
    const path = '/api/v1/users/register'

    return unwrapBody<{ state: { id: UserRegistrationStateType, label: string } }>(this.postBodyRequest({
      ...options,

      path,
      fields: {
        ...pick(options, [ 'username', 'displayName', 'channel', 'registrationReason', 'signupClient' ]),

        password,
        email
      },
      implicitToken: false,
      defaultExpectedStatus: HttpStatusCode.OK_200
    }))
  }

  requestRegistration (
    options:
      & OverrideCommandOptions
      & Partial<UserRegistrationRequest>
      & Pick<UserRegistrationRequest, 'username' | 'registrationReason'>
      & { headers?: { [name: string]: string } }
  ) {
    const { password = 'password', email = options.username + '@example.com' } = options
    const path = '/api/v1/users/registrations/request'

    return unwrapBody<{ state: { id: UserRegistrationStateType, label: string } }>(this.postBodyRequest({
      ...options,

      path,
      fields: {
        ...pick(options, [ 'username', 'displayName', 'channel', 'registrationReason', 'signupClient' ]),

        password,
        email
      },
      implicitToken: false,
      defaultExpectedStatus: HttpStatusCode.OK_200
    }))
  }

  // ---------------------------------------------------------------------------

  accept (options: OverrideCommandOptions & { id: number } & UserRegistrationUpdateState) {
    const { id } = options
    const path = '/api/v1/users/registrations/' + id + '/accept'

    return this.postBodyRequest({
      ...options,

      path,
      fields: pick(options, [ 'moderationResponse', 'preventEmailDelivery', 'moderationComment' ]),
      implicitToken: true,
      defaultExpectedStatus: HttpStatusCode.NO_CONTENT_204
    })
  }

  reject (options: OverrideCommandOptions & { id: number } & UserRegistrationUpdateState) {
    const { id } = options
    const path = '/api/v1/users/registrations/' + id + '/reject'

    return this.postBodyRequest({
      ...options,

      path,
      fields: pick(options, [ 'moderationResponse', 'preventEmailDelivery', 'moderationComment' ]),
      implicitToken: true,
      defaultExpectedStatus: HttpStatusCode.NO_CONTENT_204
    })
  }

  update (options: OverrideCommandOptions & { id: number } & UserRegistrationUpdate) {
    const { id } = options
    const path = '/api/v1/users/registrations/' + id

    return this.putBodyRequest({
      ...options,

      path,
      fields: pick(options, [ 'moderationComment' ]),
      implicitToken: true,
      defaultExpectedStatus: HttpStatusCode.NO_CONTENT_204
    })
  }

  // ---------------------------------------------------------------------------

  delete (
    options: OverrideCommandOptions & {
      id: number
    }
  ) {
    const { id } = options
    const path = '/api/v1/users/registrations/' + id

    return this.deleteRequest({
      ...options,

      path,
      implicitToken: true,
      defaultExpectedStatus: HttpStatusCode.NO_CONTENT_204
    })
  }

  // ---------------------------------------------------------------------------

  list (options: OverrideCommandOptions & {
    start?: number
    count?: number
    sort?: string
    search?: string
    stateOneOf?: UserRegistrationStateType[]
    emailVerified?: boolean
  } = {}) {
    const path = '/api/v1/users/registrations'

    return this.getRequestBody<ResultList<UserRegistration>>({
      ...options,

      path,
      query: pick(options, [ 'start', 'count', 'sort', 'search', 'stateOneOf', 'emailVerified' ]),
      implicitToken: true,
      defaultExpectedStatus: HttpStatusCode.OK_200
    })
  }

  // ---------------------------------------------------------------------------

  askSendVerifyEmail (
    options: OverrideCommandOptions & {
      email: string
    }
  ) {
    const { email } = options
    const path = '/api/v1/users/registrations/ask-send-verify-email'

    return this.postBodyRequest({
      ...options,

      path,
      fields: { email },
      implicitToken: false,
      defaultExpectedStatus: HttpStatusCode.NO_CONTENT_204
    })
  }

  verifyEmail (
    options: OverrideCommandOptions & {
      registrationId: number
      verificationString: string
    }
  ) {
    const { registrationId, verificationString } = options
    const path = '/api/v1/users/registrations/' + registrationId + '/verify-email'

    return this.postBodyRequest({
      ...options,

      path,
      fields: {
        verificationString
      },
      implicitToken: false,
      defaultExpectedStatus: HttpStatusCode.NO_CONTENT_204
    })
  }
}
