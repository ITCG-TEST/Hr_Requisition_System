/**
 * The app's pages (routes) and the providers every page needs.
 *
 *   /sign-in               sign in (public)
 *   /                      my dashboard
 *   /requisitions/new      raise a requisition
 *   /requisitions/:id      one requisition (manager decides here)
 *   /requisitions/:id/edit edit and resubmit after "changes requested"
 *   /opportunities         open vacancies to recommend someone for
 *   /referrals             my referrals; /referrals/new, /referrals/:id
 *   /referrals/manage      HR: all referrals; /referrals/manage/:id
 *   /referrals/timeline    HR and Admin: dates of each referral (R7)
 *   /reports               HR: totals for a period (R1)
 *   /admin/users           Admin: users, roles, managers (A1)
 *   /admin/settings        Admin: company settings; /admin/templates email templates (A3)
 *   /admin/audit           Admin: audit log (A4)
 *   /candidates            HR: recruitment data; /candidates/:id one candidate (D8)
 *   /imports               HR: old Excel/CSV files; /imports/:id one import
 *   /verification          HR: imported rows become candidates (or are linked or rejected)
 *   /lists                 HR and Admin: dropdown lists
 *   /approvals             manager: requisitions waiting for me
 *   /hr-approvals          HR: requisitions approved by managers
 *   /recruitment           HR: recruitment of fully approved requisitions
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { createBrowserRouter, RouterProvider, type RouteObject } from 'react-router';
import { AuthProvider } from './auth/AuthProvider';
import { RequireAuth, RequirePermission } from './auth/guards';
import { AppLayout } from './components/AppLayout';
import { ApiError } from './lib/api';
import { DashboardPage } from './pages/DashboardPage';
import { EditRequisitionPage } from './pages/EditRequisitionPage';
import { HrQueuePage } from './pages/HrQueuePage';
import { HrReferralDetailPage } from './pages/HrReferralDetailPage';
import { HrReferralsPage } from './pages/HrReferralsPage';
import { AdminAuditPage } from './pages/AdminAuditPage';
import { AdminSettingsPage } from './pages/AdminSettingsPage';
import { AdminTemplatePage, AdminTemplatesPage } from './pages/AdminTemplatesPage';
import { AdminUserPage } from './pages/AdminUserPage';
import { AdminUsersPage } from './pages/AdminUsersPage';
import { CandidatePage } from './pages/CandidatePage';
import { CandidatesPage } from './pages/CandidatesPage';
import { NewCandidatePage } from './pages/NewCandidatePage';
import { ReferralTimelinePage } from './pages/ReferralTimelinePage';
import { ReportsPage } from './pages/ReportsPage';
import { ImportPage } from './pages/ImportPage';
import { ImportsPage } from './pages/ImportsPage';
import { VerificationPage } from './pages/VerificationPage';
import { ListsPage } from './pages/ListsPage';
import { ManagerQueuePage } from './pages/ManagerQueuePage';
import { MyReferralDetailPage } from './pages/MyReferralDetailPage';
import { MyReferralsPage } from './pages/MyReferralsPage';
import { NewReferralPage } from './pages/NewReferralPage';
import { NewRequisitionPage } from './pages/NewRequisitionPage';
import { OpportunitiesPage } from './pages/OpportunitiesPage';
import { RecruitmentPage } from './pages/RecruitmentPage';
import { RequisitionDetailPage } from './pages/RequisitionDetailPage';
import { SignInPage } from './pages/SignInPage';
import { ErrorPage, NotFoundPage } from './pages/StatusPages';

export const routes: RouteObject[] = [
  { path: '/sign-in', element: <SignInPage />, errorElement: <ErrorPage /> },
  {
    element: <RequireAuth />,
    errorElement: <ErrorPage />,
    children: [
      {
        element: <AppLayout />,
        children: [
          {
            index: true,
            element: (
              <RequirePermission permission="requisition.view_own">
                <DashboardPage />
              </RequirePermission>
            ),
          },
          {
            path: 'requisitions/new',
            element: (
              <RequirePermission permission="requisition.create">
                <NewRequisitionPage />
              </RequirePermission>
            ),
          },
          { path: 'requisitions/:id', element: <RequisitionDetailPage /> },
          {
            path: 'requisitions/:id/edit',
            element: (
              <RequirePermission permission="requisition.create">
                <EditRequisitionPage />
              </RequirePermission>
            ),
          },
          {
            path: 'opportunities',
            element: (
              <RequirePermission permission="vacancy.view_published">
                <OpportunitiesPage />
              </RequirePermission>
            ),
          },
          {
            path: 'referrals',
            element: (
              <RequirePermission permission="referral.view_own">
                <MyReferralsPage />
              </RequirePermission>
            ),
          },
          {
            path: 'referrals/new',
            element: (
              <RequirePermission permission="referral.create">
                <NewReferralPage />
              </RequirePermission>
            ),
          },
          {
            path: 'referrals/:id',
            element: (
              <RequirePermission permission="referral.view_own">
                <MyReferralDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: 'referrals/manage',
            element: (
              <RequirePermission permission="referral.manage">
                <HrReferralsPage />
              </RequirePermission>
            ),
          },
          {
            path: 'admin/audit',
            element: (
              <RequirePermission permission="audit.view">
                <AdminAuditPage />
              </RequirePermission>
            ),
          },
          {
            path: 'admin/settings',
            element: (
              <RequirePermission permission="admin.settings">
                <AdminSettingsPage />
              </RequirePermission>
            ),
          },
          {
            path: 'admin/templates',
            element: (
              <RequirePermission permission="admin.templates">
                <AdminTemplatesPage />
              </RequirePermission>
            ),
          },
          {
            path: 'admin/templates/:code',
            element: (
              <RequirePermission permission="admin.templates">
                <AdminTemplatePage />
              </RequirePermission>
            ),
          },
          {
            path: 'admin/users',
            element: (
              <RequirePermission permission="admin.users">
                <AdminUsersPage />
              </RequirePermission>
            ),
          },
          {
            path: 'admin/users/new',
            element: (
              <RequirePermission permission="admin.users">
                <AdminUserPage />
              </RequirePermission>
            ),
          },
          {
            path: 'admin/users/:id',
            element: (
              <RequirePermission permission="admin.users">
                <AdminUserPage />
              </RequirePermission>
            ),
          },
          {
            path: 'candidates',
            element: (
              <RequirePermission permission="candidate.manage">
                <CandidatesPage />
              </RequirePermission>
            ),
          },
          {
            path: 'candidates/new',
            element: (
              <RequirePermission permission="candidate.manage">
                <NewCandidatePage />
              </RequirePermission>
            ),
          },
          {
            path: 'candidates/:id',
            element: (
              <RequirePermission permission="candidate.manage">
                <CandidatePage />
              </RequirePermission>
            ),
          },
          {
            path: 'reports',
            element: (
              <RequirePermission permission="report.view">
                <ReportsPage />
              </RequirePermission>
            ),
          },
          {
            path: 'referrals/timeline',
            element: (
              <RequirePermission permission="referral.view_timeline">
                <ReferralTimelinePage />
              </RequirePermission>
            ),
          },
          {
            path: 'referrals/manage/:id',
            element: (
              <RequirePermission permission="referral.manage">
                <HrReferralDetailPage />
              </RequirePermission>
            ),
          },
          {
            path: 'hr-approvals',
            element: (
              <RequirePermission permission="requisition.hr_queue">
                <HrQueuePage />
              </RequirePermission>
            ),
          },
          {
            path: 'imports',
            element: (
              <RequirePermission permission="import.manage">
                <ImportsPage />
              </RequirePermission>
            ),
          },
          {
            path: 'verification',
            element: (
              // The server asks for all three; HR has them, Admin has no candidate access.
              <RequirePermission permission="import.manage">
                <RequirePermission permission="candidate.manage">
                  <RequirePermission permission="candidate.view_confidential">
                    <VerificationPage />
                  </RequirePermission>
                </RequirePermission>
              </RequirePermission>
            ),
          },
          {
            path: 'imports/:id',
            element: (
              <RequirePermission permission="import.manage">
                <ImportPage />
              </RequirePermission>
            ),
          },
          {
            path: 'lists',
            element: (
              <RequirePermission permission="admin.recruitment_lists">
                <ListsPage />
              </RequirePermission>
            ),
          },
          {
            path: 'recruitment',
            element: (
              <RequirePermission permission="recruitment.manage">
                <RecruitmentPage />
              </RequirePermission>
            ),
          },
          {
            path: 'approvals',
            element: (
              <RequirePermission permission="requisition.manager_queue">
                <ManagerQueuePage />
              </RequirePermission>
            ),
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Don't retry "you can't" answers (4xx); retry network/server hiccups once.
        retry: (count, err) =>
          !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 1,
        refetchOnWindowFocus: true,
      },
    },
  });
}

export function App() {
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(() => createBrowserRouter(routes));
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>
  );
}
