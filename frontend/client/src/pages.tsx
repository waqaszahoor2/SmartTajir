// oxlint-disable react/set-state-in-effect -- page loaders set state after asynchronous API responses.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  apiRequest,
  type AuthUser,
  type BackupRecord,
  type Category,
  type Customer,
  type Expense,
  type InventoryRow,
  type NLPCommandResponse,
  type Product,
  type Sale,
  type SaleResult,
  type SalesReport,
  type StoreSettings,
  type UserRecord,
} from './api'

export type PageName =
  | 'dashboard'
  | 'assistant'
  | 'products'
  | 'categories'
  | 'inventory'
  | 'pos'
  | 'sales'
  | 'customers'
  | 'expenses'
  | 'reports'
  | 'employees'
  | 'settings'
  | 'backups'

export interface PageProps {
  user: AuthUser
  onError: (error: unknown) => void
  onNotice: (message: string) => void
}

const money = (amount: string | number) =>
  `PKR ${Number(amount).toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`

const dateTime = (value: string | undefined) =>
  value ? new Date(value).toLocaleString() : '—'

const newKey = () => crypto.randomUUID()

function PageTitle({ title, description }: { title: string; description: string }) {
  return (
    <div className="page-title">
      <div>
        <p className="eyebrow">SMART TAJIR</p>
        <h1>{title}</h1>
        <p className="muted">{description}</p>
      </div>
    </div>
  )
}

function Loading() {
  return <p className="muted" role="status">Loading live data…</p>
}

function DashboardPage({ onError }: PageProps) {
  const [sales, setSales] = useState<Sale[]>([])
  const [inventory, setInventory] = useState<{ items: InventoryRow[] } | null>(null)
  const [loading, setLoading] = useState(true)
  const refresh = useCallback(async () => {
    try {
      const [saleRows, stock] = await Promise.all([
        apiRequest<Sale[]>('/pos/sales'),
        apiRequest<{ items: InventoryRow[] }>('/inventory/balances'),
      ])
      setSales(saleRows)
      setInventory(stock)
    } catch (error) {
      onError(error)
    } finally {
      setLoading(false)
    }
  }, [onError])
  useEffect(() => { void refresh() }, [refresh])

  const completedSales = sales.filter((sale) => sale.status.toLowerCase() === 'completed')
  const revenue = completedSales.reduce((sum, sale) => sum + Number(sale.total_amount), 0)
  const lowStock = inventory?.items.filter((item) => item.low_stock) ?? []

  return (
    <>
      <PageTitle title="Dashboard" description="A live snapshot of sales and inventory." />
      {loading ? <Loading /> : (
        <>
          <div className="metric-grid">
            <article className="metric-card"><span>Completed sales</span><strong>{completedSales.length}</strong></article>
            <article className="metric-card"><span>Completed value · all time</span><strong>{money(revenue)}</strong></article>
            <article className="metric-card"><span>Products tracked</span><strong>{inventory?.items.length ?? 0}</strong></article>
            <article className="metric-card warning"><span>At or below minimum stock</span><strong>{lowStock.length}</strong></article>
          </div>
          <section className="panel">
            <div className="panel-heading"><h2>Recent sales</h2><span className="muted">Live from the server</span></div>
            <SalesTable sales={sales.slice(0, 8)} />
          </section>
          <section className="panel">
            <div className="panel-heading"><h2>Low stock</h2><span className="muted">{lowStock.length} items</span></div>
            {lowStock.length === 0 ? <p className="muted">No products are at or below their minimum stock.</p> : (
              <div className="table-scroll"><table><thead><tr><th>Product</th><th>SKU</th><th>On hand</th><th>Minimum</th></tr></thead>
                <tbody>{lowStock.map((item) => <tr key={item.product_id}><td>{item.name}</td><td>{item.sku}</td><td>{item.quantity}</td><td>{item.minimum_stock}</td></tr>)}</tbody>
              </table></div>
            )}
          </section>
        </>
      )}
    </>
  )
}

