import type { RouteObject } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { CandidateLayout } from '@/components/layout/CandidateLayout'
import { OverviewPage } from '@/features/dashboard/OverviewPage'
import { InterviewsPage } from '@/features/interviews/InterviewsPage'
import { InterviewDetailPage } from '@/features/interviews/InterviewDetailPage'
import { InterviewRoomPage } from '@/features/interview-room/InterviewRoomPage'
import { JobDescriptionsPage } from '@/features/job-descriptions/JobDescriptionsPage'
import { ResumeScreeningPage } from '@/features/resume-screening/ResumeScreeningPage'
import { PlatformCompanyPage } from '@/features/platform/PlatformCompanyPage'
import { PlatformOverviewPage } from '@/features/platform/PlatformOverviewPage'
import { PlatformPaymentsPage } from '@/features/platform/PlatformPaymentsPage'
import { AIUsagePage } from '@/features/platform/AIUsagePage'
import { SalesRoomPage } from '@/features/sales/SalesRoomPage'
import { CandidateInterviewRoute } from '@/features/candidate-interview/CandidateInterviewRoute'
import { ReportsPage } from '@/features/evaluation/ReportsPage'
import { ReportDetailPage } from '@/features/evaluation/ReportDetailPage'
import { InboxPage } from '@/features/inbox/InboxPage'
import { CostsPage } from '@/features/costs/CostsPage'
import { ProductAdminOnly } from '@/components/layout/ProductAdminOnly'
import { SimulationLabPage } from '@/features/simulation/SimulationLabPage'
import { ReliabilityPage } from '@/features/reliability/ReliabilityPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { TeamPage } from '@/features/team/TeamPage'
import { BillingPage } from '@/features/billing/BillingPage'
import { NotFoundPage } from './NotFoundPage'
import { RouteError } from './RouteError'

export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <OverviewPage /> },
      { path: 'platform', element: <PlatformOverviewPage /> },
      { path: 'platform/payments', element: <PlatformPaymentsPage /> },
      { path: 'platform/ai-usage', element: <AIUsagePage /> },
      { path: 'platform/companies/:tenantId', element: <PlatformCompanyPage /> },
      { path: 'sales', element: <SalesRoomPage /> },
      { path: 'job-descriptions', element: <JobDescriptionsPage /> },
      { path: 'resume-screening', element: <ResumeScreeningPage /> },
      { path: 'interviews', element: <InterviewsPage /> },
      { path: 'interviews/:interviewId', element: <InterviewDetailPage /> },
      { path: 'interview-room', element: <InterviewRoomPage /> },
      { path: 'reports', element: <ReportsPage /> },
      { path: 'reports/:reportId', element: <ReportDetailPage /> },
      { path: 'inbox', element: <InboxPage /> },
      { path: 'costs', element: <ProductAdminOnly><CostsPage /></ProductAdminOnly> },
      { path: 'simulation', element: <ProductAdminOnly><SimulationLabPage /></ProductAdminOnly> },
      { path: 'reliability', element: <ProductAdminOnly><ReliabilityPage /></ProductAdminOnly> },
      { path: 'billing', element: <BillingPage /> },
      { path: 'team', element: <TeamPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
  {
    element: <CandidateLayout />,
    errorElement: <RouteError />,
    children: [{ path: 'interview/:sessionId', element: <CandidateInterviewRoute /> }],
  },
]
