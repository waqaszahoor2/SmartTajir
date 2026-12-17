// MainLayout — the app shell ported from the HTML's sidebar(), topbar(),
// voiceOrb() and popover() (tajir-app).
//
//  - Sidebar: brand (base64 brandMark), store picker, Workspace nav
//    (dashboard/pos/sales/inventory/products/purchases), Management nav
//    (analytics/contacts/assistant + AI tag), nav-bottom (settings + help),
//    inventory low-stock badge. Collapse toggles .compact on desktop and
//    the off-canvas nav on mobile (<=900px).
//  - Topbar: collapse, Find (Ctrl K), bell with unread dot, profile.
//    Popovers: profile / store / notifications.
//  - Floating voice orb (#voice): fixed bottom-centre, 61px conic gradient,
//    lit only on the dashboard. Click: on assistant it fires a 'tajir:listen'
//    window event (AssistantPage starts listening); elsewhere it navigates
//    to the assistant.
//  - Search modal (Ctrl K / Find): pages + <=5 products + <=5 sales +
//    <=5 contacts, Enter activates the first result.
//  - The welcome/landing page does NOT use this layout (no sidebar/topbar).

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useShop } from '../hooks/useShop';
import { useToast } from '../hooks/useToast';
import { DEMO_DEFAULT_ACTIVITIES } from '../data/demo';
import { Icon } from '../components/Icon';
import { Avatar } from '../components/DataTable';
import { Modal } from '../components/Modal';
import type { ReactNode } from 'react';

// Brand mark: inline base64 SVG logo from the HTML's `brandMark`
// (tajir-assets). Two interlocking shapes, gradients #1184ff->#14e0fa->#6affed
// and #13b6ff->#5275ff->#a377ff.
const BRAND_MARK = 'data:image/svg+xml;base64,PHN2ZyB2aWV3Qm94PSIwIDAgNDIgNDIiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxkZWZzPgo8bGluZWFyR3JhZGllbnQgaWQ9ImEiIHgxPSI1IiB5MT0iMjkiIHgyPSIzMSIgeTI9IjMiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIj48c3RvcCBzdG9wLWNvbG9yPSIjMTE4NGZmIi8+PHN0b3Agb2Zmc2V0PSIuNTYiIHN0b3AtY29sb3I9IiMxNGUwZmEiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiM2YWZmZWQiLz48L2xpbmVhckdyYWRpZW50Pgo8bGluZWFyR3JhZGllbnQgaWQ9ImIiIHgxPSIzNSIgeTE9IjE0IiB4Mj0iMTEiIHkyPSI0MCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPjxzdG9wIHN0b3AtY29sb3I9IiMxM2I2ZmYiLz48c3RvcCBvZmZzZXQ9Ii41NSIgc3RvcC1jb2xvcj0iIzUyNzVmZiIvPjxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iI2EzNzdmZiIvPjwvbGluZWFyR3JhZGllbnQ+CjwvZGVmcz4KPHBhdGggZD0iTTM2LjggMi40SDE3LjNhNyA3IDAgMCAwLTUuNiAyLjhMMi44IDE3LjRjLTIuNiAzLjUtLjIgOC41IDQuMyA4LjVoOS42bDYuMy04LjVIMTIuOWw0LjgtNi41aDEyLjh6IiBmaWxsPSJ1cmwoI2EpIi8+CjxwYXRoIGQ9Ik01LjIgMzkuNmgxOS41YTcgNyAwIDAgMCA1LjYtMi44bDguOS0xMi4yYzIuNi0zLjUuMi04LjUtNC4zLTguNWgtOS42TDE5IDI0LjZoMTAuMWwtNC44IDYuNUgxMS41eiIgZmlsbD0idXJsKCNiKSIvPgo8L3N2Zz4K';

interface NavItem {
  id: string;
  label: string;
  icon: string;
  to: string;
}