function SalesTable({ sales }: { sales: Sale[] }) {
  return sales.length === 0 ? <p className="muted">No sales recorded yet.</p> : (
    <div className="table-scroll"><table><thead><tr><th>Date</th><th>Status</th><th>Subtotal</th><th>Tax</th><th>Total</th></tr></thead>
      <tbody>{sales.map((sale) => <tr key={sale.id}><td>{dateTime(sale.created_at)}</td><td><span className="status">{sale.status}</span></td><td>{money(sale.subtotal)}</td><td>{money(sale.tax_total)}</td><td>{money(sale.total_amount)}</td></tr>)}</tbody>
    </table></div>
  )
}

function ProductsPage({ user, onError, onNotice }: PageProps) {
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [form, setForm] = useState({ sku: '', name: '', unit: 'unit', selling_price: '', cost_price: '0', tax_rate: '0', minimum_stock: '0', category_id: '' })
  const canWrite = user.roles.some((role) => role === 'Owner' || role === 'Manager')

  const refresh = useCallback(async () => {
    try {
      const [productResult, categoryRows] = await Promise.all([
        apiRequest<{ items: Product[] }>('/catalog/products?page_size=100'),
        apiRequest<Category[]>('/catalog/categories'),
      ])
      setProducts(productResult.items)
      setCategories(categoryRows)
    } catch (error) { onError(error) } finally { setLoading(false) }
  }, [onError])
  useEffect(() => { void refresh() }, [refresh])

  const visibleProducts = useMemo(() => {
    const term = query.trim().toLowerCase()
    return term ? products.filter((product) =>
      `${product.name} ${product.sku} ${product.barcode ?? ''}`.toLowerCase().includes(term),
    ) : products
  }, [products, query])

  async function createProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      await apiRequest<Product>('/catalog/products', {
        method: 'POST',
        body: { ...form, category_id: form.category_id || null, is_active: true },
      })
      setForm({ sku: '', name: '', unit: 'unit', selling_price: '', cost_price: '0', tax_rate: '0', minimum_stock: '0', category_id: '' })
      onNotice('Product added.')
      await refresh()
    } catch (error) { onError(error) }
  }

  return (
    <>
      <PageTitle title="Products" description="Manage the live product catalog used by checkout and stock." />
      <section className="panel">
        <div className="panel-heading"><h2>Catalog</h2><span className="muted">{products.length} products</span></div>
        <label className="search-field">Search products<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, SKU, or barcode" /></label>
        {loading ? <Loading /> : visibleProducts.length === 0 ? <p className="muted">No matching products.</p> : (
          <div className="table-scroll"><table><thead><tr><th>Product</th><th>SKU</th><th>Unit</th><th>Price</th><th>Tax</th><th>Status</th></tr></thead>
            <tbody>{visibleProducts.map((product) => <tr key={product.id}><td>{product.name}</td><td>{product.sku}</td><td>{product.unit}</td><td>{money(product.selling_price)}</td><td>{product.tax_rate}%</td><td>{product.is_active ? 'Active' : 'Inactive'}</td></tr>)}</tbody>
          </table></div>
        )}
      </section>
      {canWrite && (
        <section className="panel">
          <div className="panel-heading"><h2>Add product</h2></div>
          <form className="form-grid" onSubmit={createProduct}>
            <label>Product name<input required maxLength={200} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
            <label>SKU<input required maxLength={80} value={form.sku} onChange={(event) => setForm({ ...form, sku: event.target.value })} /></label>
            <label>Category<select value={form.category_id} onChange={(event) => setForm({ ...form, category_id: event.target.value })}><option value="">Uncategorized</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
            <label>Unit<input required maxLength={30} value={form.unit} onChange={(event) => setForm({ ...form, unit: event.target.value })} /></label>
            <label>Selling price<input required type="number" min="0" step="0.01" value={form.selling_price} onChange={(event) => setForm({ ...form, selling_price: event.target.value })} /></label>
            <label>Cost price<input type="number" min="0" step="0.01" value={form.cost_price} onChange={(event) => setForm({ ...form, cost_price: event.target.value })} /></label>
            <label>Tax rate (%)<input type="number" min="0" max="100" step="0.01" value={form.tax_rate} onChange={(event) => setForm({ ...form, tax_rate: event.target.value })} /></label>
            <label>Minimum stock<input type="number" min="0" step="0.001" value={form.minimum_stock} onChange={(event) => setForm({ ...form, minimum_stock: event.target.value })} /></label>
            <button className="button primary" type="submit">Save product</button>
          </form>
        </section>
      )}
    </>
  )
}

