// API layer — talks ONLY to real endpoints from API_INVENTORY.md
// (repo waqaszahoor2/Tajir-com, commit b67075dc, backend/app/api/v1/*).
//
// Conventions (API_INVENTORY.md §0, §2):
//  - Base: <VITE_API_BASE_URL or ""> + "/api/v1". Empty base = same-origin.
//  - Auth is a cookie session (smart_tajir_session, HttpOnly) — every request
//    uses credentials: 'include'. There is NO bearer/JWT auth.
//  - Every non-GET request sends header X-CSRF-Token with the value of the
//    smart_tajir_csrf cookie (read fresh per request). Login/setup-owner
//    ISSUE the cookies and are exempt from the CSRF check.
//  - Error envelope: { error: { code, message, details } }.
//  - Money is Decimal: Pydantic-model endpoints return JSON numbers, hand-built
//    dict endpoints return STRINGS. Normalise with toNum() on read.
//  - Idempotency: POST /pos/sales, /payments, /returns, /inventory/adjustments,
//    /inventory/reconcile all REQUIRE an idempotency_key (1-100 chars).
//    Generate a fresh UUID per user action; never reuse one across actions.
//
// ENDPOINTS THAT DO NOT EXIST — do NOT add functions for them:
//  - Suppliers / purchase orders / receiving (retired in the backend).
//  - Product / category / customer / expense DELETE (deactivate via PATCH
//    {is_active: false} instead; expenses have no deactivation at all).
//  - Sale line items in any response (no endpoint returns them; capture the
//    items you sent at create-sale time if you need a receipt).
//  - Sale returns list, filtered/paginated sales history (GET /pos/sales is
//    the latest 100, no filters), single-customer GET, single-expense GET.
//  - Notifications, TTS (spoken replies), password change/reset, user delete/disable.
//  - Backup download (server-side files only), payment-method config.
//  - GET /api/v1/backups/drive/callback must NOT be called directly (OAuth
//    redirect landing). GET /api/v1/nlp/* 404s on Vercel — feature-detect it.
//
// Voice STT exists: POST /api/v1/voice/transcribe (multipart, see voiceApi
// below) transcribes audio with Groq Whisper server-side. TTS does not.

export const API_BASE: string =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;

  constructor(status: number, code: string, message: string, details: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Normalise Decimal-as-number vs Decimal-as-string to a number. */
export function toNum(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Fresh UUID per user action, for the required idempotency_key fields. */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

function readCsrfToken(): string {
  const match = document.cookie.match(/(?:^|;\s*)smart_tajir_csrf=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : '';
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  /** Skip the CSRF header (login / setup-owner issue the cookies). */
  noCsrf?: boolean;
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    const errObj = (payload as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    throw new ApiError(
      res.status,
      errObj?.code ?? 'HTTP_ERROR',
      errObj?.message ?? `Request failed with status ${res.status}`,
      errObj?.details ?? null,
    );
  }
  if (payload === null) {
    // A 200 with a non-JSON body means the API is not actually there
    // (e.g. a static host rewriting /api/* to index.html). Treat it as
    // backend-unreachable instead of handing callers a null they crash on.
    throw new ApiError(0, 'NETWORK_ERROR', 'Backend unreachable. Check that the API server is running and VITE_API_BASE_URL is correct.');
  }
  return payload as T;
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const method = opts.method ?? 'GET';
  const headers: Record<string, string> = {};
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  if (method !== 'GET' && !opts.noCsrf) {
    const csrf = readCsrfToken();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, {
      method,
      headers,
      body,
      credentials: 'include',
    });
  } catch (err) {
    // Network failure — backend unreachable (server down, wrong base URL,
    // LAN host not reachable). Not an HTTP error.
    throw new ApiError(0, 'NETWORK_ERROR', 'Backend unreachable. Check that the API server is running and VITE_API_BASE_URL is correct.', err);
  }
  return handleResponse<T>(res);
}

/**
 * Multipart helper — same conventions as request() (credentials: 'include',
 * X-CSRF-Token on non-GET, same error envelope), but the body is a
 * FormData. Do NOT set Content-Type here: the browser sets
 * multipart/form-data with the boundary.
 */
async function requestMultipart<T>(path: string, form: FormData, method = 'POST'): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== 'GET') {
    const csrf = readCsrfToken();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, {
      method,
      headers,
      body: form,
      credentials: 'include',
    });
  } catch (err) {
    // Network failure — same as request().
    throw new ApiError(0, 'NETWORK_ERROR', 'Backend unreachable. Check that the API server is running and VITE_API_BASE_URL is correct.', err);
  }
  return handleResponse<T>(res);
}

