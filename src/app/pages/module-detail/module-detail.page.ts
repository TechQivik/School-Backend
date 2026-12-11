import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
  ActionSheetController, IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonSpinner, IonTitle, IonToolbar, NavController,
} from '@ionic/angular';
import { FamilyService } from '../../core/family.service';
import { ApiService } from '../../core/api.service';
import { AiService } from '../../core/ai.service';
import { AuthService } from '../../core/auth.service';
import { UiService } from '../../core/ui.service';
import { REF_KEYS, REF_SOURCES, RecordAction, can, findModule, formatValue, labelFor, recordTitle, refSourcesOf, showField } from '../../core/modules';
import { NamesService } from '../../core/names.service';
import { FilesService } from '../../core/files.service';
import { chipClass, initials, tint } from '../../core/format';

const HIDDEN = new Set(['_id', '__v', 'schoolId', 'branchId', 'createdBy', 'updatedAt', 'decidedBy', 'signatures', 'readBy']);

@Component({
  selector: 'app-module-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonButtons, IonBackButton, IonTitle, IonContent, IonButton, IonIcon, IonSpinner],
  template: `
    <ion-header class="tq-header ion-no-border">
      <ion-toolbar class="tq-toolbar">
        <ion-buttons slot="start"><ion-back-button [defaultHref]="'/m/' + mod?.key" text="" /></ion-buttons>
        <ion-title>{{ mod?.title }}</ion-title>
        <ion-buttons slot="end">
          @if (canEdit()) {
            <ion-button (click)="edit()" aria-label="Edit"><ion-icon slot="icon-only" name="create-outline" /></ion-button>
          }
          @if (canDelete()) {
            <ion-button (click)="remove()" aria-label="Delete"><ion-icon slot="icon-only" name="trash-outline" /></ion-button>
          }
        </ion-buttons>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <div class="tq-page">
        @if (!item() && !error()) {
          <div class="tq-empty"><ion-spinner /></div>
        } @else if (error()) {
          <div class="tq-card tq-empty"><div class="ico err"><ion-icon name="alert-circle-outline" /></div><h3>Couldn’t open this record</h3><p>{{ error() }}</p></div>
        } @else {
          <section class="head tq-card">
            <div class="tq-avatar big" [style.background]="tone().bg" [style.color]="tone().fg">{{ ini() }}</div>
            <div class="grow">
              <h2>{{ titleText() }}</h2>
              <div class="meta">Added {{ fmt(item().createdAt) }}</div>
            </div>
            @if (mod!.badgeField && item()[mod!.badgeField] !== undefined) {
              <span [class]="'tq-chip ' + chip(item()[mod!.badgeField])">{{ fmt(item()[mod!.badgeField]) }}</span>
            }
          </section>

          <div class="tq-section-title">Details</div>
          <section class="tq-card fields">
            @for (k of keys(); track k) {
              <div class="field">
                <div class="k">{{ label(k) }}</div>
                @if (rows(k); as list) {
                  @if (list.length) {
                    <div class="rows">
                      @for (r of list; track $index) { <div class="rw">{{ r }}</div> }
                    </div>
                  } @else { <div class="v">—</div> }
                } @else {
                  <div class="v">{{ show(k) }}</div>
                }
              </div>
            }
            @if (signedCount() !== null) {
              <div class="field">
                <div class="k">Parent signatures</div>
                <div class="v">{{ signedCount() }}{{ mySigned() ? ' · signed by you ✓' : '' }}</div>
              </div>
            }
            <div class="field">
              <div class="k">Record ID</div>
              <div class="v mono">{{ item()._id }}</div>
            </div>
          </section>

          @if (canTranslate()) {
            <section class="tq-card trn">
              <div class="trh">
                <span class="tri"><ion-icon name="language-outline" /></span>
                <div class="grow"><b>Read in Tamil</b><small>Translated by Qivi AI</small></div>
                <ion-button size="small" fill="clear" (click)="translate()" [disabled]="trBusy()">{{ tamil() ? (showTa() ? 'Hide' : 'Show') : trBusy() ? 'Translating…' : 'தமிழில் படிக்க' }}</ion-button>
              </div>
              @if (showTa() && tamil()) { <div class="trt">{{ tamil() }}</div> }
            </section>
          }

          @if (canDecideLeave() || canSignHomework() || extra().length) {
            <div class="tq-section-title">Actions</div>
            <div class="actions">
              @for (a of extra(); track a.key) {
                <ion-button class="tq-btn" [class.tq-btn-gradient]="a.primary" [fill]="a.primary ? 'solid' : 'outline'" expand="block" (click)="runAction(a.key)" [disabled]="acting()">
                  <ion-icon slot="start" [name]="a.icon" /> {{ a.label }}
                </ion-button>
              }
              @if (canDecideLeave()) {
                <ion-button class="tq-btn" expand="block" color="success" (click)="decide('APPROVED')"><ion-icon slot="start" name="checkmark-circle" /> Approve leave</ion-button>
                <ion-button class="tq-btn" expand="block" color="danger" fill="outline" (click)="decide('REJECTED')"><ion-icon slot="start" name="close-circle" /> Reject leave</ion-button>
              }
              @if (canSignHomework()) {
                <ion-button class="tq-btn tq-btn-gradient" expand="block" (click)="sign()"><ion-icon slot="start" name="create-outline" /> Sign homework</ion-button>
              }
            </div>
          }
        }
      </div>
    </ion-content>
  `,
  styles: `
    .head { display: flex; align-items: center; gap: 14px; padding: 16px; }
    .tq-avatar.big { width: 54px; height: 54px; flex-basis: 54px; border-radius: 16px; font-size: 18px; }
    .grow { flex: 1; min-width: 0; }
    h2 { margin: 0; font-size: 19px; font-weight: 750; letter-spacing: -0.3px; word-break: break-word; }
    .meta { font-size: 13px; color: var(--tq-muted); margin-top: 4px; }
    .fields { padding: 4px 16px; }
    .field { padding: 12px 0; }
    .field + .field { border-top: 1px solid var(--tq-border); }
    .k { font-size: 12px; font-weight: 600; color: var(--tq-muted); text-transform: uppercase; letter-spacing: 0.4px; }
    .v { font-size: 15px; font-weight: 500; margin-top: 4px; white-space: pre-wrap; word-break: break-word; }
    .mono { font-family: ui-monospace, monospace; font-size: 13px; user-select: all; color: #334155; }
    .actions { display: grid; gap: 10px; }
    .rows { display: grid; gap: 6px; margin-top: 6px; }
    .rw { padding: 8px 10px; border-radius: 10px; background: #f8fafc; border: 1px solid var(--tq-border); font-size: 14px; }
    .ico.err { background: #fdecec; color: #dc2626; }
    .trn { margin-top: 14px; padding: 12px 14px; }
    .trh { display: flex; align-items: center; gap: 12px; }
    .trh b { display: block; font-size: 14.5px; }
    .trh small { font-size: 12px; color: var(--tq-muted); }
    .tri { width: 38px; height: 38px; border-radius: 12px; display: grid; place-items: center; color: #fff; font-size: 19px; background: var(--fx-ai); }
    .trt { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--tq-border); white-space: pre-line; font-size: 15px; line-height: 1.6; }
  `,
})
export class ModuleDetailPage {
  private api = inject(ApiService);
  protected ai = inject(AiService);
  protected tamil = signal('');
  protected showTa = signal(false);
  protected trBusy = signal(false);
  /** Notices, homework, activities and events can be read in Tamil when the AI Assistant is on. */
  protected canTranslate = computed(() => this.ai.enabled() && !!this.item() && ['notifications', 'homework', 'daily-activities', 'events'].includes(this.mod?.key || ''));
  private auth = inject(AuthService);
  private ui = inject(UiService);
  private nav = inject(NavController);
  private route = inject(ActivatedRoute);
  private sheet = inject(ActionSheetController);
  protected family = inject(FamilyService);
  protected mod = findModule(this.route.snapshot.paramMap.get('key'));
  private id = this.route.snapshot.paramMap.get('id');

