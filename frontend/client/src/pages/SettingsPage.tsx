// SettingsPage — /settings. Ported from the HTML's settingsView().
// ONLY the HTML's 4 tabs: Profile, Store, Tax & currency, Staff & roles.
//
// Store profile (City Mart, Main Branch, Gulberg Lahore, currency, tax)
// saves to PATCH /api/v1/settings when the backend is reachable — the API
// only stores {name, city, address, tax_rate} (tax_rate is a string like
// "5%"), so branch / owner / email / phone / currency / language /
// preferences are local display settings saved in this browser and labelled
// DEMO when the backend is unreachable — but ONLY in the explicit demo
// preview. v2.6: when a real session is active, the profile fields start
// from the signed-in user (useAuth), never the demo owner, and a save with
// no live backend is blocked instead of saved locally. Staff editing is local-only (the
// backend has no staff-profile endpoint; auth users are a different thing).
// The HTML's permission toggles write immediately and are display-only —
// they do not enforce anything, on the backend or here.
//
// Saving stays on the Settings page (v2.4): the old returnAfterSettings()
// history-back after save kicked the user to whatever page they came from
// (e.g. the Assistant page), so it was removed from the save handler.
// Discard already stayed on Settings; Save now does the same.

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useShop } from '../hooks/useShop';
import { useToast } from '../hooks/useToast';
import { ApiError, settingsApi } from '../services/api';
import {
  backupFileName,
  decryptSnapshot,
  downloadBlob,
  encryptSnapshot,
  folderPickerSupported,
  listDefaultFolder,
  readFromDefaultFolder,
  saveToChosenFolder,
  saveToDefaultFolder,
} from '../services/vault';
import {
  downloadLatestBackupFromDrive,
  getClientId,
  getGoogleUser,
  setClientId,
  signInWithGoogle,
  uploadBackupToDrive,
} from '../services/google';
import {
  readVoiceSettings,
  speakAnswer,
  writeVoiceSettings,
} from '../services/assistant/tts';
import type { StaffRole } from '../types';
import { num } from '../utils/format';
import { Avatar, Chip } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';

type SettingsTab = 'Profile' | 'Store' | 'Tax & currency' | 'Staff & roles' | 'Voice' | 'Backup';

const TABS: SettingsTab[] = ['Profile', 'Store', 'Tax & currency', 'Staff & roles', 'Voice', 'Backup'];
const PERMISSIONS = ['Process sales', 'Adjust inventory', 'Manage purchases', 'View reports', 'Manage staff'];
const TAX_RATES = ['0%', '5%', '10%', '15%', '17%'] as const;

interface Prefs {
  language: string;
  lowStockAlerts: boolean;
  autoBackup: boolean;
  driveUpload: boolean;
}

const PREFS_KEY = 'smart-tajir.prefs.v1';

function readPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return { language: 'English', lowStockAlerts: true, autoBackup: false, driveUpload: false, ...JSON.parse(raw) };
  } catch {
    /* fall through */
  }
  return { language: 'English', lowStockAlerts: true, autoBackup: false, driveUpload: false };
}

interface StaffEditorState {
  index: number; // -1 = new
  name: string;
  email: string;
  role: StaffRole;
}

