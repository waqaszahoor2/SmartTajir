// SMART TAJIR local encrypted vault.
//
// Architecture (owner's rule):
// - Internet is used ONLY for (1) Supabase sign-in identity and
//   (2) Google Drive encrypted backup upload/download.
// - ALL shop data lives locally, encrypted with AES-256-GCM.
// - The encryption key comes from the owner's backup password
//   (PBKDF2-SHA256, 600,000 iterations). The password is never stored
//   and never sent anywhere. Without it the .enc file cannot be opened
//   by any tool — only this app with the correct password can read it.
// - Default folder: the browser's private app folder (OPFS) named
//   SMART-TAJIR, created automatically. The owner can also assign any
//   folder on the device (File System Access API, where supported);
//   otherwise the encrypted file downloads for manual Drive upload.
//
// Stolen-device recovery: on a new device, sign in (Supabase), download
// the latest .enc backup from Google Drive, enter the backup password in
// Settings -> Backup -> Restore. All shop data comes back. If the backup
// password is forgotten, nobody — including us — can decrypt the backup.

const MAGIC = 'STBK1';
const ITERATIONS = 600_000;

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptSnapshot(data: unknown, password: string): Promise<Blob> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const plain = new TextEncoder().encode(
    JSON.stringify({ app: 'SMART TAJIR', version: 1, savedAt: new Date().toISOString(), data }),
  );
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plain),
  );
  const magic = new TextEncoder().encode(MAGIC);
  const out = new Uint8Array(magic.length + salt.length + iv.length + cipher.length);
  out.set(magic, 0);
  out.set(salt, magic.length);
  out.set(iv, magic.length + salt.length);
  out.set(cipher, magic.length + salt.length + iv.length);
  return new Blob([out], { type: 'application/octet-stream' });
}

export async function decryptSnapshot(file: Blob, password: string): Promise<unknown> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const magic = new TextDecoder().decode(buf.slice(0, MAGIC.length));
  if (magic !== MAGIC) throw new Error('Yeh SMART TAJIR backup file nahi hai');
  const salt = buf.slice(MAGIC.length, MAGIC.length + 16);
  const iv = buf.slice(MAGIC.length + 16, MAGIC.length + 28);
  const cipher = buf.slice(MAGIC.length + 28);
  const key = await deriveKey(password, salt);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      cipher as BufferSource,
    );
  } catch {
    throw new Error('Backup password ghalat hai ya file kharab hai');
  }
  const parsed = JSON.parse(new TextDecoder().decode(plain)) as { data: unknown };
  return parsed.data;
}

export function backupFileName(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `smart-tajir-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.enc`;
}

/** Default private folder (OPFS/SMART-TAJIR), created automatically. */
export async function saveToDefaultFolder(blob: Blob, name: string): Promise<string> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle('SMART-TAJIR', { create: true });
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
  return `SMART-TAJIR/${name}`;
}

export async function listDefaultFolder(): Promise<string[]> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('SMART-TAJIR', { create: true });
    const names: string[] = [];
    const iter = (dir as unknown as { values(): AsyncIterable<{ name: string }> }).values();
    for await (const entry of iter) names.push(entry.name);
    return names.sort().reverse();
  } catch {
    return [];
  }
}

export async function readFromDefaultFolder(name: string): Promise<Blob> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle('SMART-TAJIR');
  const handle = await dir.getFileHandle(name);
  return handle.getFile();
}

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: () => Promise<{
    name: string;
    getFileHandle: (
      name: string,
      opts?: { create?: boolean },
    ) => Promise<{
      createWritable: () => Promise<{
        write: (data: Blob) => Promise<void>;
        close: () => Promise<void>;
      }>;
    }>;
  }>;
}

export function folderPickerSupported(): boolean {
  return typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function';
}

/** Owner-assigned folder on the device. Returns folder/file label. */
export async function saveToChosenFolder(blob: Blob, name: string): Promise<string> {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (!picker) throw new Error('Is browser mein folder choose nahi ho sakta — file download kar lein');
  const dir = await picker();
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
  return `${dir.name}/${name}`;
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