  protected item = signal<any>(null);
  protected error = signal('');
  protected fmt = formatValue;
  protected chip = chipClass;

  private role = computed(() => this.auth.user()?.role);
  private perms = computed(() => this.auth.permissions());
  protected canDelete = computed(() => !!this.item() && can(this.role(), this.perms(), this.mod, 'delete'));
  protected canEdit = computed(() => !!this.item() && !!(this.mod?.editFields?.length || this.mod?.fields.length) && can(this.role(), this.perms(), this.mod, 'edit')
    && !(this.mod?.key === 'exams' && this.item()?.published));
  protected acting = signal(false);
  /** Names for linked records (class, student, subject, teacher, academic year) instead of raw IDs. */
  private namesSvc = inject(NamesService);
  private files = inject(FilesService);
  private names = computed(() => this.namesSvc.names());
  /** Extra actions for this record, mirroring the website (School Admin only on the server). */
  protected extra = computed(() => {
    const it = this.item(), m = this.mod, admin = this.role() === 'SCHOOL_ADMIN';
    const out: { key: RecordAction; label: string; icon: string; primary?: boolean }[] = [];
    if (!it || !m) return out;
    const has = (a: RecordAction) => m.actions?.includes(a);
    if (has('pdf')) out.push({ key: 'pdf', label: 'Download invoice (PDF)', icon: 'download-outline' });
    if (!admin) return out;
    if (has('enroll') && it.status === 'APPROVED') out.push({ key: 'enroll', label: 'Enroll as student', icon: 'person-add-outline', primary: true });
    if (has('publish') && !it.published) out.push({ key: 'publish', label: 'Publish results', icon: 'megaphone-outline', primary: true });
    if (has('generate')) out.push({ key: 'generate', label: 'Generate invoices', icon: 'receipt-outline', primary: true });
    if (has('pay') && it.status !== 'PAID') out.push({ key: 'pay', label: 'Record payment', icon: 'cash-outline', primary: true });
    return out;
  });
  protected canDecideLeave = computed(() => this.mod?.key === 'leaves' && this.item()?.status === 'PENDING' && (this.role() === 'SCHOOL_ADMIN' || this.role() === 'TEACHER'));
  protected canSignHomework = computed(() => this.mod?.key === 'homework' && (this.role() === 'SCHOOL_ADMIN' || (this.role() === 'PARENT' && this.unsignedKids().length > 0)));
  /** Parent's children in this homework's class who have not signed yet. */
  private unsignedKids = computed(() => {
    const it = this.item();
    if (!it || this.mod?.key !== 'homework') return [];
    const signed = new Set((it.signatures || []).map((x: any) => String(x.studentId)));
    return this.family.children().filter((c) => String(c.classId) === String(it.classId) && !signed.has(String(c._id)));
  });
  protected signedCount = computed(() => (this.mod?.key === 'homework' && this.item() ? (this.item().signatures || []).length : null));
  protected mySigned = computed(() => {
    const it = this.item();
    if (!it || this.role() !== 'PARENT') return false;
    const signed = new Set((it.signatures || []).map((x: any) => String(x.studentId)));
    return this.family.children().some((c) => signed.has(String(c._id)));
  });
  protected titleText = computed(() => (this.item() && this.mod ? recordTitle(this.mod, this.item(), this.names()) : ''));
  protected ini = computed(() => initials(this.titleText()));
  protected tone = computed(() => tint(this.titleText()));

