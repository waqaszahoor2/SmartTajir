import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  apiRequest,
  ApiError,
  errorMessage,
  type AuthUser,
} from './api'
import { PageContent, type PageName } from './pages'
import './App.css'

const navigation: { name: PageName; label: string; group: string }[] = [
  { name: 'dashboard', label: 'Dashboard', group: 'Overview' },
  { name: 'assistant', label: 'Assistant', group: 'Overview' },
  { name: 'products', label: 'Products', group: 'Catalog' },
  { name: 'categories', label: 'Categories', group: 'Catalog' },
  { name: 'inventory', label: 'Inventory', group: 'Catalog' },
  { name: 'pos', label: 'Point of sale', group: 'Sales' },
  { name: 'sales', label: 'Sales history', group: 'Sales' },
  { name: 'customers', label: 'Customers', group: 'Sales' },
  { name: 'expenses', label: 'Expenses', group: 'Finance' },
  { name: 'reports', label: 'Reports', group: 'Finance' },
  { name: 'employees', label: 'Employees', group: 'Admin' },
  { name: 'settings', label: 'Settings', group: 'Admin' },
  { name: 'backups', label: 'Backups', group: 'Admin' },
]

function LoginPage({
  onAuthenticated,
  onError,
  initialError,
}: {
  onAuthenticated: (user: AuthUser) => void
  onError: (message: string) => void
  initialError: string
}) {
  const [mode, setMode] = useState<'login' | 'setup'>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [message, setMessage] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMessage('')
    setSubmitting(true)
    try {
      await apiRequest(mode === 'login' ? '/auth/login' : '/auth/setup-owner', {
        method: 'POST',
        body: { username, password },
        csrf: false,
      })
      const user = await apiRequest<AuthUser>('/auth/me')
      onAuthenticated(user)
    } catch (error) {
      const text = errorMessage(error)
      setMessage(text)
      onError(text)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="brand-mark" aria-hidden="true">ST</div>
        <p className="eyebrow">SMART TAJIR</p>
        <h1>{mode === 'login' ? 'Welcome back' : 'Set up your store'}</h1>
        <p className="muted">{mode === 'login' ? 'Sign in to manage your business.' : 'Create the first owner account to get started.'}</p>
        <form onSubmit={submit} className="auth-form">
          <label>Username<input autoComplete="username" required minLength={3} maxLength={80} value={username} onChange={(event) => setUsername(event.target.value)} /></label>
          <label>Password<input autoComplete={mode === 'login' ? 'current-password' : 'new-password'} type="password" required minLength={mode === 'login' ? 1 : 12} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          {(message || initialError) && <p className="inline-error" role="alert">{message || initialError}</p>}
          <button className="button primary full-width" type="submit" disabled={submitting}>{submitting ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create owner account'}</button>
        </form>
        <button className="text-button auth-switch" type="button" onClick={() => { setMessage(''); setMode(mode === 'login' ? 'setup' : 'login') }}>
          {mode === 'login' ? 'First time? Set up the owner account' : 'Already set up? Sign in'}
        </button>
        <p className="auth-footnote">All business records are read from and saved to the SMART TAJIR API.</p>
      </section>
    </main>
  )
}

function App() {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [page, setPage] = useState<PageName>('dashboard')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  const reportError = useCallback((reason: unknown) => {
    setNotice('')
    setError(errorMessage(reason))
  }, [])
  const reportNotice = useCallback((message: string) => {
    setError('')
    setNotice(message)
  }, [])

  useEffect(() => {
    let active = true
    apiRequest<AuthUser>('/auth/me')
      .then((authenticatedUser) => {
        if (active) setUser(authenticatedUser)
      })
      .catch((reason: unknown) => {
        if (!active) return
        if (!(reason instanceof ApiError && reason.status === 401)) {
          setError(errorMessage(reason))
        }
      })
      .finally(() => {
        if (active) setAuthReady(true)
      })
    return () => { active = false }
  }, [])

  async function logout() {
    try {
      await apiRequest<{ ok: boolean }>('/auth/logout', { method: 'POST' })
      setUser(null)
      setPage('dashboard')
      setError('')
      setNotice('')
    } catch (reason) { reportError(reason) }
  }

  if (!authReady) {
    return <main className="auth-page"><p role="status" className="muted">Connecting to SMART TAJIR…</p></main>
  }
  if (!user) {
    return <LoginPage onAuthenticated={(authenticatedUser) => { setUser(authenticatedUser); setError('') }} onError={setError} initialError={error} />
  }

  const canSeePage = (name: PageName) => {
    if (name === 'settings' || name === 'backups') return user.roles.includes('Owner')
    if (name === 'employees') return user.roles.some((role) => role === 'Owner' || role === 'Manager')
    if (name === 'expenses') return user.roles.some((role) => ['Owner', 'Manager', 'Accountant'].includes(role))
    if (name === 'reports') return user.roles.some((role) => ['Owner', 'Manager', 'Accountant'].includes(role))
    if (name === 'pos') return user.roles.some((role) => ['Owner', 'Manager', 'Employee'].includes(role))
    return true
  }
  const visibleNavigation = navigation.filter((item) => canSeePage(item.name))
  const groups = [...new Set(visibleNavigation.map((item) => item.group))]
  return (
    <div className={`app-shell${mobileNavOpen ? ' nav-open' : ''}`}>
      <button className="nav-backdrop" type="button" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />
      <aside className="sidebar">
        <div className="brand-lockup"><span className="brand-mark" aria-hidden="true">ST</span><span><b>SMART</b><b>TAJIR</b></span></div>
        <nav aria-label="Main navigation">
          {groups.map((group) => (
            <div className="nav-group" key={group}>
              <p>{group}</p>
              {visibleNavigation.filter((item) => item.group === group).map((item) => (
                <button key={item.name} type="button" className={page === item.name ? 'nav-item active' : 'nav-item'} onClick={() => { setPage(item.name); setError(''); setNotice(''); setMobileNavOpen(false) }}>
                  {item.label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <span className="user-initial">{user.username.slice(0, 1).toUpperCase()}</span>
          <span className="user-info"><b>{user.username}</b><small>{user.roles.join(', ')}</small></span>
          <button className="logout-button" type="button" onClick={() => void logout()}>Sign out</button>
        </div>
      </aside>
      <main className="workspace">
        <header className="topbar">
          <button className="menu-toggle" type="button" aria-label="Open navigation" onClick={() => setMobileNavOpen(true)}>☰</button>
          <div><p className="eyebrow">STORE MANAGEMENT</p><p className="topbar-title">{navigation.find((item) => item.name === page)?.label}</p></div>
          <span className="topbar-user">{user.username}</span>
        </header>
        <div className="page-content">
          {error && <div className="notice error" role="alert"><span>{error}</span><button type="button" aria-label="Dismiss error" onClick={() => setError('')}>×</button></div>}
          {notice && <div className="notice success" role="status"><span>{notice}</span><button type="button" aria-label="Dismiss message" onClick={() => setNotice('')}>×</button></div>}
          <PageContent page={page} user={user} onError={reportError} onNotice={reportNotice} />
        </div>
      </main>
    </div>
  )
}

export default App