export function SettingsPage() {
  const shop = useShop();
  const { notify } = useToast();
  const { logout, user } = useAuth();
  const navigate = useNavigate();
  // v2.6: a signed-in user never sees the demo owner/store — the profile
  // fields start from the signed-in user, and a save with no live backend
  // is blocked instead of saved locally.
  const signedIn = shop.signedIn;

  const [tab, setTab] = useState<SettingsTab>('Profile');
  const [live, setLive] = useState(false);
  const [liveLoading, setLiveLoading] = useState(true);
  const [form, setForm] = useState({
    owner: signedIn && user ? user.username : shop.store.owner,
    email: signedIn && user ? user.username : shop.store.email,
    phone: shop.store.phone,
    name: shop.store.name,
    branch: shop.store.branch,
    address: shop.store.address,
    city: 'Lahore',
    currency: shop.store.currency,
    tax: String(shop.store.tax),
  });
  const [prefs, setPrefs] = useState<Prefs>(() => readPrefs());
  const [permRole, setPermRole] = useState<'Manager' | 'Cashier' | 'Stockist'>('Manager');
  const [staffEditor, setStaffEditor] = useState<StaffEditorState | null>(null);
  const [staffError, setStaffError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [voice, setVoice] = useState(() => readVoiceSettings());
  const [backupPassword, setBackupPassword] = useState('');
  const [backupStatus, setBackupStatus] = useState('');
  const [backupFiles, setBackupFiles] = useState<string[]>([]);
  const [googleClientId, setGoogleClientId] = useState(() => getClientId());
  const [googleUser, setGoogleUser] = useState(() => getGoogleUser());

  const googleSignIn = async () => {
    try {
      setClientId(googleClientId);
      const user = await signInWithGoogle();
      setGoogleUser(user);
      setBackupStatus(
        `Google sign-in ho gaya: ${user.email}. Naye user ki shop khaali se shuru hoti hai — sirf aap ka data update hoga.`,
      );
    } catch (err) {
      setBackupStatus(err instanceof Error ? err.message : 'Google sign-in fail ho gaya');
    }
  };

  const driveUpload = async () => {
    if (backupPassword.length < 8) {
      setBackupStatus('Pehle backup password likhein (kam se kam 8 characters).');
      return;
    }
    try {
      setClientId(googleClientId);
      const blob = await encryptSnapshot(shopSnapshot(), backupPassword);
      const name = await uploadBackupToDrive(blob, backupFileName());
      setBackupStatus(`Encrypted backup Google Drive par chala gaya: ${name}`);
    } catch (err) {
      setBackupStatus(err instanceof Error ? err.message : 'Drive upload fail ho gaya');
    }
  };

  const driveRestore = async () => {
    try {
      setClientId(googleClientId);
      const { name, blob } = await downloadLatestBackupFromDrive();
      setBackupStatus(`Drive se backup mila: ${name} — restore ho raha hai…`);
      await restoreFrom(blob);
    } catch (err) {
      setBackupStatus(err instanceof Error ? err.message : 'Drive restore fail ho gaya');
    }
  };

  const shopSnapshot = () => ({
    products: shop.products, contacts: shop.contacts, sales: shop.sales,
    orders: shop.orders, categories: shop.categories, store: shop.store,
    staff: shop.staff, roles: shop.roles,
  });

  const makeBackup = async (where: 'default' | 'folder' | 'download') => {
    if (backupPassword.length < 8) {
      setBackupStatus('Backup password kam se kam 8 characters ka rakhein. Yeh password bhool gaye to backup kabhi nahi khulega.');
      return;
    }
    try {
      const blob = await encryptSnapshot(shopSnapshot(), backupPassword);
      const name = backupFileName();
      if (where === 'default') {
        const saved = await saveToDefaultFolder(blob, name);
        setBackupFiles(await listDefaultFolder());
        setBackupStatus(`Encrypted backup default folder mein save ho gaya: ${saved}`);
      } else if (where === 'folder') {
        const saved = await saveToChosenFolder(blob, name);
        setBackupStatus(`Encrypted backup aap ke folder mein save ho gaya: ${saved}`);
      } else {
        downloadBlob(blob, name);
        setBackupStatus(`Encrypted backup download ho gaya: ${name} — isay Google Drive par upload kar dein.`);
      }
    } catch (err) {
      setBackupStatus(err instanceof Error ? err.message : 'Backup nahi ban saka');
    }
  };

  const restoreFrom = async (file: Blob) => {
    if (!backupPassword) {
      setBackupStatus('Pehle backup password likhein, phir restore karein.');
      return;
    }
    try {
      const data = (await decryptSnapshot(file, backupPassword)) as ReturnType<typeof shopSnapshot>;
      shop.setShop(data);
      setBackupStatus('Backup restore ho gaya — saara shop data wapas aa gaya hai.');
      notify('Backup restored');
    } catch (err) {
      setBackupStatus(err instanceof Error ? err.message : 'Restore nahi ho saka');
    }
  };

  const loadedRef = useRef(false);

  // Load the real store settings when the backend is reachable.
  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    settingsApi
      .get()
      .then((s) => {
        if (!s || typeof s.tax_rate !== 'string') throw new Error('settings unavailable');
        setLive(true);
        setForm((prev) => ({
          ...prev,
          name: s.name,
          address: s.address,
          city: s.city,
          tax: s.tax_rate.replace('%', ''),
        }));
      })
      .catch(() => {
        setLive(false);
      })
      .finally(() => setLiveLoading(false));
  }, []);

  const validate = (): boolean => {
    if (!form.owner.trim()) {
      setError('Full name is required.');
      return false;
    }
    if (!form.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setError('Enter a valid email address.');
      return false;
    }
    if (!form.phone.trim()) {
      setError('Phone number is required.');
      return false;
    }
    if (!form.name.trim()) {
      setError('Store name is required.');
      return false;
    }
    if (!form.branch.trim()) {
      setError('Branch name is required.');
      return false;
    }
    if (!form.address.trim()) {
      setError('Store address is required.');
      return false;
    }
    const tax = Number(form.tax);
    if (!Number.isFinite(tax) || tax < 0 || tax > 100) {
      setError('Sales tax must be between 0 and 100.');
      return false;
    }
    setError('');
    return true;
  };

  const saveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    // v2.6: signed in with no live backend — never save locally and
    // pretend the account's settings were saved.
    if (signedIn && !live) {
      setError('Could not save settings — the backend is unreachable. Your settings were not saved.');
      return;
    }
    setSaving(true);
    const taxNum = Number(form.tax);
    const taxRate = `${taxNum}%`;
    try {
      if (live) {
        await settingsApi.update({
          name: form.name.trim(),
          city: form.city.trim() || 'Lahore',
          address: form.address.trim(),
          tax_rate: (TAX_RATES as readonly string[]).includes(taxRate) ? (taxRate as (typeof TAX_RATES)[number]) : '5%',
        });
      }
      shop.setShop({
        store: {
          ...shop.store,
          name: form.name.trim(),
          branch: form.branch.trim(),
          address: form.address.trim(),
          currency: form.currency,
          tax: taxNum,
          owner: form.owner.trim(),
          email: form.email.trim(),
          phone: form.phone.trim(),
        },
        staff: shop.staff.map((s, i) =>
          i === 0 ? { ...s, name: form.owner.trim(), email: form.email.trim() } : s,
        ),
      });
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
      } catch {
        /* preferences stay in memory */
      }
      notify(live ? 'Settings saved' : 'Settings saved (demo)');
      // v2.4: stay on Settings after saving (same tab). Do NOT navigate
      // away — the previous history-back here sent the user to the page
      // they came from (e.g. the Assistant page).
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save settings. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    setForm({
      owner: signedIn && user ? user.username : shop.store.owner,
      email: signedIn && user ? user.username : shop.store.email,
      phone: shop.store.phone,
      name: shop.store.name,
      branch: shop.store.branch,
      address: shop.store.address,
      city: 'Lahore',
      currency: shop.store.currency,
      tax: String(shop.store.tax),
    });
    setPrefs(readPrefs());
    setError('');
    notify('Changes discarded');
  };

  const signOut = async () => {
    await logout();
    navigate('/welcome');
    notify('Signed out');
  };

  const setPerm = (role: 'Manager' | 'Cashier' | 'Stockist', idx: number, value: boolean) => {
    const prev = shop.roles[role];
    const next = prev.map((v, i) => (i === idx ? value : v));
    shop.setShop({ roles: { ...shop.roles, [role]: next } });
    // The HTML rolled back on save failure; here the store is in-memory,
    // so the toggle is applied immediately (display-only, not enforced).
  };

  const openStaffEditor = (index: number) => {
    const s = shop.staff[index];
    setStaffEditor(
      index < 0
        ? { index: -1, name: '', email: '', role: 'Manager' }
        : { index, name: s.name, email: s.email, role: s.role },
    );
    setStaffError('');
  };

  const submitStaff = (e: FormEvent) => {
    e.preventDefault();
    if (!staffEditor) return;
    const name = staffEditor.name.trim();
    const email = staffEditor.email.trim();
    if (!name) {
      setStaffError('Name is required.');
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setStaffError('Enter a valid email address.');
      return;
    }
    if (
      shop.staff.some(
        (s, i) => i !== staffEditor.index && s.email.toLowerCase() === email.toLowerCase(),
      )
    ) {
      setStaffError('A team member with this email already exists.');
      return;
    }
    if (staffEditor.index < 0) {
      shop.setShop({ staff: [...shop.staff, { name, email, role: staffEditor.role }] });
      notify('Team member added (demo)');
    } else {
      shop.setShop({
        staff: shop.staff.map((s, i) => (i === staffEditor.index ? { name, email, role: staffEditor.role } : s)),
      });
      notify('Team member updated (demo)');
    }
    setStaffEditor(null);
  };

  const reserveUnits = shop.products.reduce((a, p) => a + p.back, 0);
  const currency = form.currency;

  return (
    <div>
      <div className="heading">
        <div>
          <h1>Settings</h1>
          <p>
            Store profile, preferences and team.{' '}
            {live ? (
              <span className="pill mint">Live</span>
            ) : signedIn ? null : (
              <span className="pill gold">DEMO</span>
            )}
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={discard}>
            Discard changes
          </button>
          <button type="button" className="btn danger" onClick={() => void signOut()}>
            <Icon name="LogOut" size={17} /> Sign out
          </button>
        </div>
      </div>

      <div className="segment wide-tabs settings-tabs" role="tablist" aria-label="Settings sections">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            className={tab === t ? 'selected' : ''}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>

      {liveLoading ? <p className="note">Loading store settings…</p> : null}
      {live ? null : signedIn ? (
        <p className="note" style={{ marginTop: 14 }}>
          Could not load your store settings — the backend is unreachable. Your settings are not
          saved locally.
        </p>
      ) : (
        <p className="note" style={{ marginTop: 14 }}>
          The backend is unreachable — settings are saved in this browser only and labelled demo.
        </p>
      )}

      <form onSubmit={saveSettings}>
        <section className="panel settings-panel" style={{ marginTop: 18 }}>
          {tab === 'Profile' ? (
            <div className="form-grid">
              <div className="person-info" style={{ gridColumn: '1 / -1' }}>
                <Avatar name={form.owner} color="violet" />
                <div>
                  <b>{form.owner || 'Store owner'}</b>
                  <small>
                    Store owner · {form.name}
                  </small>
                </div>
              </div>
              <label className="field">
                <span>Full name</span>
                <input
                  value={form.owner}
                  onChange={(e) => setForm({ ...form, owner: e.target.value })}
                  maxLength={35}
                  placeholder="Full name"
                />
              </label>
              <label className="field">
                <span>Email address</span>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="you@example.com"
                />
              </label>
              <label className="field">
                <span>Phone number</span>
                <input
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="+92 300 555 0000"
                />
              </label>
            </div>
          ) : null}

          {tab === 'Store' ? (
            <div className="form-grid">
              <label className="field">
                <span>Store name</span>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  maxLength={28}
                  placeholder={signedIn ? 'Your store name' : 'City Mart'}
                />
              </label>
              <label className="field">
                <span>Branch name</span>
                <input
                  value={form.branch}
                  onChange={(e) => setForm({ ...form, branch: e.target.value })}
                  maxLength={28}
                  placeholder="Main Branch"
                />
              </label>
              <label className="field">
                <span>City</span>
                <input
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  maxLength={100}
                  placeholder="Lahore"
                />
              </label>
              <label className="field full">
                <span>Store address</span>
                <input
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  maxLength={110}
                  placeholder="Gulberg, Lahore"
                />
              </label>
              <div className="warehouse-note" style={{ gridColumn: '1 / -1' }}>
                <Chip icon="Warehouse" color="violet" size={19} />
                <span>
                  <b>Reserve warehouse</b>
                  <br />
                  <small>{num(reserveUnits)} units in reserve</small>
                </span>
                <button type="button" className="textlink" onClick={() => navigate('/inventory')}>
                  View stock
                </button>
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <h3>Preferences</h3>
                <label className="field">
                  <span>Language</span>
                  <span className="select">
                    <select value={prefs.language} onChange={(e) => setPrefs({ ...prefs, language: e.target.value })}>
                      <option value="English">English</option>
                      <option value="Urdu">Urdu</option>
                      <option value="Roman Urdu">Roman Urdu</option>
                    </select>
                    <Icon name="ChevronDown" size={15} />
                  </span>
                </label>
                <div className="permissions" style={{ padding: '8px 0 0' }}>
                  <label>
                    <span>Low-stock alerts</span>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={prefs.lowStockAlerts}
                      onChange={(e) => setPrefs({ ...prefs, lowStockAlerts: e.target.checked })}
                    />
                  </label>
                  <label>
                    <span>Automatic backups</span>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={prefs.autoBackup}
                      onChange={(e) => setPrefs({ ...prefs, autoBackup: e.target.checked })}
                    />
                  </label>
                  <label>
                    <span>Upload backups to Google Drive</span>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={prefs.driveUpload}
                      onChange={(e) => setPrefs({ ...prefs, driveUpload: e.target.checked })}
                    />
                  </label>
                </div>
                <p className="note">Preferences are stored in this browser only — the backend has no preference endpoints.</p>
              </div>
            </div>
          ) : null}

          {tab === 'Tax & currency' ? (
            <div className="form-grid">
              <label className="field">
                <span>Display currency</span>
                <span className="select">
                  <select
                    value={currency}
                    onChange={(e) => setForm({ ...form, currency: e.target.value as typeof currency })}
                  >
                    <option value="PKR">PKR · Pakistani rupee</option>
                    <option value="USD">USD · US dollar</option>
                    <option value="GBP">GBP · British pound</option>
                    <option value="AED">AED · UAE dirham</option>
                  </select>
                  <Icon name="ChevronDown" size={15} />
                </span>
              </label>
              <label className="field">
                <span>Sales tax %</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.01}
                  value={form.tax}
                  onChange={(e) => setForm({ ...form, tax: e.target.value })}
                  placeholder="0"
                />
              </label>
              <p className="note" style={{ gridColumn: '1 / -1' }}>
                Assistant sirf trained local model par chalta hai — koi API key nahi, koi cloud nahi.
                Sirf business commands run hoti hain: sale, stock, rate, udhaar, kharcha, report, backup.
              </p>
            </div>
          ) : null}

          {tab === 'Staff & roles' ? (
            <div className="settings-staff">
              <section className="panel">
                <div className="panel-head">
                  <div>
                    <h2>Store team</h2>
                  </div>
                  <button type="button" className="btn small primary" onClick={() => openStaffEditor(-1)}>
                    Add staff
                  </button>
                </div>
                <table>
                  <thead>
                    <tr>
                      <th>Team member</th>
                      <th>Role</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {shop.staff.map((s, i) => (
                      <tr key={s.email}>
                        <td>
                          <span className="cell-info">
                            <Avatar name={s.name} color="violet" />
                            <span>
                              <b>{s.name}</b>
                              <small>{s.email}</small>
                            </span>
                          </span>
                        </td>
                        <td>
                          <span className="pill violet">{s.role}</span>
                        </td>
                        <td>
                          {i === 0 ? null : (
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`Edit ${s.name}`}
                              title="Edit team member"
                              onClick={() => openStaffEditor(i)}
                            >
                              <Icon name="Pencil" size={17} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="note" style={{ padding: '0 20px 16px' }}>
                  Staff profiles are demo-only — the backend manages login users separately and has no
                  staff-profile endpoint.
                </p>
              </section>
              <section className="panel">
                <div className="panel-head">
                  <div>
                    <h2>Permissions</h2>
                  </div>
                  <span className="select">
                    <select
                      value={permRole}
                      onChange={(e) => setPermRole(e.target.value as 'Manager' | 'Cashier' | 'Stockist')}
                      aria-label="Role"
                    >
                      <option value="Manager">Manager</option>
                      <option value="Cashier">Cashier</option>
                      <option value="Stockist">Stockist</option>
                    </select>
                    <Icon name="ChevronDown" size={15} />
                  </span>
                </div>
                <div className="permissions">
                  {PERMISSIONS.map((label, idx) => (
                    <label key={label}>
                      <span>{label}</span>
                      <input
                        type="checkbox"
                        role="switch"
                        checked={shop.roles[permRole][idx] ?? false}
                        onChange={(e) => setPerm(permRole, idx, e.target.checked)}
                      />
                    </label>
                  ))}
                </div>
                <p className="note" style={{ padding: '0 22px 18px' }}>
                  Permissions are display-only in the demo — nothing enforces them. The backend roles are
                  Owner, Manager, Accountant and Employee.
                </p>
              </section>
            </div>
          ) : null}

          {tab === 'Voice' ? (
            <div className="form-grid">
              <p className="note" style={{ gridColumn: '1 / -1' }}>
                Free cloud fallback for the assistant. The local model works offline first; cloud is
                used only when it is unsure and internet is available. Only the command text is sent —
                never customer or sales data. Keys are stored on this device only, masked here, and
                daily caps stop calls before free limits are crossed. Keep billing OFF on every
                provider so usage stays at Rs. 0.
              </p>
              <div className="warehouse-note" style={{ gridColumn: '1 / -1', alignItems: 'flex-start' }}>
                <Chip icon="Volume2" color="violet" size={19} />
                <span style={{ flex: 1 }}>
                  <b>Voice replies</b> — assistant answers by voice, online and offline
                  <br />
                  <small>
                    Device voice se jawab bolta hai — internet aur API key bilkul nahi chahiye.
                    Urdu jawab ke liye phone ki Urdu voice use hogi agar installed hai.
                  </small>
                  <span style={{ display: 'flex', gap: 12, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                    <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input
                        type="checkbox"
                        role="switch"
                        checked={voice.enabled}
                        onChange={(e) => {
                          const next = { ...voice, enabled: e.target.checked };
                          setVoice(next);
                          writeVoiceSettings(next);
                        }}
                      />
                      Speak answers
                    </label>
                    <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      Speed
                      <input
                        type="range"
                        min={0.7}
                        max={1.3}
                        step={0.05}
                        value={voice.rate}
                        onChange={(e) => {
                          const next = { ...voice, rate: Number(e.target.value) };
                          setVoice(next);
                          writeVoiceSettings(next);
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() =>
                        void speakAnswer('Assalam o alaikum! Aaj ki sale 45,800 rupay hai.', {
                          force: true,
                        })
                      }
                    >
                      Test voice
                    </button>
                  </span>
                </span>
              </div>
            </div>
          ) : null}

          {tab === 'Backup' ? (
            <div className="form-grid">
              <p className="note" style={{ gridColumn: '1 / -1' }}>
                Internet sirf do kaamon ke liye hai: Supabase se sign-in, aur Google Drive par
                encrypted backup. Baaki saara shop data isi device par encrypted save hota hai
                (AES-256). Backup file kisi tool se nahi khulti — sirf is app mein sahi backup
                password se khulti hai. Device chori ho jaye to naye device par sign-in karke
                Drive se backup download karein, password likhein, Restore dabayein — saari shop
                files wapas mil jayengi. Password bhool gaye to backup koi nahi khol sakta.
              </p>
              <label className="field" style={{ gridColumn: '1 / -1' }}>
                <span>Backup password (kam se kam 8 characters, kahin likh kar mehfooz rakhein)</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={backupPassword}
                  onChange={(e) => setBackupPassword(e.target.value)}
                  placeholder="Backup password"
                />
              </label>
              <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn small primary" onClick={() => void makeBackup('default')}>
                  Backup — default folder (SMART-TAJIR)
                </button>
                {folderPickerSupported() ? (
                  <button type="button" className="btn small" onClick={() => void makeBackup('folder')}>
                    Backup — mera folder choose karein
                  </button>
                ) : null}
                <button type="button" className="btn small" onClick={() => void makeBackup('download')}>
                  Backup download (Drive ke liye)
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => void listDefaultFolder().then(setBackupFiles)}
                >
                  Default folder ke backups dikhao
                </button>
                <label className="btn small" style={{ cursor: 'pointer' }}>
                  Restore — backup file choose karein
                  <input
                    type="file"
                    accept=".enc"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void restoreFrom(f);
                    }}
                  />
                </label>
              </div>
              {backupFiles.length ? (
                <div style={{ gridColumn: '1 / -1' }}>
                  {backupFiles.map((name) => (
                    <p key={name} className="note">
                      {name}{' '}
                      <button
                        type="button"
                        className="textlink"
                        onClick={() => void readFromDefaultFolder(name).then(restoreFrom)}
                      >
                        Restore
                      </button>
                    </p>
                  ))}
                </div>
              ) : null}
              <label className="field" style={{ gridColumn: '1 / -1' }}>
                <span>Google Client ID (developer ek dafa Google Cloud se banata hai)</span>
                <input
                  type="text"
                  value={googleClientId}
                  onChange={(e) => setGoogleClientId(e.target.value)}
                  placeholder="xxxx.apps.googleusercontent.com"
                />
              </label>
              <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn small primary" onClick={() => void googleSignIn()}>
                  Sign in with Google
                </button>
                <button type="button" className="btn small" onClick={() => void driveUpload()}>
                  Backup Google Drive par bhejo (koi bhi Gmail)
                </button>
                <button type="button" className="btn small" onClick={() => void driveRestore()}>
                  Drive se latest backup restore karo
                </button>
              </div>
              {googleUser ? (
                <p className="note" style={{ gridColumn: '1 / -1' }}>
                  Signed in: {googleUser.name} ({googleUser.email})
                </p>
              ) : null}
              {backupStatus ? (
                <p className="note" style={{ gridColumn: '1 / -1' }} role="status">
                  {backupStatus}
                </p>
              ) : null}
            </div>
          ) : null}

          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="form-actions">
            <button type="button" className="btn close" onClick={discard}>
              Discard changes
            </button>
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save settings'}
            </button>
          </div>
        </section>
      </form>

      <Modal
        open={staffEditor !== null}
        title={staffEditor && staffEditor.index >= 0 ? 'Edit team member' : 'Add team member'}
        sub="Local demo roles only"
        icon="UserRoundCog"
        onClose={() => setStaffEditor(null)}
      >
        {staffEditor ? (
          <form onSubmit={submitStaff}>
            <div className="form-grid">
              <label className="field full">
                <span>Name</span>
                <input
                  value={staffEditor.name}
                  onChange={(e) => setStaffEditor({ ...staffEditor, name: e.target.value })}
                  maxLength={50}
                  placeholder="Full name"
                  autoFocus
                />
              </label>
              <label className="field">
                <span>Email</span>
                <input
                  type="email"
                  value={staffEditor.email}
                  onChange={(e) => setStaffEditor({ ...staffEditor, email: e.target.value })}
                  placeholder="name@citymart.example"
                />
              </label>
              <label className="field">
                <span>Role</span>
                <span className="select">
                  <select
                    value={staffEditor.role}
                    onChange={(e) => setStaffEditor({ ...staffEditor, role: e.target.value as StaffRole })}
                  >
                    <option value="Manager">Manager</option>
                    <option value="Cashier">Cashier</option>
                    <option value="Stockist">Stockist</option>
                  </select>
                  <Icon name="ChevronDown" size={15} />
                </span>
              </label>
            </div>
            {staffError ? (
              <p className="form-error" role="alert">
                {staffError}
              </p>
            ) : null}
            <div className="form-actions">
              <button type="button" className="btn close" onClick={() => setStaffEditor(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary">
                {staffEditor.index >= 0 ? 'Save changes' : 'Add member'}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  );
}

export default SettingsPage;
