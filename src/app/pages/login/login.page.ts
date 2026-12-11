import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { IonButton, IonContent, IonIcon, IonInput, IonInputPasswordToggle, IonSpinner, NavController } from '@ionic/angular';
import { AuthService } from '../../core/auth.service';
import { APP_NAME, APP_VERSION, COMPANY, TAGLINE } from '../../core/config';

@Component({
  selector: 'app-login',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonContent, IonInput, IonInputPasswordToggle, IonButton, IonSpinner, IonIcon],
  template: `
    <ion-content [fullscreen]="true" [scrollY]="true">
      <div class="bg">
        <span class="orb o1"></span><span class="orb o2"></span><span class="orb o3"></span>
      </div>

      <div class="wrap">
        <div class="hero">
          <div class="badge"><img src="brand/logo-tq.png" [alt]="appName + ' logo'" /></div>
          <div class="appname">{{ appName }}</div>
          <div class="appsub">School management · Parents · Teachers</div>
        </div>
        <div class="card">

          <h1>Welcome back</h1>
          <p class="sub">Sign in with the email and password provided by your school or administrator.</p>

          <form (ngSubmit)="submit()" novalidate>
            <label class="lbl" for="email">Email address</label>
            <ion-input id="email" class="tq-input" fill="outline" type="email" inputmode="email" autocomplete="username"
              placeholder="you@school.com" name="email" [(ngModel)]="email" [disabled]="busy()" (ionInput)="error.set('')">
              <ion-icon slot="start" name="mail-outline" aria-hidden="true" />
            </ion-input>

            <label class="lbl" for="password">Password</label>
            <ion-input id="password" class="tq-input" fill="outline" type="password" autocomplete="current-password"
              placeholder="Enter your password" name="password" [(ngModel)]="password" [disabled]="busy()" (ionInput)="error.set('')">
              <ion-icon slot="start" name="lock-closed-outline" aria-hidden="true" />
              <ion-input-password-toggle slot="end" />
            </ion-input>

            @if (error()) {
              <div class="error" role="alert"><ion-icon name="alert-circle-outline" />{{ error() }}</div>
            }

            <ion-button class="tq-btn tq-btn-gradient submit" expand="block" type="submit" [disabled]="busy()">
              @if (busy()) { <ion-spinner name="crescent" /> <span class="ml">Signing in…</span> } @else { Sign in }
            </ion-button>
          </form>

          <div class="secure"><ion-icon name="shield-checkmark-outline" /> Secure sign-in for admins, teachers and parents</div>
        </div>

        <footer>
          <div class="madeby">A product of</div>
          <img class="wordmark" src="brand/logo-techqivik.png" [alt]="company + ' logo'" />
          <div>© {{ year }} {{ company }} · {{ tagline }}</div>
          <div class="ver">Version {{ version }}</div>
        </footer>
      </div>
    </ion-content>
  `,
  styles: `
    ion-content { --background: #f3f5fa; }
    .bg { position: absolute; inset: 0 0 auto 0; height: 46%; min-height: 300px; background: var(--tq-gradient); overflow: hidden;
      border-bottom-left-radius: 36px; border-bottom-right-radius: 36px; }
    .orb { position: absolute; border-radius: 50%; }
    .o1 { width: 320px; height: 320px; right: -120px; top: -140px; background: rgba(255, 255, 255, 0.08); }
    .o2 { width: 180px; height: 180px; left: -60px; bottom: -70px; background: rgba(30, 167, 255, 0.25); }
    .o3 { width: 90px; height: 90px; right: 18%; bottom: 18%; background: rgba(34, 197, 94, 0.25); }

    .wrap { position: relative; min-height: 100%; display: flex; flex-direction: column; justify-content: center; align-items: center;
      padding: calc(28px + env(safe-area-inset-top)) 18px calc(18px + env(safe-area-inset-bottom)); }
    .card { width: 100%; max-width: 420px; background: #fff; border-radius: 24px; padding: 28px 22px 22px;
      box-shadow: 0 24px 60px rgba(11, 23, 64, 0.18); border: 1px solid rgba(230, 233, 242, 0.8); }
    .hero { display: flex; flex-direction: column; align-items: center; margin-bottom: 18px; color: #fff; text-align: center; }
    .badge { width: 104px; height: 104px; border-radius: 30px; background: radial-gradient(circle at 50% 40%, #ffffff 0%, #e9f0ff 100%); display: grid; place-items: center;
      box-shadow: 0 18px 40px rgba(3, 15, 60, 0.35), inset 0 0 0 1px rgba(255, 255, 255, 0.7); animation: pop 0.5s cubic-bezier(0.2, 0.9, 0.3, 1.3) both; }
    .badge img { width: 84px; height: auto; }
    @keyframes pop { from { transform: scale(0.7); opacity: 0; } to { transform: none; opacity: 1; } }
    .appname { margin-top: 14px; font-size: 24px; font-weight: 800; letter-spacing: -0.5px; }
    .appsub { margin-top: 2px; font-size: 13px; opacity: 0.85; }
    .madeby { font-size: 11px; text-transform: uppercase; letter-spacing: 1.2px; color: #94a3b8; margin-bottom: 6px; }
    .wordmark { display: block; width: 150px; height: auto; margin: 0 auto 10px; opacity: 0.95; }
    .product { margin: 12px auto 0; width: fit-content; display: flex; align-items: center; gap: 8px; padding: 6px 12px; border-radius: 999px;
      background: #eef3ff; color: var(--tq-blue); font-size: 12px; font-weight: 650; letter-spacing: 0.3px; }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--tq-green); box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.2); }
    h1 { margin: 22px 0 6px; font-size: 24px; font-weight: 750; letter-spacing: -0.5px; color: var(--tq-text); }
    .sub { margin: 0 0 22px; color: var(--tq-muted); font-size: 14px; line-height: 1.5; }
    .lbl { display: block; font-size: 13px; font-weight: 600; color: #334155; margin: 0 0 6px 2px; }
    ion-input ion-icon { color: #94a3b8; margin-right: 6px; }
    .error { display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; margin: -2px 0 14px; border-radius: 12px;
      background: #fdecec; color: #b91c1c; font-size: 13px; font-weight: 500; }
    .error ion-icon { font-size: 18px; flex: 0 0 18px; }
    .submit { margin: 6px 0 0; }
    .ml { margin-left: 8px; }
    .secure { display: flex; gap: 6px; align-items: center; justify-content: center; margin-top: 16px; font-size: 12px; color: #94a3b8; text-align: center; }
    .secure ion-icon { color: var(--tq-green); font-size: 15px; flex: 0 0 15px; }
    footer { margin-top: 22px; text-align: center; font-size: 12px; color: #94a3b8; }
    .ver { margin-top: 4px; font-size: 11px; }
  `,
})
export class LoginPage {
  private auth = inject(AuthService);
  private nav = inject(NavController);
  private router = inject(Router);
  protected appName = APP_NAME;
  protected company = COMPANY;
  protected tagline = TAGLINE;
  protected version = APP_VERSION;
  protected year = new Date().getFullYear();
  protected busy = signal(false);
  protected error = signal('');
  protected email = '';
  protected password = '';

  ionViewWillEnter() {
    // e.g. "This school has been suspended…" or the maintenance message, after the server ended the session.
    if (this.auth.notice()) this.error.set(this.auth.notice());
  }

  async submit() {
    const email = this.email.trim();
    if (!email || !this.password) return this.error.set('Please enter your email and password.');
    if (!/^\S+@\S+\.\S+$/.test(email)) return this.error.set('Please enter a valid email address.');
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.login(email, this.password);
      this.password = '';
      // Fresh screen stack for the new user (no screens from the previous login are reused).
      await this.nav.navigateRoot(this.auth.homeUrl(), { animated: false });
    } catch (e: any) {
      this.error.set(e?.message || 'Sign in failed. Please try again.');
    } finally {
      this.busy.set(false);
    }
  }
}
