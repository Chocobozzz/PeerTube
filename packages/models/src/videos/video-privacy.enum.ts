export const VideoPrivacy = {
  PUBLIC: 1,
  UNLISTED: 2,
  PRIVATE: 3,
  INTERNAL: 4,
  PASSWORD_PROTECTED: 5,
  // Listed like INTERNAL for logged-in users, readable by anyone with the link like UNLISTED, never federated
  INTERNAL_UNLISTED: 6
} as const

export type VideoPrivacyType = typeof VideoPrivacy[keyof typeof VideoPrivacy]