function CategoriesPage({ user, onError, onNotice }: PageProps) {
  const [categories, setCategories] = useState<Category[]>([])
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(true)
  const canWrite = user.roles.some((role) => role === 'Owner' || role === 'Manager')
  const refresh = useCallback(async () => {
    try { setCategories(await apiRequest<Category[]>('/catalog/categories')) }
    catch (error) { onError(error) } finally { setLoading(false) }
  }, [onError])
  useEffect(() => { void refresh() }, [refresh])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      await apiRequest<Category>('/catalog/categories', { method: 'POST', body: { name, is_active: true } })
      setName('')
      onNotice('Category added.')
      await refresh()
    } catch (error) { onError(error) }
  }
  return (
    <>
      <PageTitle title="Categories" description="Organize products with server-managed categories." />
      <section className="panel"><div className="panel-heading"><h2>Categories</h2><span className="muted">{categories.length} total</span></div>
        {loading ? <Loading /> : <ul className="simple-list">{categories.map((category) => <li key={category.id}><span>{category.name}</span><span className="muted">{category.is_active ? 'Active' : 'Inactive'}</span></li>)}</ul>}
      </section>
      {canWrite && <section className="panel"><div className="panel-heading"><h2>Add category</h2></div>
        <form className="inline-form" onSubmit={submit}><label>Category name<input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} /></label><button className="button primary" type="submit">Add category</button></form>
      </section>}
    </>
  )
}

function InventoryPage({ user, onError, onNotice }: PageProps) {
  const [rows, setRows] = useState<InventoryRow[]>([])
  const [loading, setLoading] = useState(true)
  const [productId, setProductId] = useState('')
  const [delta, setDelta] = useState('')
  const [reason, setReason] = useState('')
  const [operationKey, setOperationKey] = useState(newKey)
  const canAdjust = user.roles.some((role) => role === 'Owner' || role === 'Manager')
  const refresh = useCallback(async () => {
    try { setRows((await apiRequest<{ items: InventoryRow[] }>('/inventory/balances')).items) }
    catch (error) { onError(error) } finally { setLoading(false) }
  }, [onError])
  useEffect(() => { void refresh() }, [refresh])

  async function adjust(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      await apiRequest(`/inventory/adjustments/${encodeURIComponent(productId)}`, {
        method: 'POST',
        body: { quantity_delta: delta, reason, idempotency_key: operationKey },
      })
      setDelta('')
      setReason('')
      setOperationKey(newKey())
      onNotice('Inventory adjustment recorded.')
      await refresh()
    } catch (error) { onError(error) }
  }
  return (
    <>
      <PageTitle title="Inventory" description="Review current stock and record auditable adjustments." />
      <section className="panel"><div className="panel-heading"><h2>Stock balances</h2></div>
        {loading ? <Loading /> : <div className="table-scroll"><table><thead><tr><th>Product</th><th>SKU</th><th>On hand</th><th>Minimum</th><th>Level</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.product_id}><td>{row.name}</td><td>{row.sku}</td><td>{row.quantity}</td><td>{row.minimum_stock}</td><td><span className={row.low_stock ? 'status warning' : 'status'}>{row.low_stock ? 'Low' : 'OK'}</span></td></tr>)}</tbody>
        </table></div>}
      </section>
      {canAdjust && <section className="panel"><div className="panel-heading"><h2>Adjust stock</h2></div>
        <form className="form-grid" onSubmit={adjust}>
          <label>Product<select required value={productId} onChange={(event) => setProductId(event.target.value)}><option value="">Select a product</option>{rows.map((row) => <option key={row.product_id} value={row.product_id}>{row.name} ({row.sku})</option>)}</select></label>
          <label>Quantity change<input required type="number" step="0.001" value={delta} onChange={(event) => setDelta(event.target.value)} placeholder="Use a negative value to remove stock" /></label>
          <label className="wide">Reason<input required minLength={3} maxLength={255} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
          <button className="button primary" type="submit" disabled={!productId}>Record adjustment</button>
        </form>
      </section>}
    </>
  )
}

