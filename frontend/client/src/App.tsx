// App — HashRouter with routes for all 11 pages, matching the HTML's
// `pages` map (route keys: dashboard, pos, sales, inventory, products,
// purchases, analytics, contacts, assistant, settings, welcome).
//
// The HTML used hash routes (#dashboard, #pos, ...). React Router's
// HashRouter produces #/dashboard-style URLs; the route KEYS are preserved.
// /login is NOT a separate route in this HTML — auth is a modal over the
// welcome page (see components/AuthModal.tsx, rendered here at App level so
// it can overlay any page).
//
// Routing rules (v2.1):
//  - "/" redirects to /dashboard when signed in (or in demo preview) and
//    to /welcome when not signed in. New / unauthenticated users land on
//    the Welcome landing page.
//  - Every app route requires a real signed-in session OR the demo preview
//    (entered from the Welcome page only). Unauthenticated visits redirect
//    to /welcome.
//  - The InactivityGuard signs the user out after 2 hours without
//    activity and returns them to /welcome with a notice.
//
// Page components are imported from src/pages/ and are created by the page
// workers. The build/typecheck will fail on the missing page modules until
// they exist — that is expected; see README.md.

import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, InactivityGuard, useAuth } from './hooks/useAuth';
import { ShopProvider } from './hooks/useShop';
import { ToastProvider } from './hooks/useToast';
import { MainLayout } from './layouts/MainLayout';
import { AuthModal } from './components/AuthModal';
import { Toast } from './components/Toast';
import { WelcomePage } from './pages/WelcomePage';
import { DashboardPage } from './pages/DashboardPage';
import { PosPage } from './pages/PosPage';
import { SalesPage } from './pages/SalesPage';
import { InventoryPage } from './pages/InventoryPage';
import { ProductsPage } from './pages/ProductsPage';
import { PurchasesPage } from './pages/PurchasesPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { ContactsPage } from './pages/ContactsPage';
import { AssistantPage } from './pages/AssistantPage';
import { SettingsPage } from './pages/SettingsPage';

function withLayout(element: React.ReactNode) {
  return <MainLayout>{element}</MainLayout>;
}

/** App routes need a real session, or the demo preview from /welcome. */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, demoPreview, loading } = useAuth();
  if (loading) return null; // session restore in flight — don't flash /welcome
  if (user || demoPreview) return <>{children}</>;
  return <Navigate to="/welcome" replace />;
}

/** "/" goes to the dashboard when signed in, otherwise the landing page. */
function RootRedirect() {
  const { user, demoPreview, loading } = useAuth();
  if (loading) return null;
  return <Navigate to={user || demoPreview ? '/dashboard' : '/welcome'} replace />;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <ShopProvider>
          <HashRouter>
            <Routes>
              <Route path="/" element={<RootRedirect />} />
              <Route path="/welcome" element={<WelcomePage />} />
              <Route path="/dashboard" element={<RequireAuth>{withLayout(<DashboardPage />)}</RequireAuth>} />
              <Route path="/pos" element={<RequireAuth>{withLayout(<PosPage />)}</RequireAuth>} />
              <Route path="/sales" element={<RequireAuth>{withLayout(<SalesPage />)}</RequireAuth>} />
              <Route path="/inventory" element={<RequireAuth>{withLayout(<InventoryPage />)}</RequireAuth>} />
              <Route path="/products" element={<RequireAuth>{withLayout(<ProductsPage />)}</RequireAuth>} />
              <Route path="/purchases" element={<RequireAuth>{withLayout(<PurchasesPage />)}</RequireAuth>} />
              <Route path="/analytics" element={<RequireAuth>{withLayout(<AnalyticsPage />)}</RequireAuth>} />
              <Route path="/contacts" element={<RequireAuth>{withLayout(<ContactsPage />)}</RequireAuth>} />
              <Route path="/assistant" element={<RequireAuth>{withLayout(<AssistantPage />)}</RequireAuth>} />
              <Route path="/settings" element={<RequireAuth>{withLayout(<SettingsPage />)}</RequireAuth>} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            <InactivityGuard />
            <AuthModal />
            <Toast />
          </HashRouter>
        </ShopProvider>
      </AuthProvider>
    </ToastProvider>
  );
}
