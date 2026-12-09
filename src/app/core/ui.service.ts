import { Injectable, inject } from '@angular/core';
import { ActionSheetController, AlertController, ToastController } from '@ionic/angular';

@Injectable({ providedIn: 'root' })
export class UiService {
  private toastCtrl = inject(ToastController);
  private alertCtrl = inject(AlertController);
  private sheetCtrl = inject(ActionSheetController);

  /** Small pop-up form with several inputs. Returns the values, or null if cancelled. */
  async form(header: string, inputs: { name: string; label: string; type?: 'text' | 'number' | 'date' | 'password' | 'email'; value?: string | number; placeholder?: string }[], okText = 'Save', message?: string): Promise<Record<string, string> | null> {
    const a = await this.alertCtrl.create({
      header,
      message,
      cssClass: 'tq-form-alert',
      inputs: inputs.map((i) => ({ name: i.name, type: i.type || 'text', value: i.value ?? '', placeholder: i.placeholder || i.label, label: i.label, attributes: { 'aria-label': i.label } })),
      buttons: [{ text: 'Cancel', role: 'cancel' }, { text: okText, role: 'confirm' }],
    });
    await a.present();
    const r = await a.onDidDismiss();
    if (r.role !== 'confirm') return null;
    const v = r.data?.values || {};
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x ?? '').trim()]));
  }

  /** Pick one option from a bottom sheet. Returns the chosen value, or null. */
  async choose<T = string>(header: string, options: { text: string; value: T; role?: 'destructive' }[]): Promise<T | null> {
    return new Promise<T | null>(async (resolve) => {
      const s = await this.sheetCtrl.create({
        header,
        buttons: [...options.map((o) => ({ text: o.text, role: o.role, handler: () => resolve(o.value) })), { text: 'Cancel', role: 'cancel', handler: () => resolve(null) }],
      });
      s.onDidDismiss().then(() => resolve(null));
      await s.present();
    });
  }

  async toast(message: string, color: 'success' | 'danger' | 'medium' = 'medium') {
    // Top of the screen, so a message never covers the + button or the Save button at the bottom.
    const t = await this.toastCtrl.create({ message, color, duration: 2200, position: 'top', buttons: [{ icon: 'close-outline', role: 'cancel' }] });
    await t.present();
  }

  error(e: unknown) {
    return this.toast(e instanceof Error ? e.message : 'Something went wrong.', 'danger');
  }

  async confirm(header: string, message: string, okText = 'OK'): Promise<boolean> {
    const a = await this.alertCtrl.create({
      header,
      message,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: okText, role: 'confirm' },
      ],
    });
    await a.present();
    return (await a.onDidDismiss()).role === 'confirm';
  }

  async prompt(header: string, placeholder: string, message?: string): Promise<string | null> {
    const a = await this.alertCtrl.create({
      header,
      message,
      inputs: [{ name: 'value', placeholder }],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'OK', role: 'confirm' },
      ],
    });
    await a.present();
    const r = await a.onDidDismiss();
    return r.role === 'confirm' ? (r.data?.values?.value ?? '').trim() || null : null;
  }
}