function PosPage({ onError, onNotice }: PageProps) {
  const [products, setProducts] = useState<Product[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [loading, setLoading] = useState(true)
  const [productId, setProductId] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [method, setMethod] = useState('cash')
  const [cart, setCart] = useState<Record<string, number>>({})
  const [saleKey, setSaleKey] = useState(newKey)
  const [pendingPayment, setPendingPayment] = useState<{ sale: SaleResult; key: string } | null>(null)
  const refresh = useCallback(async () => {
    try {
      const [productResult, customerResult] = await Promise.all([
        apiRequest<{ items: Product[] }>('/catalog/products?is_active=true&page_size=100'),
        apiRequest<{ items: Customer[] }>('/customers?is_active=true&page_size=100'),
      ])
      setProducts(productResult.items)
      setCustomers(customerResult.items)
    } catch (error) { onError(error) } finally { setLoading(false) }
  }, [onError])
  useEffect(() => { void refresh() }, [refresh])

  const lines = Object.entries(cart).flatMap(([id, quantity]) => {
    const product = products.find((item) => item.id === id)
    return product ? [{ product, quantity }] : []
  })

  async function createSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lines.length === 0 || pendingPayment) return
    try {
      const sale = await apiRequest<SaleResult>('/pos/sales', {
        method: 'POST',
        body: {
          customer_id: customerId || null,
          items: lines.map(({ product, quantity }) => ({ product_id: product.id, quantity: String(quantity) })),
          idempotency_key: saleKey,
          payments: [],
        },
      })
      setCart({})
      setPendingPayment({ sale, key: newKey() })
      onNotice(`Sale created. Server-calculated total: ${money(sale.total_amount)}.`)
    } catch (error) { onError(error) }
  }

  async function recordPayment() {
    if (!pendingPayment) return
    try {
      await apiRequest(`/pos/sales/${encodeURIComponent(pendingPayment.sale.id)}/payments`, {
        method: 'POST',
        body: {
          method,
          amount: pendingPayment.sale.total_amount,
          idempotency_key: pendingPayment.key,
        },
      })
      setPendingPayment(null)
      setSaleKey(newKey())
      onNotice('Payment recorded.')
    } catch (error) { onError(error) }
  }

  return (
    <>
      <PageTitle title="Point of sale" description="Create an online sale using live products and server-calculated totals." />
      {loading ? <Loading /> : (
        <div className="pos-layout">
          <section className="panel"><div className="panel-heading"><h2>Build a sale</h2></div>
            <form onSubmit={createSale}>
              <label>Product<select value={productId} onChange={(event) => setProductId(event.target.value)}><option value="">Select a product</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name} · {product.sku} · {money(product.selling_price)}</option>)}</select></label>
              <button className="button secondary add-line" type="button" disabled={!productId || Boolean(pendingPayment)} onClick={() => { setCart({ ...cart, [productId]: (cart[productId] ?? 0) + 1 }); setProductId('') }}>Add item</button>
              <label>Customer<select value={customerId} onChange={(event) => setCustomerId(event.target.value)}><option value="">Walk-in customer</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label>
              <label>Payment method<select value={method} onChange={(event) => setMethod(event.target.value)}><option value="cash">Cash</option><option value="card">Card</option><option value="bank">Bank transfer</option><option value="e-wallet">E-wallet</option></select></label>
              <button className="button primary" type="submit" disabled={lines.length === 0 || Boolean(pendingPayment)}>Create sale</button>
            </form>
          </section>
          <section className="panel"><div className="panel-heading"><h2>Current bill</h2></div>
            {lines.length === 0 ? <p className="muted">Add products to start a sale.</p> : <ul className="simple-list">{lines.map(({ product, quantity }) => <li key={product.id}><span>{product.name} × {quantity}</span><span>{money(Number(product.selling_price) * quantity)}</span><button className="text-button" type="button" aria-label={`Remove ${product.name}`} onClick={() => { const next = { ...cart }; delete next[product.id]; setCart(next) }}>Remove</button></li>)}</ul>}
            <p className="muted">Final tax and total are calculated by the server before payment is recorded.</p>
            {pendingPayment && <div className="payment-confirm"><p>Sale {pendingPayment.sale.receipt_number ?? pendingPayment.sale.id} · {money(pendingPayment.sale.total_amount)}</p><button className="button primary" type="button" onClick={() => void recordPayment()}>Record payment</button></div>}
          </section>
        </div>
      )}
    </>
  )
}

