import { RESUMABLE_UPLOAD_SESSION_LIFETIME } from '../../initializers/constants.js'
import { deleteKey, keyExists, setValueIfNotExists } from './redis-client.js'

export type UploadSessionStartedFile = {
  uploadSessionStarted?: boolean
}

// Atomic, so only one request (of any process) can process a completed upload
// Returns false if the upload is already being processed
export function startUploadSession (uploadId: string) {
  return setValueIfNotExists('resumable-upload-' + uploadId, '', RESUMABLE_UPLOAD_SESSION_LIFETIME)
}

export function isUploadSessionStarted (uploadId: string) {
  return keyExists('resumable-upload-' + uploadId)
}

export function deleteUploadSession (uploadId: string) {
  return deleteKey('resumable-upload-' + uploadId)
}
