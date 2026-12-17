// Google sign-in + Google Drive backup (any Gmail).
//
// Design (owner's rule):
// - Sign in with Google identifies the shop owner. A NEW user gets an
//   EMPTY shop — only their own data ever appears and only their data
//   updates. Demo data is never mixed into a real user's shop.
// - The user may connect ANY Gmail for backup. The encrypted .enc
//   backup (see vault.ts) is uploaded to that Drive; Google never sees
//   readable shop data. Restore downloads the .enc and decrypts locally
//   with the backup password.
// - Online access (cloud sync) is given only if the owner requires it;
//   otherwise the app works fully offline on local data.
//
// Setup (one time, developer): create a Google Cloud OAuth Web client,
// add https://smart-tajir.vercel.app to Authorized JavaScript origins,
// and paste the Client ID in Settings -> Backup. The Client ID is a
// public identifier, not a secret.

const CLIENT_ID_KEY = 'smart-tajir.google-client-id.v1';
const USER_KEY = 'smart-tajir.google-user.v1';

export interface GoogleUser {
  email: string;
  name: string;
}

export function getClientId(): string {
  try {
    return localStorage.getItem(CLIENT_ID_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setClientId(id: string): void {
  localStorage.setItem(CLIENT_ID_KEY, id.trim());
}

export function getGoogleUser(): GoogleUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as GoogleUser) : null;
  } catch {
    return null;
  }
}

interface GisWindow extends Window {
  google?: {
    accounts: {
      id: {
        initialize: (cfg: {
          client_id: string;
          callback: (resp: { credential: string }) => void;
        }) => void;
        prompt: () => void;
      };
      oauth2: {
        initTokenClient: (cfg: {
          client_id: string;
          scope: string;
          callback: (resp: { access_token?: string; error?: string }) => void;
        }) => { requestAccessToken: () => void };
      };
    };
  };
}

let gisLoaded: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (!gisLoaded) {
    gisLoaded = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Google sign-in load nahi ho saka — internet check karein'));
      document.head.appendChild(script);
    });
  }
  return gisLoaded;
}

function requireClientId(): string {
  const id = getClientId();
  if (!id) {
    throw new Error(
      'Pehle Settings -> Backup mein Google Client ID likhein (developer ek dafa Google Cloud se banata hai).',
    );
  }
  return id;
}

/** Sign in with Google. Returns the owner's email/name. */
export async function signInWithGoogle(): Promise<GoogleUser> {
  const clientId = requireClientId();
  await loadGis();
  const gis = (window as GisWindow).google;
  if (!gis) throw new Error('Google sign-in available nahi hai');
  return new Promise((resolve, reject) => {
    gis.accounts.id.initialize({
      client_id: clientId,
      callback: (resp) => {
        try {
          const payload = JSON.parse(
            atob(resp.credential.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')),
          ) as { email: string; name?: string };
          const user = { email: payload.email, name: payload.name ?? payload.email };
          localStorage.setItem(USER_KEY, JSON.stringify(user));
          resolve(user);
        } catch {
          reject(new Error('Google sign-in samajh nahi aaya, dobara koshish karein'));
        }
      },
    });
    gis.accounts.id.prompt();
  });
}

/** Ask Google for Drive access (any Gmail the user picks). */
async function driveToken(): Promise<string> {
  const clientId = requireClientId();
  await loadGis();
  const gis = (window as GisWindow).google;
  if (!gis) throw new Error('Google available nahi hai');
  return new Promise((resolve, reject) => {
    const client = gis.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: 'https://www.googleapis.com/auth/drive.file',
      callback: (resp) => {
        if (resp.access_token) resolve(resp.access_token);
        else reject(new Error('Drive permission nahi mili'));
      },
    });
    client.requestAccessToken();
  });
}

/** Upload the encrypted backup to the connected Gmail's Drive. */
export async function uploadBackupToDrive(blob: Blob, name: string): Promise<string> {
  const token = await driveToken();
  const metadata = { name, mimeType: 'application/octet-stream' };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', blob);
  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
    { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form },
  );
  if (!res.ok) throw new Error(`Drive upload fail ho gaya (${res.status})`);
  const data = (await res.json()) as { name: string };
  return data.name;
}

/** Download the newest SMART TAJIR backup from the connected Drive. */
export async function downloadLatestBackupFromDrive(): Promise<{ name: string; blob: Blob }> {
  const token = await driveToken();
  const q = encodeURIComponent("name contains 'smart-tajir-backup-' and trashed = false");
  const list = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime desc&pageSize=1&fields=files(id,name)`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!list.ok) throw new Error(`Drive list fail ho gaya (${list.status})`);
  const data = (await list.json()) as { files?: { id: string; name: string }[] };
  const file = data.files?.[0];
  if (!file) throw new Error('Is Gmail ke Drive mein SMART TAJIR backup nahi mila');
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Drive download fail ho gaya (${res.status})`);
  return { name: file.name, blob: await res.blob() };
}
