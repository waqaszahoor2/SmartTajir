// ContactsPage — /contacts. Ported from the HTML's contactsView(),
// contactEditor() and contactDetail().
//
// Data: GET /api/v1/customers when the backend is reachable (live customers);
// otherwise the demo contacts from useShop(), labelled DEMO — but ONLY in
// the explicit demo preview. Vendors are contacts with kind Vendor — the
// backend has NO vendor endpoint, so the Vendors tab is demo data in demo
// mode and empty when signed in (a signed-in user never sees demo vendors). Customer create/update use
// customersApi; there is no delete endpoint (deactivation would be PATCH
// {is_active: false}). The backend has no loyalty points, balances, or
// lifetime sales, so those fields are 0 in live mode and shown as such.
// Customer purchase history is GET /customers/{id}/purchases when live;
// vendor history comes from the demo purchase orders (no backend endpoint).

import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useShop } from '../hooks/useShop';
import { useToast } from '../hooks/useToast';
import { ApiError, customersApi, toNum } from '../services/api';
import type { ApiCustomer } from '../types';
import type { ContactKind } from '../types';
import { dateAgo, money, num } from '../utils/format';
import { Avatar, DataTable, Pager, Pill } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';

interface ContactRow {
  key: string;
  apiId: string | null;
  demoId: number | null;
  name: string;
  kind: ContactKind;
  phone: string;
  email: string;
  points: number;
  balance: number;
  spent: number;
  ordersCount: number;
  isActive: boolean;
}

interface EditorState {
  key: string | null;
  kind: ContactKind;
  name: string;
  phone: string;
  email: string;
  balance: string;
}

const EMPTY_EDITOR: EditorState = { key: null, kind: 'Customer', name: '', phone: '', email: '', balance: '' };