  protected keys = computed(() => {
    const it = this.item();
    if (!it || !this.mod) return [];
    const ordered = [...this.mod.fields.map((f) => f.key), ...Object.keys(it)];
    return [...new Set(ordered)].filter((k) => !HIDDEN.has(k) && k !== this.mod!.titleField && k !== this.mod!.badgeField && k !== 'createdAt' && k in it);
  });

  /** Shows names instead of raw ids (the parent's own child, or the linked class / student / subject …). */
  protected show(k: string) {
    const v = this.item()?.[k];
    if ((k === 'applicantId' || k === 'studentId') && this.family.nameOf(v)) return this.family.nameOf(v);
    if (k === 'classId') {
      const c = this.family.children().find((x) => String(x.classId) === String(v) && x.className);
      if (c) return c.className!;
    }
    if (REF_KEYS[k] || k === 'startTime' || k === 'endTime' || k === 'day' || k === 'applicantType' || k === 'applicantName') return showField(k, v, this.names());
    if (k === 'payments' && Array.isArray(v)) return v.length ? v.map((p: any) => `₹${p.amount} · ${p.mode || ''} · ${this.fmt(p.paidAt)}${p.receiptNo ? ' · ' + p.receiptNo : ''}`).join('\n') : '—';
    return this.fmt(v);
  }

