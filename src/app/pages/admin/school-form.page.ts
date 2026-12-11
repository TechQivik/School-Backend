import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AlertController, IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonInput, IonInputPasswordToggle, IonSelect,
  IonSelectOption, IonSpinner, IonTitle, IonToolbar, NavController,
} from '@ionic/angular';
import { ApiService } from '../../core/api.service';
import { UiService } from '../../core/ui.service';

interface SchoolDraft { name: string; code: string; city: string; state: string; phone: string; planId: string; adminName: string; adminEmail: string; adminPassword: string; }

function makePassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint32Array(12)), (b) => chars[b % chars.length]).join('');
}

/** Super Admin: create a school with its main branch, School Admin login and subscription (same as the website). */
@Component({
  selector: 'app-school-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonHeader, IonToolbar, IonButtons, IonBackButton, IonTitle, IonContent, IonInput, IonInputPasswordToggle, IonSelect,
    IonSelectOption, IonButton, IonIcon, IonSpinner],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar">
        <ion-buttons slot="start"><ion-back-button defaultHref="/admin/schools" text="" /></ion-buttons>
        <ion-title>Add school</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <form class="tq-page" (ngSubmit)="save()">
        <div class="intro">
          <div class="ico"><ion-icon name="business-outline" /></div>
          <div><h2>New school</h2><p>Creates the main branch, the School Admin login and the subscription.</p></div>
        </div>

        <div class="tq-section-title">School</div>
        <div class="tq-card tq-pad">
          <ion-input class="tq-input" fill="outline" label="School name *" labelPlacement="floating" name="name" [(ngModel)]="f.name" autocapitalize="words" />
          <ion-input class="tq-input" fill="outline" label="School code * (e.g. GVS)" labelPlacement="floating" name="code" [(ngModel)]="f.code" autocapitalize="characters" />
          <ion-input class="tq-input" fill="outline" label="City" labelPlacement="floating" name="city" [(ngModel)]="f.city" />
          <ion-input class="tq-input" fill="outline" label="State" labelPlacement="floating" name="state" [(ngModel)]="f.state" />
          <ion-input class="tq-input" fill="outline" label="School phone" labelPlacement="floating" type="tel" name="phone" [(ngModel)]="f.phone" />
        </div>

        <div class="tq-section-title">Subscription plan</div>
        <div class="tq-card tq-pad">
          @if (plans().length) {
            <ion-select class="tq-input" fill="outline" label="Plan *" labelPlacement="floating" interface="action-sheet" placeholder="Choose a plan" name="planId" [(ngModel)]="f.planId">
              @for (p of plans(); track p._id) { <ion-select-option [value]="p._id">{{ p.name }} · ₹{{ p.price.toLocaleString('en-IN') }}/{{ p.billingCycle === 'MONTHLY' ? 'month' : 'year' }}</ion-select-option> }
            </ion-select>
          } @else {
            <p class="muted">{{ plansLoaded() ? 'No active plans yet. Create a plan first (Subscription plans → +).' : 'Loading plans…' }}</p>
          }
        </div>

        <div class="tq-section-title">School Admin login</div>
        <div class="tq-card tq-pad">
          <ion-input class="tq-input" fill="outline" label="Admin name *" labelPlacement="floating" name="adminName" [(ngModel)]="f.adminName" autocapitalize="words" />
          <ion-input class="tq-input" fill="outline" label="Admin email *" labelPlacement="floating" type="email" inputmode="email" name="adminEmail" [(ngModel)]="f.adminEmail" />
          <ion-input class="tq-input pw" fill="outline" label="Admin password * (10+ characters)" labelPlacement="floating" type="password" name="adminPassword" [(ngModel)]="f.adminPassword">
            <ion-input-password-toggle slot="end" />
          </ion-input>
          <button type="button" class="gen" (click)="f.adminPassword = gen(); ui.toast('Password generated. Tap the eye icon to see it.')"><ion-icon name="refresh-outline" /> Generate a strong password</button>
        </div>

        <ion-button class="tq-btn tq-btn-gradient submit" expand="block" type="submit" [disabled]="busy()">
          @if (busy()) { <ion-spinner name="crescent" /> } @else { Create school }
        </ion-button>
      </form>
    </ion-content>
  `,
  styles: `
    .intro { display: flex; gap: 12px; align-items: center; margin: 4px 2px 6px; }
    .intro .ico { width: 46px; height: 46px; border-radius: 14px; display: grid; place-items: center; font-size: 22px; background: #eef3ff; color: var(--tq-blue); }
    .intro h2 { margin: 0; font-size: 18px; font-weight: 750; letter-spacing: -0.3px; }
    .intro p { margin: 2px 0 0; font-size: 13px; color: var(--tq-muted); }
    .tq-card ion-input:last-child, .tq-card ion-select:last-child { margin-bottom: 0; }
    .pw { margin-bottom: 6px; }
    .gen { background: none; border: 0; padding: 4px 2px; color: var(--tq-blue); font-weight: 600; font-size: 13px; display: inline-flex; gap: 6px; align-items: center; }
    .muted { margin: 0; font-size: 13.5px; color: var(--tq-muted); }
    .submit { margin-top: 18px; }
  `,
})
export class SchoolFormPage {
  private api = inject(ApiService);
  protected ui = inject(UiService);
  private nav = inject(NavController);
  private alerts = inject(AlertController);
  protected plans = signal<any[]>([]);
  protected plansLoaded = signal(false);
  protected busy = signal(false);
  protected gen = makePassword;
  protected f: SchoolDraft = { name: '', code: '', city: '', state: 'Tamil Nadu', phone: '', planId: '', adminName: '', adminEmail: '', adminPassword: '' };

  constructor() {
    const cached = this.api.peek('/plans');
    if (cached) this.setPlans(cached.data.items);
    this.api.get('/plans').then((r) => this.setPlans(r.data.items)).catch(() => {}).finally(() => this.plansLoaded.set(true));
  }

  private setPlans(items: any[]) {
    const active = (items || []).filter((p) => p.isActive !== false);
    this.plans.set(active);
    if (!this.f.planId && active.length === 1) this.f.planId = active[0]._id;
  }

  async save() {
    const f = this.f;
    const required: [keyof SchoolDraft, string][] = [['name', 'School name'], ['code', 'School code'], ['planId', 'Plan'], ['adminName', 'Admin name'], ['adminEmail', 'Admin email']];
    const missing = required.find(([k]) => !String(f[k] || '').trim());
    if (missing) return this.ui.toast(`${missing[1]} is required`, 'danger');
    if (!/^\S+@\S+\.\S+$/.test(f.adminEmail.trim())) return this.ui.toast('Enter a valid admin email', 'danger');
    if ((f.adminPassword || '').length < 10) return this.ui.toast('Admin password must be at least 10 characters', 'danger');

    this.busy.set(true);
    try {
      const body = { ...f, name: f.name.trim(), code: f.code.trim().toUpperCase(), adminEmail: f.adminEmail.trim().toLowerCase() };
      await this.api.post('/schools', body);
      const a = await this.alerts.create({
        header: 'School created',
        subHeader: `${body.name} is ready.`,
        message: `School Admin login\nEmail: ${body.adminEmail}\nPassword: ${f.adminPassword}\n\nShare these details with the school. The password is not shown again.`,
        cssClass: 'tq-credentials',
        buttons: [
          { text: 'Copy details', handler: () => { navigator.clipboard?.writeText(`Smart School AI – ${body.name}\nSchool Admin email: ${body.adminEmail}\nPassword: ${f.adminPassword}`).then(() => this.ui.toast('Copied', 'success')).catch(() => {}); return true; } },
          { text: 'Done', role: 'confirm' },
        ],
      });
      await a.present();
      await a.onDidDismiss();
      this.nav.back();
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
