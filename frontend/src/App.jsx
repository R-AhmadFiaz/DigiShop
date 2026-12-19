import ExistingSetup from './pages/owner/ExistingSetup';
import FinancialReports from './pages/owner/FinancialReports';
import Partners from './pages/owner/Partners';
import Expenses from './pages/owner/Expenses';
import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { homeFor, useAuth } from "./auth/AuthContext";
import ShopLayout from "./layouts/ShopLayout";
import Login from "./pages/auth/Login";
import Register from "./pages/auth/Register";
import Dashboard from "./pages/owner/Dashboard";
import Products from "./pages/owner/Products";
import Stock from "./pages/owner/Stock";
import Sales from "./pages/owner/Sales";
import Invoice from "./pages/owner/Invoice";
import Staff from "./pages/owner/Staff";
import Customers from "./pages/Customers";
import Quotations from "./pages/Quotations";
import VoiceStock from "./pages/VoiceStock";
import Account from "./pages/Account";
import Shops from "./pages/admin/Shops";
import POS from "./components/POS";
import ShopBlocked from "./pages/ShopBlocked";
import { useEffect, useState } from "react";
import SubscriptionBlocked from "./pages/SubscriptionBlocked";
import RenewalInformation from "./components/RenewalInformation";
import Companies from './pages/owner/Companies';
import CashBank from './pages/owner/CashBank';
import Transactions from './pages/owner/Transactions';
import Purchases from './pages/owner/Purchases';
import PurchaseDetails from './pages/owner/PurchaseDetails';
import SupplierDetails from './pages/owner/SupplierDetails';
import SupplierPaymentPage from './pages/owner/SupplierPaymentPage';
import SupplierTransactionsPage from './pages/owner/SupplierTransactionsPage';
import CustomerServices from './pages/owner/CustomerServices';
import Backups from './pages/owner/Backups';
import { isStandaloneMode } from './standaloneMode';
function Guard({ role }) {
  const { user } = useAuth();
  return !user ? (
    <Navigate to="/login" replace />
  ) : user.role !== role ? (
    <Navigate to={homeFor(user.role)} replace />
  ) : (
    <Outlet />
  );
}
function Home() {
  const { user } = useAuth();
  return <Navigate to={user ? homeFor(user.role) : "/login"} replace />;
}
export default function App() {
  const { loading, user, shopActive, subscriptionExpiry, subscriptionBlocked } =
    useAuth();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 1000);
    window.addEventListener("focus", update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, []);
  if (loading)
    return (
      <main className="auth-shell">
        <p role="status">Opening your counter...</p>
      </main>
    );
  if (user && user.role !== "ADMIN" && !shopActive) return <ShopBlocked />;
  if (
    user &&
    user.role !== "ADMIN" &&
    (!isStandaloneMode && (subscriptionBlocked ||
      (user.role === "OWNER" &&
        subscriptionExpiry &&
        new Date(subscriptionExpiry).getTime() <= now)))
  )
    return <SubscriptionBlocked />;
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route element={<Guard role="OWNER" />}>
        <Route path="/owner" element={<ShopLayout />}>
          <Route index element={<Dashboard />} />
          <Route path="products" element={<Products />} />
          <Route path="stock" element={<Stock />} />
          <Route path="purchases" element={<Purchases />} />
          <Route path="expenses" element={<Expenses />} />
          <Route path="partners" element={<Partners />} />
          <Route path="existing-setup" element={<ExistingSetup />} />
          <Route path="reports" element={<FinancialReports />} />
          {isStandaloneMode && <Route path="backups" element={<Backups />} />}
          <Route path="purchases/:purchaseId" element={<PurchaseDetails />} />
          <Route path="accounts/suppliers/pay" element={<SupplierPaymentPage />} />
          <Route path="accounts/suppliers/transactions" element={<SupplierTransactionsPage />} />
          <Route path="accounts/suppliers/:supplierId" element={<SupplierDetails />} />
          <Route path="sales" element={<Sales />} />
          <Route path="sales/:orderId" element={<Invoice />} />
          <Route path="customers" element={<Customers />} />
          <Route path="customers/invoices" element={<Sales customerModule />} />
          <Route path="customers/:service" element={<CustomerServices />} />
          <Route path="accounts/companies" element={<Companies />} />
          <Route path="accounts/cash-bank" element={<CashBank />} />
          <Route path="accounts/transactions" element={<Transactions />} />
          <Route path="quotations" element={<Quotations />} />
          <Route path="staff" element={<Staff />} />
          <Route path="ai" element={<VoiceStock />} />
          <Route path="account" element={<Account />} />
      {!isStandaloneMode && <Route path="renew" element={<RenewalInformation />} />}
        </Route>
      </Route>
      <Route element={<Guard role="CASHIER" />}>
        <Route path="/cashier" element={<ShopLayout />}>
          <Route index element={<Navigate to="pos" replace />} />
          <Route
            path="pos"
            element={
              <>
                <h1 className="h4 mb-3 no-print">Point of sale</h1>
                <POS />
              </>
            }
          />
          <Route path="customers" element={<Customers />} />
          <Route path="quotations" element={<Quotations />} />
          <Route path="ai" element={<VoiceStock />} />
          <Route path="account" element={<Account />} />
        </Route>
      </Route>
      {!isStandaloneMode && <Route element={<Guard role="ADMIN" />}>
        <Route path="/admin" element={<ShopLayout />}>
          <Route index element={<Navigate to="shops" replace />} />
          <Route path="shops" element={<Shops />} />
          <Route path="account" element={<Account />} />
        </Route>
      </Route>}
      <Route path="*" element={<Home />} />
    </Routes>
  );
}
