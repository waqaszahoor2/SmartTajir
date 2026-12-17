// ProductsPage — /products. Ported from the HTML's productsView(),
// productEditor() and categoryModal().
//
// Data: GET /api/v1/catalog/products (+ categories + inventory balances for
// stock) when the backend is reachable; otherwise the 20 demo products from
// useShop(), clearly labelled DEMO. Create/update via catalogApi; deactivation
// is PATCH {is_active: false} — there is NO product delete endpoint, so the
// button is labelled "Deactivate", not "Delete". The backend has no
// wholesale-price field: in live mode the wholesale price is not stored
// (the editor notes this). Creating a product does not set stock — opening
// stock is added with an inventory adjustment. On edit the SKU is locked,
// matching the HTML editor.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useShop } from '../hooks/useShop';
import { useToast } from '../hooks/useToast';
import { ApiError, catalogApi, inventoryApi, newIdempotencyKey, toNum } from '../services/api';
import type { ApiCategory, ApiProduct } from '../types';
import { money, num } from '../utils/format';
import { CategoryTag, DataTable, Pager, Pill } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';

interface ProdRow {
  key: string;
  apiId: string | null;
  demoId: number | null;
  name: string;
  sku: string;
  category: string;
  categoryId: string | null;
  cost: number;
  price: number;
  trade: number;
  stock: number;
  min: number;
  isActive: boolean;
}

interface EditorState {
  key: string | null; // null = new product
  name: string;
  sku: string;
  category: string;
  price: string;
  trade: string;
  cost: string;
  min: string;
  qtyMain: string;
  qtyBack: string;
}

const EMPTY_EDITOR: EditorState = {
  key: null,
  name: '',
  sku: '',
  category: '',
  price: '',
  trade: '',
  cost: '',
  min: '',
  qtyMain: '',
  qtyBack: '',
};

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

