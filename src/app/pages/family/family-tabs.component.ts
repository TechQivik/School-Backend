import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { IonIcon } from '@ionic/angular';
import { AiService } from '../../core/ai.service';

/** Bottom tab bar for parents and students, with a raised "Ask Qivi" AI button in the middle. */
@Component({
  selector: 'app-family-tabs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonIcon],
  template: `
    <nav class="bar" aria-label="Main">
      <a routerLink="/home" [class.on]="is('/home')"><ion-icon [name]="is('/home') ? 'home' : 'home-outline'" /><span>Home</span></a>
      <a routerLink="/learn" [class.on]="is('/learn')"><ion-icon [name]="is('/learn') ? 'game-controller' : 'game-controller-outline'" /><span>Learn</span></a>
      @if (ai.enabled()) {
        <a routerLink="/ai" class="mid" [class.on]="is('/ai')" aria-label="Ask Qivi">
          <span class="orb"><ion-icon name="sparkles" /></span><span>Ask Qivi</span>
        </a>
      }
      <a routerLink="/m/notifications" [class.on]="is('/m/notifications')"><ion-icon [name]="is('/m/notifications') ? 'notifications' : 'notifications-outline'" /><span>Notices</span></a>
      <a routerLink="/profile" [class.on]="is('/profile')"><ion-icon [name]="is('/profile') ? 'person-circle' : 'person-circle-outline'" /><span>Me</span></a>
    </nav>
  `,
  styles: `
    :host { display: block; }
    .bar { display: flex; align-items: flex-end; justify-content: space-around; gap: 2px; padding: 8px 8px calc(8px + env(safe-area-inset-bottom));
      background: rgba(255, 255, 255, 0.94); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
      border-top: 1px solid rgba(15, 23, 42, 0.06); box-shadow: 0 -8px 24px rgba(15, 23, 42, 0.06); }
    a { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 3px; text-decoration: none; color: #94a3b8; font-size: 11px; font-weight: 600; padding: 4px 0; position: relative; }
    a ion-icon { font-size: 23px; }
    a.on { color: var(--tq-blue); }
    a.on:not(.mid)::after { content: ''; position: absolute; top: -8px; width: 22px; height: 3px; border-radius: 0 0 4px 4px; background: var(--tq-blue); }
    .mid { margin-top: -26px; color: var(--tq-text); }
    .orb { width: 58px; height: 58px; border-radius: 20px; display: grid; place-items: center; color: #fff; font-size: 26px;
      background: linear-gradient(135deg, #7c3aed 0%, #1447e6 55%, #1ea7ff 100%); box-shadow: 0 10px 24px rgba(91, 33, 182, 0.35); border: 3px solid #fff;
      animation: glow 3s ease-in-out infinite; }
    .mid.on .orb { transform: translateY(-2px); }
    @keyframes glow { 0%, 100% { box-shadow: 0 10px 24px rgba(91, 33, 182, 0.35); } 50% { box-shadow: 0 10px 30px rgba(30, 167, 255, 0.55); } }
  `,
})
export class FamilyTabsComponent {
  protected ai = inject(AiService);
  private router = inject(Router);
  private url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), { initialValue: this.router.url });
  private path = computed(() => this.url().split('?')[0]);
  protected is(p: string) {
    const u = this.path();
    return p === '/m/notifications' ? u.startsWith(p) : u === p || (p !== '/home' && u.startsWith(p + '/'));
  }
}