function SalesPage({ onError }: PageProps) {
  const [sales, setSales] = useState<Sale[]>([])
  const [loading, setLoading] = useState(true)
  const refresh = useCallback(async () => {
    try { setSales(await apiRequest<Sale[]>('/pos/sales')) }
    catch (error) { onError(error) } finally { setLoading(false) }
  }, [onError])
  useEffect(() => { void refresh() }, [refresh])
  return (
    <>
      <PageTitle title="Sales" description="Transactions returned by the live point-of-sale API." />
      <section className="panel"><div className="panel-heading"><h2>Sales history</h2><span className="muted">{sales.length} records</span></div>
        {loading ? <Loading /> : <SalesTable sales={sales} />}
      </section>
    </>
  )
}

function CustomersPage({ user, onError, onNotice }: PageProps) {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState({ name: '', phone: '', email: '' })
  const canWrite = user.roles.some((role) => ['Owner', 'Manager', 'Employee'].includes(role))
  const refresh = useCallback(async () => {
    try { setCustomers((await apiRequest<{ items: Customer[] }>('/customers?page_size=100')).items) }
    catch (error) { onError(error) } finally { setLoading(false) }
  }, [onError])
  useEffect(() => { void refresh() }, [refresh])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      await apiRequest<Customer>('/customers', { method: 'POST', body: { ...form, is_active: true } })
      setForm({ name: '', phone: '', email: '' })
      onNotice('Customer added.')
      await refresh()
    } catch (error) { onError(error) }
  }
  return (
    <>
      <PageTitle title="Customers" description="Customer records and purchase history are read from the backend." />
      <section className="panel"><div className="panel-heading"><h2>Customers</h2><span className="muted">{customers.length} records</span></div>
        {loading ? <Loading /> : <div className="table-scroll"><table><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Status</th></tr></thead><tbody>{customers.map((customer) => <tr key={customer.id}><td>{customer.name}</td><td>{customer.phone ?? '—'}</td><td>{customer.email ?? '—'}</td><td>{customer.is_active ? 'Active' : 'Inactive'}</td></tr>)}</tbody></table></div>}
      </section>
      {canWrite && <section className="panel"><div className="panel-heading"><h2>Add customer</h2></div><form className="form-grid" onSubmit={submit}>
        <label>Name<input required maxLength={200} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label>Phone<input maxLength={30} value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>
        <label>Email<input type="email" maxLength={255} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
        <button className="button primary" type="submit">Save customer</button>
      </form></section>}
    </>
  )
}

