import { ChangeDetectionStrategy, Component, input, model } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { CustomMarkupVisibility } from '@peertube/peertube-models'

@Component({
  selector: 'my-custom-markup-preview-visibility',
  template: `
    <div class="d-flex align-items-center gap-2">
      <label class="mb-0 text-nowrap" [for]="inputId()" i18n>Preview as</label>

      <div class="peertube-select-container">
        <select [id]="inputId()" class="form-control" [(ngModel)]="visibility">
          <option value="logged-out" i18n>Anonymous visitor</option>
          <option value="logged-in" i18n>Logged-in user</option>
        </select>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: true,
  imports: [ FormsModule ]
})
export class CustomMarkupPreviewVisibilityComponent {
  readonly inputId = input.required<string>()
  readonly visibility = model.required<CustomMarkupVisibility>()
}