function query(params: Record<string, string | number | boolean | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

// ------------------------------------------------------------------- health
export const healthApi = {
  /** DB liveness probe. No auth. Use for "backend up?" checks. */
  async check(): Promise<{ status: string }> {
    return request<{ status: string }>('/health');
  },
};

// --------------------------------------------------------------------- auth
export const authApi = {
  async login(username: string, password: string): Promise<{ csrf_token: string }> {
    return request<{ csrf_token: string }>('/auth/login', {
      method: 'POST',
      body: { username, password },
      noCsrf: true,
    });
  },
  async logout(): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/auth/logout', { method: 'POST' });
  },
  async me(): Promise<import('../types').ApiUser> {
    return request<import('../types').ApiUser>('/auth/me');
  },
  /**
   * First-owner bootstrap. Only call from an explicit first-run setup form:
   * it CREATES an owner (409 OWNER_ALREADY_CONFIGURED once one exists, and
   * in production it only works from localhost). Password must be 12-128 chars.
   */
  async setupOwner(username: string, password: string): Promise<{ csrf_token: string }> {
    return request<{ csrf_token: string }>('/auth/setup-owner', {
      method: 'POST',
      body: { username, password },
      noCsrf: true,
    });
  },
  async listUsers(): Promise<{ items: import('../types').ApiUser[] }> {
    return request<{ items: import('../types').ApiUser[] }>('/auth/users');
  },
  async createUser(username: string, password: string, role: 'Manager' | 'Accountant' | 'Employee') {
    return request<import('../types').ApiUser>('/auth/users', {
      method: 'POST',
      body: { username, password, role },
    });
  },
  async grantRole(userId: string, roleName: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(`/auth/users/${userId}/roles/${roleName}`, { method: 'POST' });
  },
  async revokeRole(userId: string, roleName: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(`/auth/users/${userId}/roles/${roleName}`, { method: 'DELETE' });
  },
  async listSessions(): Promise<unknown[]> {
    return request<unknown[]>('/auth/sessions');
  },
  async revokeSession(sessionId: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(`/auth/sessions/${sessionId}`, { method: 'DELETE' });
  },
};

// ------------------------------------------------------------------ catalog
export const catalogApi = {
  async listCategories(): Promise<import('../types').ApiCategory[]> {
    return request<import('../types').ApiCategory[]>('/catalog/categories');
  },
  async createCategory(name: string, parentId?: string | null, isActive = true) {
    return request<import('../types').ApiCategory>('/catalog/categories', {
      method: 'POST',
      body: { name, parent_id: parentId ?? null, is_active: isActive },
    });
  },
  async updateCategory(
    categoryId: string,
    patch: { name?: string; parent_id?: string | null; is_active?: boolean },
  ) {
    return request<import('../types').ApiCategory>(`/catalog/categories/${categoryId}`, {
      method: 'PATCH',
      body: patch,
    });
  },
  async listProducts(params: {
    q?: string;
    category_id?: string;
    is_active?: boolean;
    page?: number;
    page_size?: number;
  } = {}): Promise<import('../types').Page<import('../types').ApiProduct>> {
    return request<import('../types').Page<import('../types').ApiProduct>>(
      `/catalog/products${query(params)}`,
    );
  },
  async getProduct(productId: string): Promise<import('../types').ApiProduct> {
    return request<import('../types').ApiProduct>(`/catalog/products/${productId}`);
  },
  async createProduct(body: {
    sku: string;
    name: string;
    selling_price: number;
    category_id?: string | null;
    barcode?: string | null;
    unit?: string;
    cost_price?: number;
    tax_rate?: number;
    minimum_stock?: number;
    is_active?: boolean;
  }): Promise<import('../types').ApiProduct> {
    // NOTE: creating a product does NOT set stock — stock starts at 0.
    // Use inventoryApi.adjust() to add opening stock.
    return request<import('../types').ApiProduct>('/catalog/products', { method: 'POST', body });
  },
  async updateProduct(
    productId: string,
    patch: Partial<{
      category_id: string | null;
      sku: string;
      barcode: string | null;
      name: string;
      unit: string;
      selling_price: number;
      cost_price: number;
      tax_rate: number;
      minimum_stock: number;
      is_active: boolean;
    }>,
  ): Promise<import('../types').ApiProduct> {
    // No DELETE endpoint exists: "delete" a product with PATCH {is_active: false}.
    return request<import('../types').ApiProduct>(`/catalog/products/${productId}`, {
      method: 'PATCH',
      body: patch,
    });
  },
};

