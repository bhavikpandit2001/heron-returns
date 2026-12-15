import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from '../components/AppLayout';
import { RequireAuth, RequirePermission } from '../components/guards';
import { AuditPage } from '../features/admin/AuditPage';
import { ProcessingFailuresPage } from '../features/admin/ProcessingFailuresPage';
import { ReportsPage } from '../features/admin/ReportsPage';
import { SettingsPage } from '../features/admin/SettingsPage';
import { ApiKeysPage } from '../features/integrations/ApiKeysPage';
import { WebhooksPage } from '../features/integrations/WebhooksPage';
import { NotFound } from '../components/NoAccess';
import { LoginPage } from '../features/auth/LoginPage';
import { CustomersPage } from '../features/customers/CustomersPage';
import { ProductDetailPage } from '../features/products/ProductDetailPage';
import { ProductsPage } from '../features/products/ProductsPage';
import { ReturnDetailPage } from '../features/returns/ReturnDetailPage';
import { ReturnsPage } from '../features/returns/ReturnsPage';
import { RulesPage } from '../features/rules/RulesPage';
import { StatusPage } from '../features/status/StatusPage';
import { UsersPage } from '../features/users/UsersPage';
import { theme } from './theme';

export function App() {
  return (
    <MantineProvider theme={theme}>
      <Notifications position="top-right" />
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/status" element={<StatusPage />} />
          <Route element={<RequireAuth />}>
            <Route element={<AppLayout />}>
              <Route index element={<Navigate to="/returns" replace />} />
              <Route path="/returns" element={<ReturnsPage />} />
              <Route path="/returns/:id" element={<ReturnDetailPage />} />
              <Route
                path="/customers"
                element={
                  <RequirePermission permission="customers:manage">
                    <CustomersPage />
                  </RequirePermission>
                }
              />
              <Route path="/products" element={<ProductsPage />} />
              <Route path="/products/:id" element={<ProductDetailPage />} />
              <Route
                path="/users"
                element={
                  <RequirePermission permission="users:manage">
                    <UsersPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/rules"
                element={
                  <RequirePermission permission="rules:manage">
                    <RulesPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/api-keys"
                element={
                  <RequirePermission permission="apiKeys:manage">
                    <ApiKeysPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/webhooks"
                element={
                  <RequirePermission permission="webhooks:manage">
                    <WebhooksPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/reports"
                element={
                  <RequirePermission permission="reports:view">
                    <ReportsPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/reading-failures"
                element={
                  <RequirePermission permission="processing:view">
                    <ProcessingFailuresPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/audit"
                element={
                  <RequirePermission permission="audit:view">
                    <AuditPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/settings"
                element={
                  <RequirePermission permission="settings:manage">
                    <SettingsPage />
                  </RequirePermission>
                }
              />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Route>
        </Routes>
      </BrowserRouter>
    </MantineProvider>
  );
}
