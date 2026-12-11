import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonMenuButton, IonSpinner, IonTitle, IonToggle, IonToolbar } from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { UiService } from '../../core/ui.service';
import { SimpleField, SimpleFormComponent } from '../shared/simple-form.component';

/** Super Admin: platform name, support contact, regional settings and maintenance mode. */
@Component({
  selector: 'app-platform-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonButton, IonSpinner, IonToggle, IonIcon, SimpleFormComponent],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar"><ion-buttons slot="start"><ion-menu-button /></ion-buttons><ion-title>Platform settings</ion-title></ion-toolbar>
    </ion-header>
    <ion-content>
      <div class="tq-page">
        @if (!loaded()) {
          <div class="tq-empty"><ion-spinner /></div>
        } @else {
          <div class="tq-card maint" [class.on]="model['maintenanceMode']">
            <ion-icon name="construct-outline" />
            <div class="grow"><b>Maintenance mode</b><small>{{ model['maintenanceMode'] ? 'ON – schools cannot sign in. You still can.' : 'Off – everything is working normally.' }}</small></div>
            <ion-toggle [(ngModel)]="model['maintenanceMode']" aria-label="Maintenance mode" />
          </div>
          <div class="tq-section-title">General</div>
          <div class="tq-card tq-pad"><app-simple-form [fields]="fields" [(value)]="model" /></div>
          <ion-button expand="block" class="tq-btn tq-btn-gradient save" (click)="save()" [disabled]="busy()">
            @if (busy()) { <ion-spinner name="crescent" /> } @else { Save settings }
          </ion-button>
        }
      </div>
    </ion-content>
  `,
  styles: `
    .maint { display: flex; align-items: center; gap: 12px; padding: 14px; }
    .maint > ion-icon { font-size: 24px; color: #64748b; }
    .maint.on { background: #fff5e0; border-color: #fde7b0; } .maint.on > ion-icon { color: #b45309; }
    .grow { flex: 1; display: flex; flex-direction: column; } .grow small { font-size: 12.5px; color: var(--tq-muted); }
    .save { margin-top: 16px; }
  `,
})
export class PlatformSettingsPage {
  private api = inject(ApiService);
  private ui = inject(UiService);
  protected loaded = signal(false);
  protected busy = signal(false);
  protected model: Record<string, any> = {};
  protected fields: SimpleField[] = [
    { key: 'platformName', label: 'Platform name', required: true },
    { key: 'supportEmail', label: 'Support email', type: 'email' },
    { key: 'supportPhone', label: 'Support phone', type: 'tel' },
    { key: 'currency', label: 'Currency', type: 'select', options: ['INR', 'USD', 'AED', 'GBP', 'EUR'].map((c) => ({ value: c, text: c })) },
    { key: 'timezone', label: 'Time zone' },
    { key: 'dateFormat', label: 'Date format', type: 'select', options: ['DD-MM-YYYY', 'YYYY-MM-DD', 'MM-DD-YYYY'].map((c) => ({ value: c, text: c })) },
    { key: 'maintenanceMessage', label: 'Maintenance message', type: 'textarea' },
  ];

  async ionViewWillEnter() {
    try {
      this.model = { ...((await this.api.get('/admin/settings')).data.settings || {}) };
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.loaded.set(true);
    }
  }

  async save() {
    if (!String(this.model['platformName'] || '').trim()) return this.ui.toast('Platform name is required', 'danger');
    if (this.model['maintenanceMode'] && !(await this.ui.confirm('Turn on maintenance mode?', 'All school users (admins, teachers, parents, students) will be signed out until you turn it off.', 'Turn on'))) return;
    this.busy.set(true);
    try {
      const keys = ['platformName', 'supportEmail', 'supportPhone', 'currency', 'timezone', 'dateFormat', 'maintenanceMode', 'maintenanceMessage'];
      await this.api.put('/admin/settings', Object.fromEntries(keys.map((k) => [k, this.model[k]])));
      await this.ui.toast('Settings saved', 'success');
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