// ---------------------------------------------------------------- inventory
export const inventoryApi = {
  async balances(): Promise<{ items: import('../types').ApiInventoryBalance[] }> {
    return request<{ items: import('../types').ApiInventoryBalance[] }>('/inventory/balances');
  },
  async balance(productId: string): Promise<{
    product_id: string;
    quantity: number | string;
    reserved_quantity: number | string;
  }> {
    return request(`/inventory/balances/${productId}`);
  },
  async adjust(
    productId: string,
    body: {
      quantity_delta: number;
      reason: string;
      idempotency_key: string;
      movement_type?: 'ADJUSTMENT' | 'CORRECTION';
    },
  ) {
    return request(`/inventory/adjustments/${productId}`, { method: 'POST', body });
  },
  async reconcile(
    productId: string,
    body: { expected_quantity: number; reason: string; idempotency_key: string },
  ) {
    return request(`/inventory/reconcile/${productId}`, { method: 'POST', body });
  },
  async movements(productId: string): Promise<import('../types').ApiStockMovement[]> {
    return request<import('../types').ApiStockMovement[]>(`/inventory/movements/${productId}`);
  },
  async lowStock(): Promise<{ items: { product_id: string; sku: string; name: string }[] }> {
    return request<{ items: { product_id: string; sku: string; name: string }[] }>(
      '/inventory/low-stock',
    );
  },
  async valuation(): Promise<{ valuation: string }> {
    return request<{ valuation: string }>('/inventory/valuation');
  },
};

// ---------------------------------------------------------------------- POS
export type PaymentMethodName = 'cash' | 'card' | 'bank' | 'e-wallet' | 'mobile';

export const posApi = {
  /**
   * Create a sale. Totals/tax are computed server-side; stock is decremented
   * at sale time. The response has NO line items — save the items you sent
   * if you need a receipt. Partial payment allowed via `payments`.
   */
  async createSale(body: {
    customer_id?: string;
    items: { product_id: string; quantity: number; discount_amount?: number }[];
    discount_amount?: number;
    idempotency_key: string;
    payments?: {
      method: PaymentMethodName;
      amount: number;
      reference?: string;
      idempotency_key: string;
    }[];
  }): Promise<import('../types').ApiSale> {
    return request<import('../types').ApiSale>('/pos/sales', { method: 'POST', body });
  },
  /** Latest 100 sales only. No query params, no filters, totals only. */
  async listSales(): Promise<import('../types').ApiSale[]> {
    return request<import('../types').ApiSale[]>('/pos/sales');
  },
  async getSale(saleId: string): Promise<import('../types').ApiSale> {
    return request<import('../types').ApiSale>(`/pos/sales/${saleId}`);
  },
  async salePayment(
    saleId: string,
    body: {
      method: PaymentMethodName;
      amount: number;
      reference?: string;
      idempotency_key: string;
    },
  ): Promise<import('../types').ApiPayment> {
    return request<import('../types').ApiPayment>(`/pos/sales/${saleId}/payments`, {
      method: 'POST',
      body,
    });
  },
  /**
   * Create a sale return. NOTE: `sale_item_id` is the SaleItem id, NOT the
   * product id — and no endpoint returns SaleItem ids, so returns can only
   * be built from items captured at sale-creation time.
   */
  async createReturn(
    saleId: string,
    body: {
      items: { sale_item_id: string; quantity: number }[];
      reason?: string;
      idempotency_key: string;
    },
  ): Promise<{ id: string; refund_amount: string; reason: string | null }> {
    return request(`/pos/sales/${saleId}/returns`, { method: 'POST', body });
  },
  /** Void a sale (completed, no payments, no returns) and restock its items. */
  async cancelSale(saleId: string): Promise<{ id: string; status: string }> {
    return request(`/pos/sales/${saleId}/cancel`, { method: 'POST' });
  },
};

// ----------------------------------------------------------------- customers
export const customersApi = {
  async list(params: {
    q?: string;
    is_active?: boolean;
    page?: number;
    page_size?: number;
  } = {}): Promise<import('../types').Page<import('../types').ApiCustomer>> {
    return request<import('../types').Page<import('../types').ApiCustomer>>(
      `/customers${query(params)}`,
    );
  },
  async create(body: {
    name: string;
    phone?: string;
    email?: string;
    is_active?: boolean;
  }): Promise<import('../types').ApiCustomer> {
    return request<import('../types').ApiCustomer>('/customers', { method: 'POST', body });
  },
  async update(
    customerId: string,
    patch: { name?: string; phone?: string | null; email?: string | null; is_active?: boolean },
  ): Promise<import('../types').ApiCustomer> {
    // No DELETE endpoint: deactivate with PATCH {is_active: false}.
    // There is also no GET /customers/{id} single-customer endpoint.
    return request<import('../types').ApiCustomer>(`/customers/${customerId}`, {
      method: 'PATCH',
      body: patch,
    });
  },
  async purchases(
    customerId: string,
    params: { page?: number; page_size?: number } = {},
  ): Promise<
    import('../types').Page<{ id: string; status: string; total_amount: string; created_at: string }>
  > {
    return request(`/customers/${customerId}/purchases${query(params)}`);
  },
};