function downloadCsv(name: string, rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const s = String(v);
    const guarded = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return `"${guarded.replaceAll('"', '""')}"`;
  };
  const body = rows.map((r) => r.map(esc).join(',')).join('\r\n');
  const blob = new Blob([`﻿${body}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Smart-Tajir-${name}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function ContactsPage() {
  const shop = useShop();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [source, setSource] = useState<'loading' | 'live' | 'demo'>('loading');
  const [liveCustomers, setLiveCustomers] = useState<ContactRow[]>([]);
  const [tab, setTab] = useState<ContactKind>('Customer');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [detailKey, setDetailKey] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorError, setEditorError] = useState('');
  const [editorSaving, setEditorSaving] = useState(false);
  const [livePurchases, setLivePurchases] = useState<{ id: string; status: string; total_amount: string; created_at: string }[] | null>(null);
  const loadedRef = useRef(false);

  const loadLive = async () => {
    const res = await customersApi.list({ page_size: 100 });
    setLiveCustomers(
      res.items.map((c: ApiCustomer) => ({
        key: `api-${c.id}`,
        apiId: c.id,
        demoId: null,
        name: c.name,
        kind: 'Customer' as ContactKind,
        phone: c.phone ?? '',
        email: c.email ?? '',
        points: 0, // the backend has no loyalty points
        balance: 0, // the backend has no customer balances
        spent: 0, // the backend returns no lifetime sales on the list
        ordersCount: 0,
        isActive: c.is_active,
      })),
    );
  };

  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    (async () => {
      try {
        await loadLive();
        setSource('live');
      } catch {
        setSource('demo');
      }
    })();
  }, []);

  const live = source === 'live';
  // v2.6: a signed-in user never sees demo contacts — a failed live call
  // shows an error and an empty list instead; the Vendors tab is empty
  // when signed in (no vendor endpoint exists).
  const signedIn = shop.signedIn;
  const demoContacts = useMemo<ContactRow[]>(
    () =>
      shop.contacts.map((c) => ({
        key: `demo-${c.id}`,
        apiId: null,
        demoId: c.id,
        name: c.name,
        kind: c.kind,
        phone: c.phone,
        email: c.email,
        points: c.points,
        balance: c.balance,
        spent: c.spent,
        ordersCount: c.kind === 'Vendor' ? shop.orders.filter((o) => o.vendor === c.id).length : shop.sales.filter((s) => s.customer === c.id).length,
        isActive: true,
      })),
    [shop.contacts, shop.orders, shop.sales],
  );

  const rows: ContactRow[] = useMemo(() => {
    if (tab === 'Vendor') return signedIn ? [] : demoContacts.filter((c) => c.kind === 'Vendor');
    return live ? liveCustomers : demoContacts.filter((c) => c.kind === 'Customer');
  }, [tab, live, liveCustomers, demoContacts, signedIn]);

  // Deep-links: /contacts?tab=Vendor and /contacts?view=<demo id | api id>.
  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'Vendor' || t === 'Customer') {
      setTab(t);
      setOffset(0);
    }
    const view = searchParams.get('view');
    if (view) {
      const row =
        demoContacts.find((c) => c.apiId === view) ??
        demoContacts.find((c) => c.demoId !== null && String(c.demoId) === view) ??
        liveCustomers.find((c) => c.apiId === view);
      if (row) setDetailKey(row.key);
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((c) => `${c.name} ${c.email} ${c.phone}`.toLowerCase().includes(q));
  }, [rows, query]);

  const pageRows = filtered.slice(offset, offset + 5);
  const top3 = useMemo(() => [...rows].sort((a, b) => b.spent - a.spent).slice(0, 3), [rows]);
  const detail = detailKey ? [...demoContacts, ...liveCustomers].find((c) => c.key === detailKey) ?? null : null;

  // Live purchase history for the open customer detail.
  useEffect(() => {
    if (!detail || !detail.apiId || detail.kind !== 'Customer') {
      setLivePurchases(null);
      return;
    }
    let cancelled = false;
    customersApi
      .purchases(detail.apiId, { page_size: 20 })
      .then((res) => {
        if (!cancelled) setLivePurchases(res.items);
      })
      .catch(() => {
        if (!cancelled) setLivePurchases([]);
      });
    return () => {
      cancelled = true;
    };
  }, [detail]);

  const openEditor = (row?: ContactRow, kind: ContactKind = tab) => {
    if (row) {
      setEditor({ key: row.key, kind: row.kind, name: row.name, phone: row.phone, email: row.email, balance: '' });
    } else {
      setEditor({ ...EMPTY_EDITOR, kind });
    }
    setEditorError('');
  };

  const submitEditor = async (e: FormEvent) => {
    e.preventDefault();
    if (!editor) return;
    const name = editor.name.trim();
    const phone = editor.phone.trim();
    const email = editor.email.trim();
    if (!name) {
      setEditorError('Name is required.');
      return;
    }
    if (!phone) {
      setEditorError('Phone number is required.');
      return;
    }
    if (!email) {
      setEditorError('Email address is required.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setEditorError('Enter a valid email address.');
      return;
    }
    const balance = Number(editor.balance || 0);
    if (editor.key === null && (editor.balance !== '' && (!Number.isFinite(balance) || balance < 0))) {
      setEditorError('Opening balance must be 0 or more.');
      return;
    }
    setEditorError('');
    setEditorSaving(true);
    try {
      if (live && editor.kind === 'Customer') {
        if (editor.key === null) {
          await customersApi.create({ name, phone, email });
          notify('Customer added');
        } else {
          const row = liveCustomers.find((c) => c.key === editor.key);
          if (row?.apiId) {
            await customersApi.update(row.apiId, { name, phone, email });
            notify('Customer updated');
          }
        }
        await loadLive();
      } else {
        // v2.6: signed in with no live backend — never save locally and
        // pretend it is the user's contact. (Vendors have no backend
        // endpoint at all, so a signed-in vendor save is always blocked.)
        if (signedIn) {
          setEditorError(
            editor.kind === 'Vendor'
              ? 'Vendors are not available for a signed-in account — the backend has no vendor endpoint.'
              : 'Could not save — the backend is unreachable. Your contact was not saved.',
          );
          return;
        }
        if (editor.key === null) {
          const nextId = Math.max(0, ...shop.contacts.map((c) => c.id)) + 1;
          shop.setShop({
            contacts: [
              { id: nextId, name, kind: editor.kind, phone, email, points: 0, balance, spent: 0 },
              ...shop.contacts,
            ],
          });
          notify(`${editor.kind === 'Vendor' ? 'Vendor' : 'Customer'} added (demo)`);
        } else {
          const demoId = demoContacts.find((c) => c.key === editor.key)?.demoId;
          shop.setShop({
            contacts: shop.contacts.map((c) => (c.id === demoId ? { ...c, name, phone, email } : c)),
          });
          notify('Contact updated (demo)');
        }
      }
      setEditor(null);
    } catch (err) {
      setEditorError(err instanceof ApiError ? err.message : 'Could not save the contact. Try again.');
    } finally {
      setEditorSaving(false);
    }
  };

  const exportContacts = () => {
    downloadCsv('contacts', [
      ['Name', 'Phone', 'Email', 'Lifetime sales', 'Balance', 'Points'],
      ...filtered.map((c) => [c.name, c.phone, c.email, c.spent, c.balance, c.points]),
    ]);
    notify('Exported contacts.csv');
  };

  const detailSales = detail
    ? detail.kind === 'Customer'
      ? shop.sales.filter((s) => detail.demoId !== null && s.customer === detail.demoId)
      : shop.orders.filter((o) => detail.demoId !== null && o.vendor === detail.demoId)
    : [];

  return (
    <div>
      <div className="heading">
        <div>
          <h1>Contacts</h1>
          <p>
            Customers and vendors. {signedIn ? null : <span className="pill gold">DEMO</span>}
            {tab === 'Customer' && live ? <span className="pill mint">Live</span> : null}
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={exportContacts}>
            <Icon name="Download" size={17} /> Export
          </button>
          <button type="button" className="btn primary" onClick={() => openEditor(undefined, tab)}>
            <Icon name="UserPlus" size={17} /> Add {tab === 'Vendor' ? 'vendor' : 'customer'}
          </button>
        </div>
      </div>

      <div className="segment wide-tabs contacts-tabs" role="tablist" aria-label="Contact type">
        {(
          [
            ['Customer', 'Customers'],
            ['Vendor', 'Vendors'],
          ] as [ContactKind, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? 'selected' : ''}
            onClick={() => {
              setTab(key);
              setOffset(0);
              setQuery('');
            }}
          >
            {label}
          </button>
        ))}
        <span className="muted" style={{ marginLeft: 12 }}>
          {num(filtered.length)} {tab === 'Vendor' ? 'vendors' : 'customers'}
        </span>
      </div>

      {tab === 'Vendor' ? (
        <p className="note" style={{ marginTop: 14 }}>
          {signedIn
            ? 'Vendors are not available for a signed-in account — the backend has no vendor endpoint.'
            : 'Vendors are demo-only — the backend has no vendor endpoint, so vendor contacts are kept in this browser.'}
        </p>
      ) : live ? null : signedIn ? (
        <p className="note" style={{ marginTop: 14 }}>
          Could not load your customers — the backend is unreachable. Your customer list is empty,
          not demo data.
        </p>
      ) : (
        <p className="note" style={{ marginTop: 14 }}>
          Showing demo contacts — the backend is unreachable, so edits are saved in this browser only.
        </p>
      )}

      <div className="grid3" style={{ marginTop: 18 }}>
        {top3.map((c, i) => (
          <button key={c.key} type="button" className="panel contact-card" onClick={() => setDetailKey(c.key)}>
            <span className="rowflex">
              <Avatar name={c.name} color={['cyan', 'violet', 'mint'][i % 3]} />
              <span>
                <h3>{c.name}</h3>
                <small>{c.phone}</small>
              </span>
              <Icon name="ChevronRight" size={18} />
            </span>
            <span className="rowflex" style={{ marginTop: 14 }}>
              <span>
                <small>{c.kind === 'Vendor' ? 'Purchases' : 'Lifetime sales'}</small>
                <br />
                <b>{money(c.spent, shop.store.currency)}</b>
              </span>
              <span style={{ marginLeft: 'auto', textAlign: 'right' }}>
                <small>{c.kind === 'Vendor' ? 'Open orders' : 'Points'}</small>
                <br />
                <b>{c.kind === 'Vendor' ? num(c.ordersCount) : num(c.points)}</b>
              </span>
            </span>
          </button>
        ))}
      </div>

      <section className="panel data-panel" style={{ marginTop: 18 }}>
        <div className="toolbar">
          <h2>{tab === 'Vendor' ? 'Vendor ledger' : 'Customer ledger'}</h2>
          <div className="grow" />
          <label className="searchbox">
            <Icon name="Search" size={17} />
            <input
              placeholder="Name, email or phone"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOffset(0);
              }}
              aria-label="Search contacts"
            />
            {query ? (
              <button
                type="button"
                className="icon-btn"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('');
                  setOffset(0);
                }}
              >
                <Icon name="X" size={16} />
              </button>
            ) : null}
          </label>
        </div>
        <DataTable
          heads={['Name', 'Phone', tab === 'Vendor' ? 'Purchases' : 'Lifetime sales', 'Balance', tab === 'Vendor' ? 'Orders' : 'Points', 'Actions']}
          rows={pageRows.map((c) => (
            <tr key={c.key} className="clickable" onClick={() => setDetailKey(c.key)}>
              <td>
                <span className="cell-info">
                  <Avatar name={c.name} color="violet" />
                  <span>
                    <b>{c.name}</b>
                    <small>{c.email}</small>
                  </span>
                </span>
              </td>
              <td>{c.phone}</td>
              <td className="sum">{money(c.spent, shop.store.currency)}</td>
              <td className={c.balance > 0 ? 'warn' : 'good'}>{money(c.balance, shop.store.currency)}</td>
              <td>
                {c.kind === 'Vendor' ? (
                  num(c.ordersCount)
                ) : (
                  <span className="star">
                    <Icon name="Star" size={15} /> {num(c.points)}
                  </span>
                )}
              </td>
              <td>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Edit ${c.name}`}
                  title="Edit contact"
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditor(c);
                  }}
                >
                  <Icon name="Pencil" size={17} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`View ${c.name}`}
                  title="View contact"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDetailKey(c.key);
                  }}
                >
                  <Icon name="Eye" size={17} />
                </button>
              </td>
            </tr>
          ))}
        />
        <Pager
          count={filtered.length}
          size={5}
          offset={offset}
          onPrev={() => setOffset(Math.max(0, offset - 5))}
          onNext={() => setOffset(offset + 5)}
        />
      </section>

      <Modal
        open={detail !== null}
        title={detail?.name ?? 'Contact'}
        sub={detail?.kind}
        icon="UserRound"
        onClose={() => setDetailKey(null)}
      >
        {detail ? (
          <>
            <div className="person-info">
              <Avatar name={detail.name} color="violet" />
              <div>
                <b>{detail.name}</b>
                <small>
                  {detail.phone} · {detail.email}
                </small>
              </div>
              <button type="button" className="btn small" onClick={() => openEditor(detail)}>
                Edit
              </button>
            </div>
            <div className="preview-total">
              <div>
                <span>{detail.kind === 'Vendor' ? 'Purchases' : 'Lifetime sales'}</span>
                <b>{money(detail.spent, shop.store.currency)}</b>
              </div>
              <div>
                <span>Balance</span>
                <b className={detail.balance > 0 ? 'warn' : ''}>{money(detail.balance, shop.store.currency)}</b>
              </div>
              {detail.kind === 'Customer' ? (
                <div>
                  <span>Points</span>
                  <b>{num(detail.points)}</b>
                </div>
              ) : null}
            </div>
            <h3 style={{ marginTop: 20 }}>Purchase history</h3>
            {detail.kind === 'Customer' && detail.apiId && livePurchases !== null ? (
              livePurchases.length > 0 ? (
                <div className="transactions">
                  {livePurchases.map((p) => (
                    <button key={p.id} type="button" className="menu-item" onClick={() => navigate('/sales')}>
                      <Icon name="ReceiptText" size={17} />
                      <span>
                        Sale {p.created_at ? dateAgo(Math.max(0, Math.round((Date.now() - new Date(p.created_at).getTime()) / 86400000))) : ''}
                      </span>
                      <Pill status={p.status === 'completed' ? 'Paid' : 'Pending'} />
                      <small>{money(toNum(p.total_amount), shop.store.currency)}</small>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="note">No recent transactions.</p>
              )
            ) : detailSales.length > 0 ? (
              <div className="transactions">
                {detail.kind === 'Customer'
                  ? (detailSales as typeof shop.sales).map((s) => (
                      <button key={s.id} type="button" className="menu-item" onClick={() => navigate('/sales')}>
                        <Icon name="ReceiptText" size={17} />
                        <span>#INV-{s.id} · {dateAgo(s.day)}</span>
                        <Pill status={s.status} />
                        <small>{money(s.total, shop.store.currency)}</small>
                      </button>
                    ))
                  : (detailSales as typeof shop.orders).map((o) => (
                      <button key={o.id} type="button" className="menu-item" onClick={() => navigate('/purchases')}>
                        <Icon name="ShoppingBag" size={17} />
                        <span>#PO-{o.id} · {dateAgo(-o.due)}</span>
                        <Pill status={o.status} />
                        <small>{money(o.qty * o.unit, shop.store.currency)}</small>
                      </button>
                    ))}
              </div>
            ) : (
              <p className="note">No recent transactions.</p>
            )}
            {detail.kind === 'Customer' && live ? (
              <p className="note">The backend has no loyalty points or balances — those are shown as 0 for live customers.</p>
            ) : null}
          </>
        ) : null}
      </Modal>

      <Modal
        open={editor !== null}
        title={editor?.key ? `Edit ${editor.kind === 'Vendor' ? 'vendor' : 'customer'}` : `Add ${editor?.kind === 'Vendor' ? 'vendor' : 'customer'}`}
        icon="UserPlus"
        onClose={() => setEditor(null)}
      >
        {editor ? (
          <form onSubmit={submitEditor}>
            <div className="form-grid">
              <label className="field full">
                <span>Name</span>
                <input
                  value={editor.name}
                  onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                  maxLength={55}
                  placeholder="Full name"
                  autoFocus
                />
              </label>
              <label className="field">
                <span>Phone</span>
                <input
                  type="tel"
                  value={editor.phone}
                  onChange={(e) => setEditor({ ...editor, phone: e.target.value })}
                  maxLength={25}
                  placeholder="+92 300 555 0000"
                />
              </label>
              <label className="field">
                <span>Email</span>
                <input
                  type="email"
                  value={editor.email}
                  onChange={(e) => setEditor({ ...editor, email: e.target.value })}
                  maxLength={80}
                  placeholder="name@example.com"
                />
              </label>
              {editor.key === null && !(live && editor.kind === 'Customer') ? (
                <label className="field">
                  <span>Opening balance</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={editor.balance}
                    onChange={(e) => setEditor({ ...editor, balance: e.target.value })}
                    placeholder="0"
                  />
                </label>
              ) : null}
              {editor.key === null && live && editor.kind === 'Customer' ? (
                <p className="note">The backend has no customer balances — opening balance is not stored.</p>
              ) : null}
            </div>
            {editorError ? (
              <p className="form-error" role="alert">
                {editorError}
              </p>
            ) : null}
            <div className="form-actions">
              <button type="button" className="btn close" onClick={() => setEditor(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={editorSaving}>
                {editorSaving ? 'Saving…' : editor.key ? 'Save changes' : 'Add contact'}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  );
}

export default ContactsPage;
