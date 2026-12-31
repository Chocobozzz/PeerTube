import { inject, Injectable } from '@angular/core'
import { AuthService, Notifier, ServerService } from '@app/core'
import { getUploadXRetryConfig, PeerTubeUploaderX } from '@app/helpers/upload'
import { BytesPipe } from '@app/shared/shared-main/common/bytes.pipe'
import { VideoService } from '@app/shared/shared-main/video/video.service'
import { UploadxOptions } from 'ngx-uploadx'
import { UploaderXFormData } from './uploaderx-form-data'

@Injectable()
export class VideoUploadService {
  private server = inject(ServerService)
  private notifier = inject(Notifier)
  private authService = inject(AuthService)

  getVideoExtensions () {
    return this.server.getHTMLConfig().video.file.extensions
  }

  checkQuotaAndNotify (videoFile: File, maxQuota: number, quotaUsed: number) {
    const bytePipes = new BytesPipe()

    // Check global user quota
    if (maxQuota !== -1 && (quotaUsed + videoFile.size) > maxQuota) {
      const videoSizeBytes = bytePipes.transform(videoFile.size, 0)
      const videoQuotaUsedBytes = bytePipes.transform(quotaUsed, 0)
      const videoQuotaBytes = bytePipes.transform(maxQuota, 0)

      const msg =
        // eslint-disable-next-line max-len
        $localize`Your video quota is exceeded with this video (video size: ${videoSizeBytes}, used: ${videoQuotaUsedBytes}, quota: ${videoQuotaBytes})`
      this.notifier.error(msg)

      return false
    }

    return true
  }

  isAudioFile (filename: string) {
    const extensions = [ '.mp3', '.flac', '.ogg', '.wma', '.wav' ]

    return extensions.some(e => filename.endsWith(e))
  }

  // ---------------------------------------------------------------------------

  getNewVideoUploadxOptions (): UploadxOptions {
    return this.getUploadxOptions(
      VideoService.BASE_VIDEO_URL + '/upload-resumable',
      UploaderXFormData
    )
  }

  getReplaceUploadxOptions (videoId: string): UploadxOptions {
    return this.getUploadxOptions(
      VideoService.BASE_VIDEO_URL + '/' + videoId + '/source/replace-resumable',
      PeerTubeUploaderX
    )
  }

  private getUploadxOptions (endpoint: string, uploaderClass: typeof PeerTubeUploaderX) {
    const resumableUpload = this.server.getHTMLConfig().client.videos.resumableUpload

    return {
      endpoint,
      multiple: false,

      maxChunkSize: resumableUpload.maxChunkSize,

      chunkSize: resumableUpload.minChunkSize > 0
        ? resumableUpload.minChunkSize
        : undefined,

      token: this.authService.getAccessToken(),

      uploaderClass,

      retryConfig: getUploadXRetryConfig()
    }
  }
}