// ------------------------------------------------------------------ expenses
export const expensesApi = {
  async list(params: {
    category?: string;
    page?: number;
    page_size?: number;
  } = {}): Promise<import('../types').Page<import('../types').ApiExpense>> {
    return request<import('../types').Page<import('../types').ApiExpense>>(
      `/expenses${query(params)}`,
    );
  },
  async create(body: {
    category: string;
    amount: number;
    description?: string;
    incurred_at: string; // required — no default; send an ISO datetime
  }): Promise<import('../types').ApiExpense> {
    return request<import('../types').ApiExpense>('/expenses', { method: 'POST', body });
  },
  async update(
    expenseId: string,
    patch: { category?: string; amount?: number; description?: string; incurred_at?: string },
  ): Promise<import('../types').ApiExpense> {
    // No DELETE endpoint for expenses.
    return request<import('../types').ApiExpense>(`/expenses/${expenseId}`, {
      method: 'PATCH',
      body: patch,
    });
  },
};

// ------------------------------------------------------------------- reports
export const reportsApi = {
  /**
   * Sales + profit summary for an arbitrary range. start/end are REQUIRED and
   * must be timezone-aware ISO datetimes (e.g. 2026-12-01T00:00:00Z).
   */
  async sales(start: string, end: string): Promise<import('../types').ApiSalesReport> {
    return request<import('../types').ApiSalesReport>(`/reports/sales${query({ start, end })}`);
  },
  async salesDaily(): Promise<import('../types').ApiSalesReport> {
    return request<import('../types').ApiSalesReport>('/reports/sales/daily');
  },
  async salesWeekly(): Promise<import('../types').ApiSalesReport> {
    return request<import('../types').ApiSalesReport>('/reports/sales/weekly');
  },
  async salesMonthly(): Promise<import('../types').ApiSalesReport> {
    return request<import('../types').ApiSalesReport>('/reports/sales/monthly');
  },
  async topProducts(
    start: string,
    end: string,
    limit = 10,
  ): Promise<{ items: import('../types').ApiTopProduct[] }> {
    return request<{ items: import('../types').ApiTopProduct[] }>(
      `/reports/products/top${query({ start, end, limit })}`,
    );
  },
  async inventory(): Promise<{
    items: import('../types').ApiInventoryBalance[];
    valuation: string;
    low_stock: { id: string; sku: string; name: string }[];
  }> {
    return request('/reports/inventory');
  },
  /** Owner only. Unpaginated audit-event log for a range. */
  async employeeActivity(start: string, end: string): Promise<{ items: unknown[] }> {
    return request<{ items: unknown[] }>(`/reports/employee-activity${query({ start, end })}`);
  },
};

// ------------------------------------------------------------------ settings
export const settingsApi = {
  async get(): Promise<import('../types').ApiStoreSettings> {
    return request<import('../types').ApiStoreSettings>('/settings');
  },
  /**
   * Owner only. tax_rate must be a string with a % sign: "0%" | "5%" | "10%" |
   * "15%" | "17%". NOTE: it is display-only — POS tax is computed from each
   * product's own tax_rate; changing this does not change sale tax.
   */
  async update(body: {
    name: string;
    city: string;
    address?: string;
    tax_rate?: string;
  }): Promise<import('../types').ApiStoreSettings> {
    return request<import('../types').ApiStoreSettings>('/settings', { method: 'PATCH', body });
  },
};

