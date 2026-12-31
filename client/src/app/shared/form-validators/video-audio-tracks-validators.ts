import { Validators } from '@angular/forms'
import { BuildFormValidator } from './form-validator.model'

export const VIDEO_AUDIO_TRACK_LANGUAGE_VALIDATOR: BuildFormValidator = {
  VALIDATORS: [ Validators.required ],
  MESSAGES: {
    required: $localize`Audio track language is required.`
  }
}

export const VIDEO_AUDIO_TRACK_LABEL_VALIDATOR: BuildFormValidator = {
  VALIDATORS: [ Validators.maxLength(50), Validators.pattern(/^[^\p{Cc}\u2028\u2029]*$/u) ],
  MESSAGES: {
    maxlength: $localize`Audio track label cannot be more than 50 characters long.`,
    pattern: $localize`Audio track label cannot contain tabs, line breaks or other control characters.`
  }
}

export const VIDEO_AUDIO_TRACK_FILE_VALIDATOR: BuildFormValidator = {
  VALIDATORS: [ Validators.required ],
  MESSAGES: {
    required: $localize`Audio track file is required.`
  }
}