const WORKSPACE_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: 'LayoutDashboard', to: '/dashboard' },
  { id: 'pos', label: 'Point of Sale', icon: 'ShoppingCart', to: '/pos' },
  { id: 'sales', label: 'Sales', icon: 'ReceiptText', to: '/sales' },
  { id: 'inventory', label: 'Inventory', icon: 'Package', to: '/inventory' },
  { id: 'products', label: 'Products', icon: 'Tags', to: '/products' },
  { id: 'purchases', label: 'Purchases', icon: 'ShoppingBag', to: '/purchases' },
];

const MANAGEMENT_NAV: NavItem[] = [
  { id: 'analytics', label: 'Analytics', icon: 'ChartNoAxesCombined', to: '/analytics' },
  { id: 'contacts', label: 'Contacts', icon: 'UsersRound', to: '/contacts' },
  { id: 'assistant', label: 'AI Assistant', icon: 'Sparkles', to: '/assistant' },
];

const SCREEN_TILES: { id: string; label: string; icon: string; to: string }[] = [
  { id: 'welcome', label: 'Landing page', icon: 'House', to: '/welcome' },
  { id: 'dashboard', label: 'Dashboard', icon: 'LayoutDashboard', to: '/dashboard' },
  { id: 'pos', label: 'Point of Sale', icon: 'ShoppingCart', to: '/pos' },
  { id: 'sales', label: 'Sales history', icon: 'ReceiptText', to: '/sales' },
  { id: 'inventory', label: 'Inventory', icon: 'Package', to: '/inventory' },
  { id: 'products', label: 'Products', icon: 'Tags', to: '/products' },
  { id: 'purchases', label: 'Purchases', icon: 'ShoppingBag', to: '/purchases' },
  { id: 'analytics', label: 'Analytics', icon: 'ChartNoAxesCombined', to: '/analytics' },
  { id: 'contacts', label: 'Contacts', icon: 'UsersRound', to: '/contacts' },
  { id: 'assistant', label: 'AI Assistant', icon: 'Sparkles', to: '/assistant' },
  { id: 'settings', label: 'Settings', icon: 'Settings2', to: '/settings' },
];

type PopoverKind = 'profile' | 'store' | 'notifications' | null;

