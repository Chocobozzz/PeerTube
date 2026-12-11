import { Injectable } from '@angular/core'
import { Subject } from 'rxjs'

// `modal` query param value that opens the quick settings modal
export const QUICK_SETTINGS_MODAL_QUERY = 'quick-settings'

@Injectable({ providedIn: 'root' })
export class PeertubeModalService {
  openQuickSettingsSubject = new Subject<void>()
  openAdminConfigWizardSubject = new Subject<{ showWelcome: boolean }>()
}
