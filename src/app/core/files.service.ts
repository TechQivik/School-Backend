import { Injectable, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { ApiService } from './api.service';

/** Saves a file from the server. Phone: stores it and opens the share sheet (open in PDF viewer, save, WhatsApp …). Web: normal download. */
@Injectable({ providedIn: 'root' })
export class FilesService {
  private api = inject(ApiService);

  async downloadAndOpen(path: string, fallbackName: string, title = 'Document'): Promise<string> {
    const { blob, name } = await this.api.download(path, fallbackName);
    if (!Capacitor.isNativePlatform()) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      return name;
    }
    const data = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] || '');
      r.onerror = () => reject(new Error('Could not read the file.'));
      r.readAsDataURL(blob);
    });
    const saved = await Filesystem.writeFile({ path: name, data, directory: Directory.Cache });
    await Share.share({ title, files: [saved.uri], dialogTitle: `Open or save ${name}` }).catch(() => undefined); // closing the sheet is fine
    return name;
  }
}