  /** Repeating rows (exam subjects, fee components) shown one per line. */
  protected rows(k: string): string[] | null {
    const f = this.mod?.fields.find((x) => x.key === k && x.type === 'lines');
    const v = this.item()?.[k];
    if (!f || !Array.isArray(v)) return null;
    return v.map((row: any) => (f.sub || []).filter((c) => row[c.key] !== undefined && row[c.key] !== null && row[c.key] !== '')
      .map((c) => `${c.label.replace(/ \(₹\)$/, '')}: ${REF_KEYS[c.key] && this.names()[String(row[c.key])] ? this.names()[String(row[c.key])] : this.fmt(row[c.key])}`).join(' · '));
  }

  /** Staff only: look up the names of linked records (lists are cached, so this is quick). */
  private async loadNames() {
    if (this.family.isFamily() || !this.mod) return;
    await this.namesSvc.ensure(refSourcesOf(this.mod));
  }

  protected label(k: string) {
    if (k === 'classId' && this.family.isFamily()) return 'Class';
    return this.mod ? labelFor(this.mod, k) : k;
  }

  ionViewWillEnter() {
    this.load();
    if (this.family.isFamily()) this.family.load();
  }

  async load() {
    if (!this.mod) return this.error.set('Unknown module.');
    try {
      const r = await this.api.get(`/school/${this.mod.path}/${this.id}`);
      this.item.set(r.data.item);
      this.loadNames();
    } catch (e: any) {
      this.error.set(e.message);
    }
  }

  async translate() {
    if (this.tamil()) return this.showTa.update((v) => !v);
    const it = this.item();
    const text = [it.title || it.name, it.body || it.description || it.notes].filter(Boolean).join('\n\n');
    if (!text) return;
    this.trBusy.set(true);
    try {
      this.tamil.set(await this.ai.translate(text, 'ta'));
      this.showTa.set(true);
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.trBusy.set(false);
    }
  }

  edit() {
    this.nav.navigateForward(`/m/${this.mod!.key}/${this.id}/edit`);
  }