// ------------------------------------------------------------------- backups
// Owner only (settings.manage). Backups are encrypted server-side files;
// there is NO download endpoint — Drive upload is the way out.
export const backupsApi = {
  async list(): Promise<{ items: import('../types').ApiBackup[] }> {
    return request<{ items: import('../types').ApiBackup[] }>('/backups');
  },
  async create(): Promise<import('../types').ApiBackup> {
    return request<import('../types').ApiBackup>('/backups', { method: 'POST' });
  },
  async queue(): Promise<{ items: unknown[] }> {
    return request<{ items: unknown[] }>('/backups/queue');
  },
  async driveStatus(): Promise<{
    authorized: boolean;
    token_file_configured: boolean;
    credentials_file_configured: boolean;
  }> {
    return request('/backups/drive/status');
  },
  async driveAuthorize(): Promise<{
    authorized: boolean;
    authorization_url?: string;
    state?: string;
    error?: string;
  }> {
    return request('/backups/drive/authorize', { method: 'POST' });
  },
  async uploadToDrive(fileName: string): Promise<{ drive_file_id: string }> {
    return request(`/backups/${encodeURIComponent(fileName)}/drive`, { method: 'POST' });
  },
  async retentionApply(): Promise<{ removed: string[] }> {
    return request<{ removed: string[] }>('/backups/retention/apply', { method: 'POST' });
  },
  async restoreTarget(
    fileName: string,
    targetPath: string,
  ): Promise<{ restored_target: string }> {
    return request(`/backups/${encodeURIComponent(fileName)}/restore-target`, {
      method: 'POST',
      body: { target_path: targetPath },
    });
  },
  /**
   * DESTRUCTIVE: replaces the live production database. Only call behind an
   * explicit typed-confirmation UI ("OVERWRITE_PRODUCTION").
   */
  async restoreProduction(fileName: string): Promise<{ production_database: string }> {
    return request(`/backups/${encodeURIComponent(fileName)}/restore-production`, {
      method: 'POST',
      body: { confirmation: 'OVERWRITE_PRODUCTION' },
    });
  },
};

// ---------------------------------------------------------------------- NLP
// OPTIONAL ROUTER: /api/v1/nlp/* is ABSENT on Vercel (nlp_engine is not
// deployed with backend/) — every call 404s there. Feature-detect: treat a
// 404 on POST /nlp/command as "NLP unavailable" and fall back to the local
// keyword reply in services/voice.ts. Business failures return HTTP 200 with
// ok: false (not 4xx); only auth/CSRF/validation failures return 4xx.
export const nlpApi = {
  async command(text: string): Promise<import('../types').NlpEnvelope<Record<string, unknown>>> {
    return request('/nlp/command', { method: 'POST', body: { text } });
  },
  async salesReport(start: string, end: string) {
    return request<import('../types').NlpEnvelope<import('../types').ApiSalesReport>>(
      `/nlp/sales-report${query({ start, end })}`,
    );
  },
  async productStock(productId: string) {
    return request<
      import('../types').NlpEnvelope<{
        product_id: string;
        quantity: string;
        reserved_quantity: string;
      }>
    >(`/nlp/products/${productId}/stock`);
  },
  async lowStock() {
    return request<
      import('../types').NlpEnvelope<{ items: { id: string; sku: string; name: string }[] }>
    >('/nlp/low-stock');
  },
  async createProduct(body: {
    sku: string;
    name: string;
    selling_price: number;
    barcode?: string;
    cost_price?: number;
    tax_rate?: number;
    minimum_stock?: number;
    confirmation: true;
  }) {
    return request<import('../types').NlpEnvelope<{ id: string; sku: string; name: string }>>(
      '/nlp/products',
      { method: 'POST', body },
    );
  },
  async stockAdjustment(body: {
    product_id: string;
    quantity_delta: number;
    reason: string;
    idempotency_key: string;
    confirmation: true;
  }) {
    return request<
      import('../types').NlpEnvelope<{ product_id: string; quantity: string; movement_id: string }>
    >('/nlp/stock-adjustments', { method: 'POST', body });
  },
  async audit(params: { page?: number; page_size?: number } = {}) {
    return request(`/nlp/audit${query(params)}`);
  },
};

// --------------------------------------------------------------------- voice
// Server-side speech-to-text (Groq Whisper whisper-large-v3-turbo).
// POST /api/v1/voice/transcribe — multipart/form-data {file, language?},
// auth required (session + CSRF, like every other mutation). Returns
// {text, language, model}; 503 VOICE_NOT_CONFIGURED when the server has no
// GROQ_API_KEY, 429 RATE_LIMITED when Groq is rate-limited. The frontend
// (services/speech.ts) falls back to browser Web Speech input in those
// cases. There is NO TTS endpoint — replies stay text-only.
export const voiceApi = {
  async transcribe(form: FormData): Promise<{
    text: string;
    language: string | null;
    model: string;
    note?: string;
  }> {
    return requestMultipart('/voice/transcribe', form);
  },
};

/** True when the backend answers the no-auth health probe. */
export async function isBackendReachable(): Promise<boolean> {
  try {
    const h = await healthApi.check();
    return h.status === 'ok';
  } catch {
    return false;
  }
}