export function MainLayout({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, demoPreview, logout, openAuthModal } = useAuth();
  const shop = useShop();
  const { notify } = useToast();
  const [compact, setCompact] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [popover, setPopover] = useState<PopoverKind>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [screensOpen, setScreensOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const isDashboard = location.pathname === '/dashboard';
  const lowCount = shop.lowStock().length;
  const currentPage = location.pathname.replace('/', '') || 'dashboard';

  const toggleCollapse = useCallback(() => {
    if (window.innerWidth <= 900) setNavOpen((v) => !v);
    else setCompact((v) => !v);
  }, []);

  // Ctrl/Cmd+K opens search; Escape closes popovers/nav.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === 'Escape') {
        setPopover(null);
        setNavOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  // Close popovers on route change (HTML route() does the same).
  useEffect(() => {
    setPopover(null);
    setNavOpen(false);
  }, [location.pathname]);

  const handleLogout = useCallback(async () => {
    await logout();
    navigate('/welcome');
    notify('Signed out');
  }, [logout, navigate, notify]);

  const markAllRead = useCallback(() => {
    shop.setShop({ read: true });
    notify('Notifications marked as read');
  }, [shop, notify]);

  const handleOrb = useCallback(() => {
    if (location.pathname === '/assistant') {
      window.dispatchEvent(new CustomEvent('tajir:listen'));
    } else {
      navigate('/assistant');
    }
  }, [location.pathname, navigate]);

  const q = searchQuery.trim().toLowerCase();
  const pageResults = SCREEN_TILES.filter((t) => t.label.toLowerCase().includes(q));
  const productResults = q
    ? shop.products.filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)).slice(0, 5)
    : [];
  const saleResults = q
    ? shop.sales
        .filter((s) => `#inv-${s.id}`.includes(q) || (shop.contactById(s.customer)?.name ?? 'walk-in customer').toLowerCase().includes(q))
        .slice(0, 5)
    : [];
  const contactResults = q
    ? shop.contacts
        .filter((c) => `${c.name} ${c.phone} ${c.email}`.toLowerCase().includes(q))
        .slice(0, 5)
    : [];

  const navItem = (item: NavItem) => (
    <NavLink
      key={item.id}
      to={item.to}
      className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
      aria-current={location.pathname === item.to ? 'page' : undefined}
      title={item.label}
    >
      <Icon name={item.icon} size={20} />
      <span>{item.label}</span>
      {item.id === 'inventory' && lowCount > 0 ? <small>{lowCount}</small> : null}
      {item.id === 'assistant' ? <i className="ai-tag">AI</i> : null}
    </NavLink>
  );

  const activities = [...shop.events, ...DEMO_DEFAULT_ACTIVITIES];

  return (
    <div className={`layout${compact ? ' compact' : ''}${navOpen ? ' nav-open' : ''}`}>
      {navOpen ? <div className="shade" onClick={() => setNavOpen(false)} aria-hidden="true" /> : null}
      <aside className="sidebar">
        <Link className="brand" to="/welcome" title="SMART TAJIR home">
          <img src={BRAND_MARK} width={37} height={37} alt="" />
          <span>
            SMART <b>TAJIR</b>
          </span>
        </Link>
        <button type="button" className="storepick" onClick={() => setPopover(popover === 'store' ? null : 'store')}>
          <span className="chip cyan">
            <Icon name="Store" size={19} />
          </span>
          <b>{shop.store.name}</b>
          <small>{shop.store.branch}</small>
          <Icon name="ChevronsUpDown" size={16} />
        </button>
        <nav>
          <div className="nav-title">Workspace</div>
          {WORKSPACE_NAV.map(navItem)}
          <div className="nav-title">Management</div>
          {MANAGEMENT_NAV.map(navItem)}
        </nav>
        <div className="nav-bottom">
          <NavLink
            to="/settings"
            className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
            title="Settings"
          >
            <Icon name="Settings2" size={20} />
            <span>Settings</span>
          </NavLink>
          <button type="button" className="nav-item" title="Help center" onClick={() => setHelpOpen(true)}>
            <Icon name="CircleHelp" size={20} />
            <span>Help center</span>
          </button>
        </div>
      </aside>

      <div className="work">
        <header className="topbar">
          <button type="button" className="icon-btn" title="Toggle sidebar" aria-label="Toggle sidebar" onClick={toggleCollapse}>
            <Icon name="PanelLeft" size={21} />
          </button>
          <span className="rule" />
          <button type="button" className="find" onClick={() => setSearchOpen(true)}>
            <Icon name="Search" size={18} />
            <span>Search store...</span>
            <kbd>Ctrl K</kbd>
          </button>
          <div className="grow" />
          <button
            type="button"
            className="bell icon-btn"
            aria-label="Notifications"
            onClick={() => setPopover(popover === 'notifications' ? null : 'notifications')}
          >
            <Icon name="Bell" size={21} />
            {!shop.read ? <i /> : null}
          </button>
          <span className="rule" />
          <button
            type="button"
            className="profile"
            onClick={() => setPopover(popover === 'profile' ? null : 'profile')}
          >
            <Avatar name={shop.store.owner} color="violet" />
            <b>{shop.store.owner}</b>
            <small>{user?.roles[0] ?? 'Owner'}</small>
            <Icon name="ChevronDown" size={16} />
          </button>
          {demoPreview ? <span className="pill gold">DEMO</span> : null}
        </header>

        <main className={`main ${currentPage}`}>{children}</main>
      </div>

      {/* Popovers */}
      {popover ? (
        <div className="popover" style={{ top: 64, right: 20, position: 'fixed', zIndex: 70 }}>
          {popover === 'profile' ? (
            <>
              <div className="pop-title">{shop.store.email}</div>
              {shop.profileError ? (
                <p className="note" style={{ margin: '0 16px 8px' }}>
                  Could not load your store details — showing your sign-in name.
                </p>
              ) : null}
              <button type="button" className="menu-item" onClick={() => navigate('/settings')}>
                <Icon name="UserRound" size={17} /> My profile
              </button>
              <button type="button" className="menu-item" onClick={() => navigate('/welcome')}>
                <Icon name="House" size={17} /> Landing page
              </button>
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  setScreensOpen(true);
                }}
              >
                <Icon name="LayoutGrid" size={17} /> All screens
              </button>
              <button type="button" className="menu-item" onClick={handleLogout}>
                <Icon name="LogOut" size={17} /> Sign out
              </button>
            </>
          ) : popover === 'store' ? (
            <>
              <div className="pop-title">Current store</div>
              <div className="menu-item">
                <span className="chip cyan">
                  <Icon name="Store" size={17} />
                </span>
                <span>
                  <b>{shop.store.name}</b>
                  <small>{shop.store.address}</small>
                </span>
              </div>
              <button type="button" className="menu-item" onClick={() => navigate('/settings')}>
                <Icon name="Settings2" size={17} /> Store settings
              </button>
              <button type="button" className="menu-item" onClick={() => navigate('/inventory')}>
                <Icon name="Warehouse" size={17} /> View warehouses
              </button>
            </>
          ) : (
            <div className="notification-pop">
              <div className="pop-head">
                <b>Notifications</b>
                <button type="button" className="textlink" onClick={markAllRead}>
                  Mark all read
                </button>
              </div>
              {activities.slice(0, 4).map((a, i) => (
                <button
                  key={i}
                  type="button"
                  className="activity"
                  onClick={() => a.go && navigate(`/${a.go}`)}
                >
                  <span className={`chip ${a.color}`}>
                    <Icon name={a.icon} size={17} />
                  </span>
                  <span>
                    <b>{a.title}</b>
                    <small>{a.info}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}
      {popover ? <div className="pop-shade" onClick={() => setPopover(null)} aria-hidden="true" /> : null}

      {/* Floating voice orb */}
      <div id="voice">
        <button
          type="button"
          className={`orb${isDashboard ? ' lit' : ''}`}
          data-do="orb"
          aria-label="Open AI Assistant"
          onClick={handleOrb}
        >
          <span className="orb-core">
            {[9, 19, 29, 15, 24, 13, 7].map((h, i) => (
              <i key={i} style={{ height: h }} />
            ))}
          </span>
        </button>
      </div>

      {/* Global search modal */}
      <Modal open={searchOpen} title="Search" icon="Search" className="search-modal" onClose={() => setSearchOpen(false)}>
        <label className="searchbox large">
          <Icon name="Search" size={17} />
          <input
            id="globalSearch"
            ref={searchInputRef}
            placeholder="Search products, invoices, contacts or pages"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const first = pageResults[0] ?? productResults[0] ?? saleResults[0] ?? contactResults[0];
                if (first) {
                  setSearchOpen(false);
                  if ('to' in first) navigate(first.to);
                }
              }
            }}
          />
        </label>
        <div className="search-results">
          {pageResults.map((t) => (
            <button
              key={t.id}
              type="button"
              className="menu-item"
              onClick={() => {
                setSearchOpen(false);
                navigate(t.to);
              }}
            >
              <Icon name={t.icon} size={17} /> {t.label}
              <small>Page</small>
            </button>
          ))}
          {productResults.map((p) => (
            <button
              key={p.id}
              type="button"
              className="menu-item"
              onClick={() => {
                setSearchOpen(false);
                navigate('/products');
              }}
            >
              <Icon name="Package" size={17} /> {p.name}
              <small>{p.sku}</small>
            </button>
          ))}
          {saleResults.map((s) => (
            <button
              key={s.id}
              type="button"
              className="menu-item"
              onClick={() => {
                setSearchOpen(false);
                navigate('/sales');
              }}
            >
              <Icon name="ReceiptText" size={17} /> #INV-{s.id}
              <small>{shop.contactById(s.customer)?.name ?? 'Walk-in customer'}</small>
            </button>
          ))}
          {contactResults.map((c) => (
            <button
              key={c.id}
              type="button"
              className="menu-item"
              onClick={() => {
                setSearchOpen(false);
                navigate('/contacts');
              }}
            >
              <Icon name="UserRound" size={17} /> {c.name}
              <small>{c.kind}</small>
            </button>
          ))}
          {q && pageResults.length === 0 && productResults.length === 0 && saleResults.length === 0 && contactResults.length === 0 ? (
            <div className="empty">
              <Icon name="SearchX" size={30} />
              <b>No matches</b>
              <span>Try a different search.</span>
            </div>
          ) : null}
        </div>
      </Modal>

      {/* All screens modal */}
      <Modal open={screensOpen} title="All screens" icon="LayoutGrid" className="screen-modal" onClose={() => setScreensOpen(false)}>
        <div className="screen-grid">
          <button
            type="button"
            className="jump-tile"
            onClick={() => {
              setScreensOpen(false);
              openAuthModal('in');
            }}
          >
            <span className="chip violet">
              <Icon name="LogIn" size={18} />
            </span>
            <b>Sign In / Sign Up</b>
          </button>
          {SCREEN_TILES.map((t, i) => (
            <button
              key={t.id}
              type="button"
              className={`jump-tile${currentPage === t.id ? ' here' : ''}`}
              onClick={() => {
                setScreensOpen(false);
                navigate(t.to);
              }}
            >
              <span className={`chip ${['cyan', 'violet', 'mint', 'gold'][i % 4]}`}>
                <Icon name={t.icon} size={18} />
              </span>
              <b>{t.label}</b>
            </button>
          ))}
        </div>
      </Modal>

      {/* Help center modal */}
      <Modal open={helpOpen} title="Help center" sub="Quick answers for your store" icon="CircleHelp" onClose={() => setHelpOpen(false)}>
        <details>
          <summary>How do I make a sale?</summary>
          <p>Open Point of Sale, tap products to add them to the cart, then choose Cash, Card, Wallet or Credit to pay.</p>
        </details>
        <details>
          <summary>How do I change inventory?</summary>
          <p>Open Inventory and use Adjust on a product row, or edit the product in Products.</p>
        </details>
        <details>
          <summary>What are customer balances?</summary>
          <p>Credit sales leave a balance on the customer. Open the invoice in Sales history and mark it as paid when they settle.</p>
        </details>
        <details>
          <summary>What can I ask Tajir AI?</summary>
          <p>Ask about products, low stock, sales and profit, deliveries and unpaid invoices — by typing or with the microphone.</p>
        </details>
        <details>
          <summary>How does the demo work?</summary>
          <p>
            The workspace uses illustrative retail figures from 9 December 2026. Reports include sample historical totals. Your edits
            are saved in this browser. Sign-in, payment and assistant actions are simulations. No real account or charge is created.
          </p>
        </details>
        <div className="form-actions">
          <button type="button" className="btn" onClick={() => { setHelpOpen(false); setScreensOpen(true); }}>
            All screens
          </button>
          <button type="button" className="btn" onClick={() => { setHelpOpen(false); navigate('/welcome'); }}>
            Landing page
          </button>
          <button type="button" className="btn primary" onClick={() => { setHelpOpen(false); navigate('/assistant'); }}>
            Open assistant
          </button>
        </div>
      </Modal>
    </div>
  );
}

export default MainLayout;
