import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import {
  AlertController, IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonInput, IonInputPasswordToggle, IonSegment,
  IonSegmentButton, IonSpinner, IonTitle, IonToolbar, ModalController, NavController,
} from '@ionic/angular';
import { PickedStudent, StudentPickerComponent } from './student-picker.component';
import { ApiService } from '../../core/api.service';
import { UiService } from '../../core/ui.service';
import { roleLabel } from '../../core/format';

type Role = 'TEACHER' | 'PARENT' | 'STUDENT';

/** Strong, easy-to-type password: no look-alike characters (0/O, 1/l/I). */
function makePassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint32Array(12));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

@Component({
  selector: 'app-user-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonHeader, IonToolbar, IonButtons, IonBackButton, IonTitle, IonContent, IonSegment, IonSegmentButton, IonInput,
    IonInputPasswordToggle, IonButton, IonIcon, IonSpinner],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar">
        <ion-buttons slot="start"><ion-back-button defaultHref="/users" text="" /></ion-buttons>
        <ion-title>Create login</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <form class="tq-page" (ngSubmit)="save()">
        <div class="intro">
          <div class="ico"><ion-icon name="person-circle-outline" /></div>
          <div><h2>New {{ label() }} login</h2><p>They will sign in to the app with this email and password.</p></div>
        </div>

        <div class="tq-card tq-pad">
          <div class="lbl">Account type</div>
          <ion-segment class="tq-segment" [value]="role()" (ionChange)="role.set($any($event.detail.value))">
            <ion-segment-button value="TEACHER">Teacher</ion-segment-button>
            <ion-segment-button value="PARENT">Parent</ion-segment-button>
            <ion-segment-button value="STUDENT">Student</ion-segment-button>
          </ion-segment>

          <div class="gap"></div>
          <ion-input class="tq-input" fill="outline" label="Full name *" labelPlacement="floating" name="name" [(ngModel)]="name" autocapitalize="words" />
          <ion-input class="tq-input" fill="outline" label="Email *" labelPlacement="floating" type="email" inputmode="email" name="email" [(ngModel)]="email" />
          <ion-input class="tq-input pw" fill="outline" label="Password * (10+ characters)" labelPlacement="floating" type="password" name="password" [(ngModel)]="password">
            <ion-input-password-toggle slot="end" />
          </ion-input>
          <button type="button" class="gen" (click)="generate()"><ion-icon name="refresh-outline" /> Generate a strong password</button>
          @if (role() === 'PARENT') {
            <div class="gap"></div>
            <ion-input class="tq-input" fill="outline" label="Phone number" labelPlacement="floating" type="tel" inputmode="tel" name="phone" [(ngModel)]="phone" />
          }
        </div>

        @if (role() !== 'TEACHER') {
          <div class="tq-section-title">{{ role() === 'PARENT' ? 'Children' : 'Student record' }}</div>
          <div class="tq-card tq-pad">
            @if (kids().length) {
              <div class="chips">
                @for (k of kids(); track k._id) {
                  <button type="button" class="chip" (click)="removeKid(k)">{{ k.name }} <ion-icon name="close-circle" /></button>
                }
              </div>
            } @else {
              <p class="muted">{{ role() === 'PARENT' ? 'Link this parent to their children so they only see their own child’s fees, homework and leave.' : 'Link this login to the student’s record.' }}</p>
            }
            <ion-button fill="outline" class="pick" (click)="pickKids()"><ion-icon slot="start" name="people-outline" /> {{ kids().length ? 'Change' : role() === 'PARENT' ? 'Choose children' : 'Choose student' }}</ion-button>
          </div>
        }

        <ion-button class="tq-btn tq-btn-gradient submit" expand="block" type="submit" [disabled]="busy()">
          @if (busy()) { <ion-spinner name="crescent" /> } @else { Create login }
        </ion-button>
      </form>
    </ion-content>
  `,
  styles: `
    .intro { display: flex; gap: 12px; align-items: center; margin: 4px 2px 14px; }
    .intro .ico { width: 46px; height: 46px; border-radius: 14px; display: grid; place-items: center; font-size: 24px; background: #eef3ff; color: var(--tq-blue); }
    .intro h2 { margin: 0; font-size: 18px; font-weight: 750; letter-spacing: -0.3px; }
    .intro p { margin: 2px 0 0; font-size: 13px; color: var(--tq-muted); }
    .lbl { font-size: 13px; font-weight: 600; color: #334155; margin: 0 0 8px 2px; }
    .gap { height: 16px; }
    .pw { margin-bottom: 6px; }
    .gen { background: none; border: 0; padding: 4px 2px; color: var(--tq-blue); font-weight: 600; font-size: 13px; display: inline-flex; gap: 6px; align-items: center; }
    .submit { margin-top: 16px; }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    .chip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 999px; border: 0; background: #e8efff; color: var(--tq-blue); font-weight: 600; font-size: 13px; }
    .muted { margin: 0 0 12px; font-size: 13.5px; color: var(--tq-muted); line-height: 1.45; }
    .pick { --border-radius: 10px; text-transform: none; font-weight: 600; margin: 0; }
  `,
})
export class UserFormPage {
  private api = inject(ApiService);
  private ui = inject(UiService);
  private nav = inject(NavController);
  private alerts = inject(AlertController);
  private modals = inject(ModalController);
  protected kids = signal<PickedStudent[]>([]);
  protected phone = '';
  private initialRole = inject(ActivatedRoute).snapshot.queryParamMap.get('role') as Role | null;

  protected role = signal<Role>(this.initialRole && ['TEACHER', 'PARENT', 'STUDENT'].includes(this.initialRole) ? this.initialRole : 'TEACHER');
  protected busy = signal(false);
  protected name = '';
  protected email = '';
  protected password = '';
  protected label = () => roleLabel(this.role()).toLowerCase();

  generate() {
    this.password = makePassword();
    this.ui.toast('Password generated. Tap the eye icon to see it.');
  }

  async pickKids() {
    const m = await this.modals.create({
      component: StudentPickerComponent,
      componentProps: { title: this.role() === 'PARENT' ? 'Choose children' : 'Choose student', multiple: this.role() === 'PARENT', initial: this.kids() },
    });
    await m.present();
    const { data, role } = await m.onWillDismiss();
    if (role === 'confirm') this.kids.set(data || []);
  }

  removeKid(k: PickedStudent) {
    this.kids.update((l) => l.filter((x) => x._id !== k._id));
  }

  async save() {
    const name = this.name.trim();
    const email = this.email.trim().toLowerCase();
    if (!name) return this.ui.toast('Full name is required', 'danger');
    if (!/^\S+@\S+\.\S+$/.test(email)) return this.ui.toast('Enter a valid email address', 'danger');
    if (this.password.length < 10) return this.ui.toast('Password must be at least 10 characters', 'danger');

    this.busy.set(true);
    try {
      const role = this.role();
      const body: Record<string, any> = { name, email, password: this.password, role };
      if (role !== 'TEACHER') body['studentIds'] = (role === 'STUDENT' ? this.kids().slice(0, 1) : this.kids()).map((k) => k._id);
      if (role === 'PARENT' && this.phone.trim()) body['phone'] = this.phone.trim();
      const r = await this.api.post('/school/users', body);
      await this.showCredentials(name, email, this.password, (r.data.children || []).map((c: any) => c.name));
      this.nav.back();
    } catch (e: any) {
      this.ui.error(e?.status === 409 ? new Error('A user with this email already exists.') : e);
    } finally {
      this.busy.set(false);
    }
  }

  /** Show the login details once so the admin can share them with the teacher / parent. */
  private async showCredentials(name: string, email: string, password: string, children: string[] = []) {
    const text = `Smart School AI login for ${name}\nEmail: ${email}\nPassword: ${password}\nDownload the app and sign in with these details.`;
    const a = await this.alerts.create({
      header: 'Login created',
      subHeader: `${name} can now sign in.`,
      message: `Email: ${email}\nPassword: ${password}${children.length ? `\nLinked to: ${children.join(', ')}` : ''}\n\nShare these details with them now. The password is not shown again.`,
      cssClass: 'tq-credentials',
      buttons: [
        { text: 'Copy details', handler: () => { navigator.clipboard?.writeText(text).then(() => this.ui.toast('Copied', 'success')).catch(() => {}); return true; } },
        { text: 'Done', role: 'confirm' },
      ],
    });
    await a.present();
    await a.onDidDismiss();
  }
}