export function ProductsPage() {
  const shop = useShop();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [source, setSource] = useState<'loading' | 'live' | 'demo'>('loading');
  const [liveRows, setLiveRows] = useState<ProdRow[]>([]);
  const [liveCategories, setLiveCategories] = useState<ApiCategory[]>([]);
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Active' | 'Inactive'>('All');
  const [offset, setOffset] = useState(0);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorError, setEditorError] = useState('');
  const [editorSaving, setEditorSaving] = useState(false);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catError, setCatError] = useState('');
  const [newCatName, setNewCatName] = useState('');
  const [renameKey, setRenameKey] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deactivating, setDeactivating] = useState<string | null>(null);
  const loadedRef = useRef(false);

  const loadLive = async () => {
    const [cats, prods, balances] = await Promise.all([
      catalogApi.listCategories(),
      catalogApi.listProducts({ page_size: 100 }),
      inventoryApi.balances(),
    ]);
    const qtyById = new Map(balances.items.map((b) => [b.product_id, toNum(b.quantity)]));
    const catById = new Map(cats.map((c) => [c.id, c.name]));
    setLiveCategories(cats);
    setLiveRows(
      prods.items.map((ap: ApiProduct) => ({
        key: `api-${ap.id}`,
        apiId: ap.id,
        demoId: null,
        name: ap.name,
        sku: ap.sku,
        category: ap.category_id ? (catById.get(ap.category_id) ?? 'Uncategorised') : 'Uncategorised',
        categoryId: ap.category_id,
        cost: toNum(ap.cost_price),
        price: toNum(ap.selling_price),
        trade: toNum(ap.selling_price), // no wholesale field on the backend
        stock: qtyById.get(ap.id) ?? 0,
        min: toNum(ap.minimum_stock),
        isActive: ap.is_active,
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
  // v2.6: a signed-in user never sees or edits demo data — a failed live
  // call shows an error and an empty list instead.
  const signedIn = shop.signedIn;
  const categories = live ? liveCategories.map((c) => c.name) : shop.categories;

  const demoRows = useMemo<ProdRow[]>(
    () =>
      shop.products.map((p) => ({
        key: `demo-${p.id}`,
        apiId: null,
        demoId: p.id,
        name: p.name,
        sku: p.sku,
        category: p.category,
        categoryId: null,
        cost: p.cost,
        price: p.price,
        trade: p.trade,
        stock: p.qty,
        min: p.min,
        isActive: true,
      })),
    [shop.products],
  );
  const rows = live ? liveRows : demoRows;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (catFilter !== 'All' && r.category !== catFilter) return false;
      if (statusFilter === 'Active' && !r.isActive) return false;
      if (statusFilter === 'Inactive' && r.isActive) return false;
      if (q && !`${r.name} ${r.sku} ${r.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, query, catFilter, statusFilter]);

  const pageRows = filtered.slice(offset, offset + 10);

  const openEditor = (row?: ProdRow) => {
    if (row) {
      setEditor({
        key: row.key,
        name: row.name,
        sku: row.sku,
        category: row.category,
        price: String(row.price),
        trade: String(row.trade),
        cost: String(row.cost),
        min: String(row.min),
        qtyMain: '',
        qtyBack: '',
      });
    } else {
      const nextSku = `ST-${1000 + Math.max(0, ...shop.products.map((p) => p.id)) + 1}`;
      setEditor({ ...EMPTY_EDITOR, sku: nextSku, category: categories[0] ?? '' });
    }
    setEditorError('');
  };

  const submitEditor = async (e: FormEvent) => {
    e.preventDefault();
    if (!editor) return;
    const name = editor.name.trim();
    const sku = editor.sku.trim();
    const price = Number(editor.price);
    const cost = Number(editor.cost);
    const trade = Number(editor.trade);
    const min = Number(editor.min);
    const qtyMain = Number(editor.qtyMain || 0);
    const qtyBack = Number(editor.qtyBack || 0);
    if (!name) {
      setEditorError('Product name is required.');
      return;
    }
    if (!sku) {
      setEditorError('SKU is required.');
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      setEditorError('Retail price must be greater than 0.');
      return;
    }
    if (!Number.isFinite(cost) || cost <= 0) {
      setEditorError('Unit cost must be greater than 0.');
      return;
    }
    if (editor.trade !== '' && (!Number.isFinite(trade) || trade < 0)) {
      setEditorError('Wholesale price must be 0 or more.');
      return;
    }
    if (!Number.isFinite(min) || min < 0) {
      setEditorError('Reorder level must be 0 or more.');
      return;
    }
    if (editor.key === null) {
      if (qtyMain < 0 || qtyBack < 0) {
        setEditorError('Opening stock must be 0 or more.');
        return;
      }
      if (rows.some((r) => r.sku.toLowerCase() === sku.toLowerCase())) {
        setEditorError('A product with this SKU already exists.');
        return;
      }
    }
    setEditorError('');
    setEditorSaving(true);
    try {
      if (live) {
        const categoryId = liveCategories.find((c) => c.name === editor.category)?.id ?? null;
        if (editor.key === null) {
          const created = await catalogApi.createProduct({
            sku,
            name,
            selling_price: price,
            cost_price: cost,
            category_id: categoryId,
            minimum_stock: min,
          });
          if (qtyMain > 0) {
            await inventoryApi.adjust(created.id, {
              quantity_delta: qtyMain,
              reason: 'Opening stock',
              idempotency_key: newIdempotencyKey(),
            });
          }
          notify('Product added');
        } else {
          const row = rows.find((r) => r.key === editor.key);
          if (row?.apiId) {
            await catalogApi.updateProduct(row.apiId, {
              name,
              selling_price: price,
              cost_price: cost,
              category_id: categoryId,
              minimum_stock: min,
            });
            notify('Product updated');
          }
        }
        await loadLive();
      } else {
        // v2.6: signed in with no live backend — never save locally and
        // pretend it is the user's product. The error stays on the form.
        if (signedIn) {
          setEditorError('Could not save — the backend is unreachable. Your product was not saved.');
          return;
        }
        if (editor.key === null) {
          const nextId = Math.max(0, ...shop.products.map((p) => p.id)) + 1;
          shop.setShop({
            products: [
              {
                id: nextId,
                sku,
                name,
                category: editor.category,
                price,
                trade: trade || price,
                cost,
                qty: qtyMain,
                back: qtyBack,
                min,
              },
              ...shop.products,
            ],
          });
          notify('Product added (demo)');
        } else {
          const demoId = rows.find((r) => r.key === editor.key)?.demoId;
          shop.setShop({
            products: shop.products.map((p) =>
              p.id === demoId
                ? { ...p, name, category: editor.category, price, trade: trade || price, cost, min }
                : p,
            ),
          });
          notify('Product updated (demo)');
        }
      }
      setEditor(null);
    } catch (err) {
      setEditorError(err instanceof ApiError ? err.message : 'Could not save the product. Try again.');
    } finally {
      setEditorSaving(false);
    }
  };

  const deactivate = async (row: ProdRow) => {
    setDeactivating(row.key);
    try {
      if (live && row.apiId) {
        await catalogApi.updateProduct(row.apiId, { is_active: false });
        await loadLive();
        notify('Product deactivated');
      } else if (row.demoId !== null) {
        // Demo has no is_active flag: remove from the demo list and note it.
        shop.setShop({ products: shop.products.filter((p) => p.id !== row.demoId) });
        notify('Product removed (demo)');
      }
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not deactivate the product.');
    } finally {
      setDeactivating(null);
    }
  };

  const addCategory = async () => {
    const name = newCatName.trim();
    if (!name) {
      setCatError('Enter a category name.');
      return;
    }
    if (name.toLowerCase() === 'all') {
      setCatError('Choose a different category name.');
      return;
    }
    if (categories.some((c) => c.toLowerCase() === name.toLowerCase())) {
      setCatError('Choose a different category name.');
      return;
    }
    setCatError('');
    try {
      if (live) {
        await catalogApi.createCategory(name);
        await loadLive();
      } else {
        // v2.6: signed in with no live backend — never save locally and
        // pretend it is the user's category.
        if (signedIn) {
          setCatError('Could not add the category — the backend is unreachable. Your category was not saved.');
          return;
        }
        shop.setShop({ categories: [...shop.categories, name] });
      }
      setNewCatName('');
      notify('Category added');
    } catch (err) {
      setCatError(err instanceof ApiError ? err.message : 'Could not add the category.');
    }
  };

  const renameCategory = async (oldName: string) => {
    const name = renameValue.trim();
    if (!name) {
      setCatError('Enter a category name.');
      return;
    }
    if (name.toLowerCase() === 'all') {
      setCatError('Choose a different category name.');
      return;
    }
    if (name.toLowerCase() !== oldName.toLowerCase() && categories.some((c) => c.toLowerCase() === name.toLowerCase())) {
      setCatError('Choose a different category name.');
      return;
    }
    setCatError('');
    try {
      if (live) {
        const cat = liveCategories.find((c) => c.name === oldName);
        if (cat) await catalogApi.updateCategory(cat.id, { name });
        await loadLive();
      } else {
        // v2.6: signed in with no live backend — never save locally and
        // pretend it is the user's category.
        if (signedIn) {
          setCatError('Could not rename the category — the backend is unreachable. Your category was not renamed.');
          return;
        }
        shop.setShop({
          categories: shop.categories.map((c) => (c === oldName ? name : c)),
          products: shop.products.map((p) => (p.category === oldName ? { ...p, category: name } : p)),
        });
      }
      setRenameKey(null);
      notify('Category renamed');
    } catch (err) {
      setCatError(err instanceof ApiError ? err.message : 'Could not rename the category.');
    }
  };

  const exportProducts = () => {
    downloadCsv('products', [
      ['Product', 'SKU', 'Category', 'Unit cost', 'Retail price', 'Wholesale', 'Stock'],
      ...filtered.map((r) => [r.name, r.sku, r.category, r.cost, r.price, r.trade, r.stock]),
    ]);
    notify('Exported products.csv');
  };

  const editingRow = editor?.key ? rows.find((r) => r.key === editor.key) ?? null : null;

  return (
    <div>
      <div className="heading">
        <div>
          <h1>Products</h1>
          <p>
            {num(filtered.length)} products{live || signedIn ? '' : ' · demo data'}{' '}
            {live ? (
              <span className="pill mint">Live</span>
            ) : signedIn ? null : (
              <span className="pill gold">DEMO</span>
            )}
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={() => setCatModalOpen(true)}>
            <Icon name="Layers3" size={17} /> Categories
          </button>
          <button type="button" className="btn primary" onClick={() => openEditor()}>
            <Icon name="Plus" size={17} /> Add product
          </button>
        </div>
      </div>

      {live ? null : signedIn ? (
        <p className="note">
          Could not load your products — the backend is unreachable. Your product list is empty,
          not demo data.
        </p>
      ) : (
        <p className="note">
          Showing demo products — the backend is unreachable, so edits are saved in this browser only.
        </p>
      )}

      <section className="panel data-panel">
        <div className="toolbar">
          <label className="searchbox">
            <Icon name="Search" size={17} />
            <input
              placeholder="Search product or SKU"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOffset(0);
              }}
              aria-label="Search product or SKU"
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
          <div className="grow" />
          <label className="select">
            <select
              value={catFilter}
              onChange={(e) => {
                setCatFilter(e.target.value);
                setOffset(0);
              }}
              aria-label="Category filter"
            >
              <option value="All">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <Icon name="ChevronDown" size={15} />
          </label>
          <label className="select">
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'All' | 'Active' | 'Inactive');
                setOffset(0);
              }}
              aria-label="Status filter"
            >
              <option value="All">All statuses</option>
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
            </select>
            <Icon name="ChevronDown" size={15} />
          </label>
          <button type="button" className="btn" onClick={exportProducts}>
            <Icon name="Download" size={17} /> Export
          </button>
        </div>

        <DataTable
          heads={['Product name', 'SKU', 'Category', 'Unit cost', 'Retail price', 'Wholesale', 'Actions']}
          rows={pageRows.map((r) => (
            <tr key={r.key} className={r.isActive ? '' : 'muted'}>
              <td>{r.name}</td>
              <td>{r.sku}</td>
              <td>
                <CategoryTag category={r.category} categories={categories} />
              </td>
              <td>{money(r.cost, shop.store.currency)}</td>
              <td>
                <b>{money(r.price, shop.store.currency)}</b>
              </td>
              <td>{money(r.trade, shop.store.currency)}</td>
              <td>
                <button type="button" className="icon-btn" aria-label={`Edit ${r.name}`} title="Edit product" onClick={() => openEditor(r)}>
                  <Icon name="Pencil" size={17} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Adjust stock of ${r.name}`}
                  title="Adjust stock"
                  onClick={() => navigate(`/inventory?adjust=${r.apiId ?? r.demoId ?? ''}`)}
                >
                  <Icon name="PackagePlus" size={17} />
                </button>
                {r.isActive ? (
                  <button
                    type="button"
                    className="btn small danger"
                    disabled={deactivating === r.key}
                    onClick={() => {
                      if (window.confirm(`Deactivate ${r.name}? It will no longer appear in the catalogue.`)) {
                        void deactivate(r);
                      }
                    }}
                  >
                    Deactivate
                  </button>
                ) : (
                  <Pill status="Inactive" color="red" />
                )}
              </td>
            </tr>
          ))}
        />
        <Pager
          count={filtered.length}
          size={10}
          offset={offset}
          onPrev={() => setOffset(Math.max(0, offset - 10))}
          onNext={() => setOffset(offset + 10)}
        />
      </section>

      <Modal
        open={editor !== null}
        title={editingRow ? 'Edit product' : 'Add product'}
        sub={`Prices in ${shop.store.currency}`}
        icon="Tags"
        onClose={() => setEditor(null)}
      >
        {editor ? (
          <form onSubmit={submitEditor}>
            <div className="form-grid">
              <label className="field full">
                <span>Product name</span>
                <input
                  value={editor.name}
                  onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                  maxLength={72}
                  placeholder="Product name"
                  autoFocus
                />
              </label>
              <label className="field">
                <span>SKU</span>
                <input
                  value={editor.sku}
                  onChange={(e) => setEditor({ ...editor, sku: e.target.value })}
                  maxLength={25}
                  placeholder="ST-1001"
                  disabled={editingRow !== null}
                  title={editingRow ? 'SKU cannot be changed after creation' : undefined}
                />
              </label>
              <label className="field">
                <span>Category</span>
                <span className="select">
                  <select value={editor.category} onChange={(e) => setEditor({ ...editor, category: e.target.value })}>
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <Icon name="ChevronDown" size={15} />
                </span>
              </label>
              <label className="field">
                <span>Retail price</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={editor.price}
                  onChange={(e) => setEditor({ ...editor, price: e.target.value })}
                  placeholder="0"
                />
              </label>
              {live ? (
                <p className="note">Wholesale price is not stored by the backend — it is shown as the retail price.</p>
              ) : (
                <label className="field">
                  <span>Wholesale price</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={editor.trade}
                    onChange={(e) => setEditor({ ...editor, trade: e.target.value })}
                    placeholder="0"
                  />
                </label>
              )}
              <label className="field">
                <span>Unit cost</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={editor.cost}
                  onChange={(e) => setEditor({ ...editor, cost: e.target.value })}
                  placeholder="0"
                />
              </label>
              <label className="field">
                <span>Reorder level</span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={editor.min}
                  onChange={(e) => setEditor({ ...editor, min: e.target.value })}
                  placeholder="0"
                />
              </label>
              {editingRow ? null : (
                <>
                  <label className="field">
                    <span>Main branch stock</span>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={editor.qtyMain}
                      onChange={(e) => setEditor({ ...editor, qtyMain: e.target.value })}
                      placeholder="0"
                    />
                  </label>
                  {live ? null : (
                    <label className="field">
                      <span>Reserve stock</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={editor.qtyBack}
                        onChange={(e) => setEditor({ ...editor, qtyBack: e.target.value })}
                        placeholder="0"
                      />
                    </label>
                  )}
                </>
              )}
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
                {editorSaving ? 'Saving…' : editingRow ? 'Save changes' : 'Add product'}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal
        open={catModalOpen}
        title="Product categories"
        icon="Layers3"
        className="small-modal"
        onClose={() => {
          setCatModalOpen(false);
          setRenameKey(null);
          setCatError('');
        }}
      >
        <div className="category-list">
          {categories.map((c) => {
            const count = rows.filter((r) => r.category === c).length;
            const key = live ? (liveCategories.find((x) => x.name === c)?.id ?? c) : c;
            return (
              <div key={c} className="bill-row">
                <span>
                  <CategoryTag category={c} categories={categories} />
                </span>
                <span>
                  {count} {count === 1 ? 'product' : 'products'}
                </span>
                {renameKey === key ? (
                  <span className="rowflex">
                    <input
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      maxLength={100}
                      aria-label="New category name"
                      autoFocus
                    />
                    <button type="button" className="btn small primary" onClick={() => void renameCategory(c)}>
                      Save
                    </button>
                    <button type="button" className="btn small" onClick={() => setRenameKey(null)}>
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      setRenameKey(key);
                      setRenameValue(c);
                      setCatError('');
                    }}
                  >
                    Rename
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <form
          className="rowflex"
          style={{ marginTop: 18 }}
          onSubmit={(e) => {
            e.preventDefault();
            void addCategory();
          }}
        >
          <label className="field" style={{ flex: 1 }}>
            <span>New category</span>
            <input
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              maxLength={100}
              placeholder="Category name"
            />
          </label>
          <button type="submit" className="btn primary" style={{ alignSelf: 'flex-end' }}>
            Add
          </button>
        </form>
        {catError ? (
          <p className="form-error" role="alert">
            {catError}
          </p>
        ) : null}
        {live ? null : signedIn ? (
          <p className="note">Could not load your categories — the backend is unreachable.</p>
        ) : (
          <p className="note">Demo categories — saved in this browser only.</p>
        )}
      </Modal>
    </div>
  );
}

export default ProductsPage;
