import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { IonButton, IonButtons, IonContent, IonHeader, IonMenuButton, IonSpinner, IonTitle, IonToolbar } from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { UiService } from '../../core/ui.service';
import { formatValue } from '../../core/modules';
import { SimpleField, SimpleFormComponent } from '../shared/simple-form.component';

/** School Admin: the school's own details (name, contact, address). */
@Component({
  selector: 'app-school-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonButton, IonSpinner, SimpleFormComponent],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar"><ion-buttons slot="start"><ion-menu-button /></ion-buttons><ion-title>School settings</ion-title></ion-toolbar>
    </ion-header>
    <ion-content>
      <div class="tq-page">
        @if (!loaded()) {
          <div class="tq-empty"><ion-spinner /></div>
        } @else {
          <div class="tq-card tq-pad code">
            <div><small>School code</small><b>{{ code() }}</b></div>
            @if (auth.planEnds()) { <div><small>Plan ends</small><b>{{ fmt(auth.planEnds()) }}</b></div> }
          </div>
          <div class="tq-section-title">School details</div>
          <div class="tq-card tq-pad">
            <app-simple-form [fields]="fields" [(value)]="model" />
          </div>
          <ion-button expand="block" class="tq-btn tq-btn-gradient save" (click)="save()" [disabled]="busy()">
            @if (busy()) { <ion-spinner name="crescent" /> } @else { Save changes }
          </ion-button>
        }
      </div>
    </ion-content>
  `,
  styles: `
    .code { display: flex; justify-content: space-between; gap: 12px; }
    .code small { display: block; font-size: 12px; color: var(--tq-muted); }
    .code b { font-size: 16px; }
    .save { margin-top: 16px; }
  `,
})
export class SchoolSettingsPage {
  private api = inject(ApiService);
  private ui = inject(UiService);
  protected auth = inject(AuthService);
  protected fmt = formatValue;
  protected loaded = signal(false);
  protected busy = signal(false);
  protected code = signal('');
  protected model: Record<string, any> = {};
  protected fields: SimpleField[] = [
    { key: 'name', label: 'School name', required: true }, { key: 'email', label: 'Email', type: 'email' }, { key: 'phone', label: 'Phone', type: 'tel' },
    { key: 'address', label: 'Address', type: 'textarea' }, { key: 'city', label: 'City' }, { key: 'state', label: 'State' }, { key: 'country', label: 'Country' },
  ];

  async ionViewWillEnter() {
    try {
      const s = (await this.api.get('/school/profile')).data.school || {};
      this.code.set(s.code || '');
      this.model = { ...s };
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.loaded.set(true);
    }
  }

  async save() {
    if (!String(this.model['name'] || '').trim()) return this.ui.toast('School name is required', 'danger');
    this.busy.set(true);
    try {
      const body = Object.fromEntries(this.fields.map((f) => [f.key, this.model[f.key] ?? '']));
      await this.api.patch('/school/profile', body);
      await this.ui.toast('School details saved', 'success');
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
