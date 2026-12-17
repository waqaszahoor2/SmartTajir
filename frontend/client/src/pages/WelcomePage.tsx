// WelcomePage — the landing page (route /welcome, NO shell).
// welcomeView() from the HTML, verbatim in structure and copy:
//  header (brand, Features / Live demo / All screens, Sign In + Sign Up),
//  hero (eyebrow, h1, paragraph, Sign Up primary + Sign In, demo link),
//  hero art = halo(), #features strip (4 linked cards).
//
// Auth is the App-level AuthModal (useAuth.openAuthModal). "All screens"
// opens a local copy of the screen-picker modal (the HTML's showScreens()).

import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { Icon } from '../components/Icon';
import { Chip } from '../components/DataTable';
import { Modal } from '../components/Modal';
import { BRAND_MARK, Halo } from './shared';

const FEATURES = [
  { icon: 'ShoppingCart', title: 'Fast checkout', desc: 'Sell by product name.', to: '/pos', color: 'cyan' },
  { icon: 'Package', title: 'Live inventory', desc: 'Get low-stock alerts.', to: '/inventory', color: 'mint' },
  {
    icon: 'ChartNoAxesCombined',
    title: 'Financial reports',
    desc: 'Track costs and profit.',
    to: '/analytics',
    color: 'gold',
  },
  { icon: 'Sparkles', title: 'Voice assistant', desc: 'Ask about your store.', to: '/assistant', color: 'violet' },
] as const;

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

export function WelcomePage() {
  const { openAuthModal, enterDemoPreview, inactivityNotice, clearInactivityNotice } = useAuth();
  const navigate = useNavigate();
  const [screensOpen, setScreensOpen] = useState(false);

  useEffect(() => {
    document.title = 'Retail management · SMART TAJIR';
  }, []);

  // HTML `features` action: smooth-scroll #features into view and focus
  // its first link.
  const scrollToFeatures = () => {
    document.getElementById('features')?.scrollIntoView({ behavior: 'smooth' });
    document.querySelector<HTMLElement>('#features a')?.focus();
  };

  return (
    <div className="landing">
      {inactivityNotice ? (
        <div className="notice-bar" role="alert">
          <Icon name="TriangleAlert" size={17} />
          <span>{inactivityNotice}</span>
          <button type="button" aria-label="Dismiss" onClick={clearInactivityNotice}>
            <Icon name="X" size={16} />
          </button>
        </div>
      ) : null}
      <header>
        <Link className="brand" to="/welcome" title="SMART TAJIR home">
          <img src={BRAND_MARK} width={37} height={37} alt="" />
          <span>
            SMART <b>TAJIR</b>
          </span>
        </Link>
        <nav>
          <button type="button" className="linkbtn" onClick={scrollToFeatures}>
            Features
          </button>
          <Link className="linkbtn" to="/dashboard" onClick={enterDemoPreview}>
            Live demo
          </Link>
          <button type="button" className="linkbtn" onClick={() => setScreensOpen(true)}>
            All screens
          </button>
        </nav>
        <div className="actions">
          <button type="button" className="btn" onClick={() => openAuthModal('in')}>
            Sign In
          </button>
          <button type="button" className="btn primary" onClick={() => openAuthModal('up')}>
            Sign Up
          </button>
        </div>
      </header>

      <div className="hero">
        <div className="hero-copy">
          <span className="eyebrow">
            <Icon name="Sparkles" size={16} />
            Retail management with Tajir AI
          </span>
          <h1>
            Your whole store.
            <br />
            <em>One clear view.</em>
          </h1>
          <p>Manage sales, stock and profit. Ask Tajir AI for instant answers.</p>
          <div className="actions">
            <button type="button" className="btn primary" onClick={() => openAuthModal('up')}>
              Sign Up
            </button>
            <button type="button" className="btn" onClick={() => openAuthModal('in')}>
              Sign In
            </button>
          </div>
          <Link className="demo-link" to="/dashboard" onClick={enterDemoPreview}>
            <Icon name="CirclePlay" size={18} />
            Explore the demo store
          </Link>
        </div>
        <div className="hero-art">
          <Halo />
        </div>
      </div>

      <div id="features">
        {FEATURES.map((f) => (
          <Link key={f.title} to={f.to} onClick={enterDemoPreview}>
            <Chip icon={f.icon} color={f.color} size={22} />
            <h3>{f.title}</h3>
            <p>{f.desc}</p>
          </Link>
        ))}
      </div>

      {/* All screens — the HTML's showScreens() modal (screen-modal). */}
      <Modal
        open={screensOpen}
        title="All screens"
        icon="LayoutGrid"
        className="screen-modal"
        onClose={() => setScreensOpen(false)}
      >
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
              className={`jump-tile${t.id === 'welcome' ? ' here' : ''}`}
              onClick={() => {
                setScreensOpen(false);
                // App screens from the landing page open the demo preview
                // (no session); the landing tile itself needs no preview.
                if (t.id !== 'welcome') enterDemoPreview();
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
    </div>
  );
}

export default WelcomePage;
