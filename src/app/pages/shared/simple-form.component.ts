import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonCheckbox, IonInput, IonItem, IonList, IonSelect, IonSelectOption, IonTextarea } from '@ionic/angular';

export interface SimpleField { key: string; label: string; type?: 'text' | 'email' | 'tel' | 'number' | 'date' | 'textarea' | 'select' | 'checkbox' | 'password'; options?: { value: any; text: string }[]; required?: boolean; hint?: string; }

/** Plain list of inputs bound to one object – used by the settings / admin screens. */
@Component({
  selector: 'app-simple-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonInput, IonTextarea, IonSelect, IonSelectOption, IonCheckbox, IonList, IonItem],
  template: `
    @for (f of fields(); track f.key) {
      @switch (f.type) {
        @case ('textarea') {
          <ion-textarea class="tq-input" fill="outline" [label]="f.label + (f.required ? ' *' : '')" labelPlacement="floating" [autoGrow]="true" rows="2" [(ngModel)]="value()[f.key]" [name]="f.key" />
        }
        @case ('select') {
          <ion-select class="tq-input" fill="outline" [label]="f.label + (f.required ? ' *' : '')" labelPlacement="floating" interface="action-sheet" [(ngModel)]="value()[f.key]" [name]="f.key">
            @for (o of f.options; track o.value) { <ion-select-option [value]="o.value">{{ o.text }}</ion-select-option> }
          </ion-select>
        }
        @case ('checkbox') {
          <ion-list class="cb"><ion-item lines="none"><ion-checkbox [(ngModel)]="value()[f.key]" [name]="f.key" justify="start" labelPlacement="end">{{ f.label }}</ion-checkbox></ion-item></ion-list>
        }
        @default {
          <ion-input class="tq-input" fill="outline" [label]="f.label + (f.required ? ' *' : '')" labelPlacement="stacked" [type]="f.type || 'text'" [helperText]="f.hint || ''"
            [(ngModel)]="value()[f.key]" [name]="f.key" />
        }
      }
    }
  `,
  styles: `.cb { margin: -4px 0 10px; background: transparent; } .cb ion-item { --background: transparent; --padding-start: 0; }`,
})
export class SimpleFormComponent {
  readonly fields = input.required<SimpleField[]>();
  readonly value = model.required<Record<string, any>>();
}