function ExpensesPage({ user, onError, onNotice }: PageProps) {
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState({ category: '', amount: '', description: '', incurred_at: '' })
  const canWrite = user.roles.some((role) => role === 'Owner' || role === 'Manager')
  const refresh = useCallback(async () => {
    try { setExpenses((await apiRequest<{ items: Expense[] }>('/expenses?page_size=100')).items) }
    catch (error) { onError(error) } finally { setLoading(false) }
  }, [onError])
  useEffect(() => { void refresh() }, [refresh])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      await apiRequest<Expense>('/expenses', { method: 'POST', body: { ...form, amount: form.amount, incurred_at: new Date(form.incurred_at).toISOString() } })
      setForm({ category: '', amount: '', description: '', incurred_at: '' })
      onNotice('Expense recorded.')
      await refresh()
    } catch (error) { onError(error) }
  }
  return (
    <>
      <PageTitle title="Expenses" description="Operating expenses are persisted by the backend." />
      <section className="panel"><div className="panel-heading"><h2>Recent expenses</h2></div>
        {loading ? <Loading /> : <div className="table-scroll"><table><thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Amount</th></tr></thead><tbody>{expenses.map((expense) => <tr key={expense.id}><td>{dateTime(expense.incurred_at)}</td><td>{expense.category}</td><td>{expense.description ?? '—'}</td><td>{money(expense.amount)}</td></tr>)}</tbody></table></div>}
      </section>
      {canWrite && <section className="panel"><div className="panel-heading"><h2>Record expense</h2></div><form className="form-grid" onSubmit={submit}>
        <label>Category<input required maxLength={100} value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} /></label>
        <label>Amount<input required type="number" min="0" step="0.01" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} /></label>
        <label>Description<input maxLength={255} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
        <label>Date and time<input required type="datetime-local" value={form.incurred_at} onChange={(event) => setForm({ ...form, incurred_at: event.target.value })} /></label>
        <button className="button primary" type="submit">Save expense</button>
      </form></section>}
    </>
  )
}

function ReportsPage({ onError }: PageProps) {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily')
  const [report, setReport] = useState<SalesReport | null>(null)
  const [loading, setLoading] = useState(true)
  const refresh = useCallback(async () => {
    try { setReport(await apiRequest<SalesReport>(`/reports/sales/${period}`)) }
    catch (error) { onError(error) } finally { setLoading(false) }
  }, [onError, period])
  useEffect(() => { void refresh() }, [refresh])
  return (
    <>
      <PageTitle title="Reports" description="Sales and financial summaries calculated by the backend." />
      <section className="panel"><div className="panel-heading"><h2>Sales summary</h2><label className="compact-label">Period<select value={period} onChange={(event) => setPeriod(event.target.value as typeof period)}><option value="daily">Today</option><option value="weekly">Last 7 days</option><option value="monthly">Last 30 days</option></select></label></div>
        {loading ? <Loading /> : report && <div className="metric-grid"><article className="metric-card"><span>Revenue</span><strong>{money(report.revenue)}</strong></article><article className="metric-card"><span>Cost</span><strong>{money(report.cost)}</strong></article><article className="metric-card"><span>Gross profit</span><strong>{money(report.gross_profit)}</strong></article><article className="metric-card"><span>Expenses</span><strong>{money(report.expenses)}</strong></article><article className="metric-card"><span>Estimated net</span><strong>{money(report.estimated_net_profit)}</strong></article><article className="metric-card"><span>Sales count</span><strong>{report.sale_count}</strong></article></div>}
        {report?.profit_methodology && <p className="muted methodology">{report.profit_methodology}</p>}
      </section>
    </>
  )
}

