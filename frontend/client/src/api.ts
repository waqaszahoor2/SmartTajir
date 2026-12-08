export class ApiError extends Error {
  readonly status: number
  readonly code?: string

  constructor(
    message: string,
    status: number,
    code?: string,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export interface AuthUser {
  id: string
  username: string
  status: string
  roles: string[]
}

export interface Category {
  id: string
  name: string
  parent_id: string | null
  is_active: boolean
}

export interface Product {
  id: string
  category_id: string | null
  sku: string
  barcode: string | null
  name: string
  unit: string
  selling_price: string
  cost_price: string
  tax_rate: string
  minimum_stock: string
  is_active: boolean
}

export interface Customer {
  id: string
  name: string
  phone: string | null
  email: string | null
  is_active: boolean
  created_at: string
}

export interface Expense {
  id: string
  category: string
  amount: string
  description: string | null
  incurred_at: string
  created_at: string
}

export interface Sale {
  id: string
  status: string
  subtotal: string
  discount_total: string
  tax_total: string
  total_amount: string
  created_at?: string
}

export interface SaleResult extends Sale {
  paid_amount: string
  balance_due: string
  receipt_number: string | null
}

export interface InventoryRow {
  product_id: string
  name: string
  sku: string
  quantity: string
  minimum_stock: string
  low_stock: boolean
}

export interface SalesReport {
  revenue: string
  cost: string
  gross_profit: string
  expenses: string
  estimated_net_profit: string
  sale_count: number
  profit_methodology?: string
}

export interface StoreSettings {
  name: string
  city: string
  address: string
  tax_rate: string
}

export type UserRecord = AuthUser

export interface BackupRecord {
  id: string
  file_name: string
  checksum_sha256: string
  size_bytes: number
  algorithm: string
  drive_file_id: string | null
  drive_uploaded_at: string | null
  created_at: string
}

export interface NLPCommandResponse {
  ok: boolean
  data: {
    original_input: string
    normalized_input: string
    language_hints: string[]
    classification_status: string
    intent: string | null
    candidate_intents: string[]
    status?: string
    requires_confirmation?: boolean
    message?: string
    result?: Record<string, unknown>
  } | null
  error: {
    code: string
    message: string
  } | null
}

type ApiRequestInit = Omit<RequestInit, 'body'> & {
  body?: unknown
  csrf?: boolean
}

function csrfCookie(): string {
  const cookie = document.cookie
    .split('; ')
    .find((entry) => entry.startsWith('smart_tajir_csrf='))
  if (!cookie) {
    throw new ApiError('Your security token is unavailable. Sign in again.', 403)
  }
  return decodeURIComponent(cookie.slice('smart_tajir_csrf='.length))
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestInit = {},
): Promise<T> {
  const { body, csrf = true, headers: requestHeaders, ...requestOptions } = options
  const method = (requestOptions.method ?? 'GET').toUpperCase()
  const headers = new Headers(requestHeaders)
  headers.set('Accept', 'application/json')
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  if (method !== 'GET' && csrf) headers.set('X-CSRF-Token', csrfCookie())

  const response = await fetch(`/api/v1${path}`, {
    ...requestOptions,
    method,
    headers,
    credentials: 'include',
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    payload = null
  }

  if (!response.ok) {
    const body = payload as
      | { error?: { code?: string; message?: string }; detail?: string }
      | null
    throw new ApiError(
      body?.error?.message ?? body?.detail ?? `Request failed (${response.status}).`,
      response.status,
      body?.error?.code,
    )
  }
  return payload as T
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.'
}