  async runAction(key: RecordAction) {
    const it = this.item();
    if (key === 'pdf') {
      this.acting.set(true);
      try {
        const name = await this.files.downloadAndOpen(`/school/fee-invoices/${this.id}/pdf`, 'invoice.pdf', it?.title || 'Invoice');
        await this.ui.toast(`Saved ${name}`, 'success');
      } catch (e) {
        this.ui.error(e);
      } finally {
        this.acting.set(false);
      }
      return;
    }
    let req: Promise<any> | null = null;
    if (key === 'enroll') {
      const classes = this.api.peek(REF_SOURCES.classes.path, { limit: 100 }) || (await this.api.get(REF_SOURCES.classes.path, { limit: 100 }).catch(() => null));
      const list = classes?.data?.items || [];
      if (!list.length) return this.ui.toast(REF_SOURCES.classes.empty, 'danger');
      const classId = await this.ui.choose('Enroll into which class?', list.map((c: any) => ({ text: REF_SOURCES.classes.label(c), value: c._id })));
      if (!classId) return;
      const v = await this.ui.form('Enroll student', [{ name: 'admissionNo', label: 'Admission no *', placeholder: 'Admission no (required)' }], 'Enroll', `${it.applicantName} will be added to Students.`);
      if (!v) return;
      if (!v['admissionNo']) return this.ui.toast('Admission no is required', 'danger');
      req = this.api.post(`/school/admissions/${this.id}/enroll`, { admissionNo: v['admissionNo'], classId });
    } else if (key === 'publish') {
      if (!(await this.ui.confirm('Publish results?', 'Parents and students will see the results. Marks will be locked.', 'Publish'))) return;
      req = this.api.post(`/school/exams/${this.id}/publish`);
    } else if (key === 'generate') {
      if (!(await this.ui.confirm('Generate invoices?', 'Creates fee invoices for every active student in scope. Safe to repeat – no duplicates.', 'Generate'))) return;
      req = this.api.post(`/school/fee-structures/${this.id}/generate`);
    } else if (key === 'pay') {
      const balance = Math.max(0, (it.amount || 0) - (it.discount || 0) - (it.paid || 0));
      const v = await this.ui.form('Record payment', [
        { name: 'amount', label: 'Amount (₹) *', type: 'number', value: balance || '' },
        { name: 'ref', label: 'Reference no (optional)' },
      ], 'Next', `Balance due: ₹${balance.toLocaleString('en-IN')}`);
      if (!v) return;
      const amount = Number(v['amount']);
      if (!(amount > 0)) return this.ui.toast('Enter an amount', 'danger');
      const mode = await this.ui.choose('Paid by', ['CASH', 'UPI', 'CARD', 'ONLINE'].map((m) => ({ text: m, value: m })));
      if (!mode) return;
      req = this.api.post(`/school/fee-invoices/${this.id}/pay`, { amount, mode, ...(v['ref'] ? { ref: v['ref'] } : {}) });
    }
    if (!req) return;
    this.acting.set(true);
    try {
      const r = await req;
      const msg = key === 'pay' && r?.data?.receiptNo ? `Payment recorded. Receipt ${r.data.receiptNo}` : r?.message || ({ enroll: 'Student enrolled', publish: 'Results published', generate: 'Invoices generated', pay: 'Payment recorded', 'decide-leave': 'Done', pdf: 'Saved' } as Record<string, string>)[key];
      await this.ui.toast(msg, 'success');
      this.load();
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.acting.set(false);
    }
  }

  async remove() {
    if (!(await this.ui.confirm('Delete this record?', 'This cannot be undone.', 'Delete'))) return;
    try {
      await this.api.delete(`/school/${this.mod!.path}/${this.id}`);
      await this.ui.toast('Deleted', 'success');
      this.nav.back();
    } catch (e) {
      this.ui.error(e);
    }
  }

  async decide(status: 'APPROVED' | 'REJECTED') {
    try {
      const r = await this.api.patch(`/school/leaves/${this.id}/decision`, { status });
      this.item.set({ ...this.item(), ...r.data.leave });
      await this.ui.toast(status === 'APPROVED' ? 'Leave approved' : 'Leave rejected', 'success');
    } catch (e) {
      this.ui.error(e);
    }
  }

  async sign() {
    let studentId: string | null = null;
    if (this.role() === 'PARENT') {
      const kids = this.unsignedKids();
      if (kids.length === 1) studentId = kids[0]._id;
      else {
        studentId = await new Promise<string | null>(async (resolve) => {
          const a = await this.sheet.create({
            header: 'Sign for which child?',
            buttons: [...kids.map((c) => ({ text: c.name, handler: () => resolve(c._id) })), { text: 'Cancel', role: 'cancel', handler: () => resolve(null) }],
          });
          await a.present();
        });
      }
    } else {
      studentId = await this.ui.prompt('Student ID', 'Paste the student ID');
    }
    if (!studentId) return;
    try {
      await this.api.post(`/school/homework/${this.id}/sign`, { studentId });
      await this.ui.toast('Homework signed', 'success');
      this.load();
    } catch (e) {
      this.ui.error(e);
    }
  }
}