function EmployeesPage({ user, onError, onNotice }: PageProps) {
  const [users, setUsers] = useState<UserRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState({ username: '', password: '', role: 'Employee' })
  const canManage = user.roles.includes('Owner')
  const refresh = useCallback(async () => {
    try { setUsers((await apiRequest<{ items: UserRecord[] }>('/auth/users')).items) }
    catch (error) { onError(error) } finally { setLoading(false) }
  }, [onError])
  useEffect(() => { void refresh() }, [refresh])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      await apiRequest('/auth/users', { method: 'POST', body: form })
      setForm({ username: '', password: '', role: 'Employee' })
      onNotice('User created.')
      await refresh()
    } catch (error) { onError(error) }
  }
  return (
    <>
      <PageTitle title="Employees" description="Staff accounts and assigned roles from the authentication API." />
      <section className="panel"><div className="panel-heading"><h2>Team</h2></div>{loading ? <Loading /> : <div className="table-scroll"><table><thead><tr><th>Username</th><th>Role</th><th>Status</th></tr></thead><tbody>{users.map((record) => <tr key={record.id}><td>{record.username}</td><td>{record.roles.join(', ')}</td><td>{record.status}</td></tr>)}</tbody></table></div>}</section>
      {canManage && <section className="panel"><div className="panel-heading"><h2>Create employee account</h2></div><form className="form-grid" onSubmit={submit}>
        <label>Username<input required minLength={3} maxLength={80} value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} /></label>
        <label>Temporary password<input required type="password" minLength={12} maxLength={128} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /></label>
        <label>Role<select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}><option>Employee</option><option>Manager</option><option>Accountant</option></select></label>
        <button className="button primary" type="submit">Create account</button>
      </form></section>}
    </>
  )
}

function SettingsPage({ onError, onNotice }: PageProps) {
  const [settings, setSettings] = useState<StoreSettings>({ name: '', city: '', address: '', tax_rate: '5%' })
  const [loading, setLoading] = useState(true)
  const refresh = useCallback(async () => {
    try { setSettings(await apiRequest<StoreSettings>('/settings')) }
    catch (error) { onError(error) } finally { setLoading(false) }
  }, [onError])
  useEffect(() => { void refresh() }, [refresh])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      setSettings(await apiRequest<StoreSettings>('/settings', { method: 'PATCH', body: settings }))
      onNotice('Store settings saved.')
    } catch (error) { onError(error) }
  }
  return (
    <>
      <PageTitle title="Settings" description="Store configuration is saved on the backend." />
      <section className="panel"><div className="panel-heading"><h2>Store details</h2></div>
        {loading ? <Loading /> : <form className="form-grid" onSubmit={submit}>
          <label>Store name<input required maxLength={200} value={settings.name} onChange={(event) => setSettings({ ...settings, name: event.target.value })} /></label>
          <label>City<input required maxLength={100} value={settings.city} onChange={(event) => setSettings({ ...settings, city: event.target.value })} /></label>
          <label>Address<input maxLength={255} value={settings.address} onChange={(event) => setSettings({ ...settings, address: event.target.value })} /></label>
          <label>Default tax rate<select value={settings.tax_rate} onChange={(event) => setSettings({ ...settings, tax_rate: event.target.value })}><option>0%</option><option>5%</option><option>10%</option><option>15%</option><option>17%</option></select></label>
          <button className="button primary" type="submit">Save settings</button>
        </form>}
      </section>
    </>
  )
}

function BackupsPage({ onError, onNotice }: PageProps) {
  const [backups, setBackups] = useState<BackupRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const refresh = useCallback(async () => {
    try { setBackups((await apiRequest<{ items: BackupRecord[] }>('/backups')).items) }
    catch (error) { onError(error) } finally { setLoading(false) }
  }, [onError])
  useEffect(() => { void refresh() }, [refresh])
  async function createBackup() {
    setCreating(true)
    try {
      await apiRequest('/backups', { method: 'POST' })
      onNotice('Encrypted backup created.')
      await refresh()
    } catch (error) { onError(error) } finally { setCreating(false) }
  }
  return (
    <>
      <PageTitle title="Backups" description="Create and review encrypted server backups. Restore is intentionally not exposed here." />
      <section className="panel"><div className="panel-heading"><h2>Available backups</h2><button className="button primary" type="button" onClick={() => void createBackup()} disabled={creating}>{creating ? 'Creating…' : 'Create backup'}</button></div>
        {loading ? <Loading /> : backups.length === 0 ? <p className="muted">No backups found.</p> : <div className="table-scroll"><table><thead><tr><th>Created</th><th>File</th><th>Size</th><th>Encryption</th><th>Cloud copy</th></tr></thead><tbody>{backups.map((backup) => <tr key={backup.id}><td>{dateTime(backup.created_at)}</td><td>{backup.file_name}</td><td>{(backup.size_bytes / 1024).toFixed(1)} KB</td><td>{backup.algorithm}</td><td>{backup.drive_file_id ? 'Uploaded' : 'Local only'}</td></tr>)}</tbody></table></div>}
      </section>
    </>
  )
}

function AssistantPage({ onError }: PageProps) {
  const [text, setText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [response, setResponse] = useState<NLPCommandResponse | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitting(true)
    try {
      setResponse(
        await apiRequest<NLPCommandResponse>('/nlp/command', {
          method: 'POST',
          body: { text },
        }),
      )
    } catch (error) {
      onError(error)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <PageTitle title="Assistant" description="Offline multilingual command interpreter (English, Urdu, Roman Urdu)." />
      <section className="panel">
        <div className="panel-heading"><h2>Run command</h2></div>
        <form className="inline-form" onSubmit={submit}>
          <label className="wide">
            Command
            <input
              required
              maxLength={2000}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="e.g. Show today's sales, low stock walay products dikhao"
            />
          </label>
          <button className="button primary" type="submit" disabled={submitting}>
            {submitting ? 'Interpreting…' : 'Send'}
          </button>
        </form>
      </section>
      {response && (
        <section className="panel">
          <div className="panel-heading">
            <h2>Interpretation</h2>
            <span className="status">{response.ok ? (response.data?.status ?? 'accepted') : (response.error?.code ?? 'error')}</span>
          </div>
          {response.data && (
            <div className="metric-grid">
              <article className="metric-card"><span>Intent</span><strong>{response.data.intent ?? 'None'}</strong></article>
              <article className="metric-card"><span>Languages</span><strong>{response.data.language_hints.join(', ') || '—'}</strong></article>
              <article className="metric-card"><span>Normalized</span><strong>{response.data.normalized_input}</strong></article>
            </div>
          )}
          {response.error && <p className="inline-error" role="alert">{response.error.code}: {response.error.message}</p>}
          {response.data?.message && <p className="muted">{response.data.message}</p>}
          {response.data?.result && (
            <pre className="panel">{JSON.stringify(response.data.result, null, 2)}</pre>
          )}
        </section>
      )}
    </>
  )
}

export function PageContent({ page, ...props }: PageProps & { page: PageName }) {
  switch (page) {
    case 'dashboard': return <DashboardPage {...props} />
    case 'assistant': return <AssistantPage {...props} />
    case 'products': return <ProductsPage {...props} />
    case 'categories': return <CategoriesPage {...props} />
    case 'inventory': return <InventoryPage {...props} />
    case 'pos': return <PosPage {...props} />
    case 'sales': return <SalesPage {...props} />
    case 'customers': return <CustomersPage {...props} />
    case 'expenses': return <ExpensesPage {...props} />
    case 'reports': return <ReportsPage {...props} />
    case 'employees': return <EmployeesPage {...props} />
    case 'settings': return <SettingsPage {...props} />
    case 'backups': return <BackupsPage {...props} />
  }
}
