import type { RouteObject } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { CandidateLayout } from '@/components/layout/CandidateLayout'
import { OverviewPage } from '@/features/dashboard/OverviewPage'
import { InterviewsPage } from '@/features/interviews/InterviewsPage'
import { InterviewDetailPage } from '@/features/interviews/InterviewDetailPage'
import { InterviewRoomPage } from '@/features/interview-room/InterviewRoomPage'
import { CandidateInterviewPage } from '@/features/interview-room/CandidateInterviewPage'
import { ReportsPage } from '@/features/evaluation/ReportsPage'
import { ReportDetailPage } from '@/features/evaluation/ReportDetailPage'
import { InboxPage } from '@/features/inbox/InboxPage'
import { SimulationLabPage } from '@/features/simulation/SimulationLabPage'
import { ReliabilityPage } from '@/features/reliability/ReliabilityPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { NotFoundPage } from './NotFoundPage'

export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    children: [
      { index: true, element: <OverviewPage /> },
      { path: 'interviews', element: <InterviewsPage /> },
      { path: 'interviews/:interviewId', element: <InterviewDetailPage /> },
      { path: 'interview-room', element: <InterviewRoomPage /> },
      { path: 'reports', element: <ReportsPage /> },
      { path: 'reports/:reportId', element: <ReportDetailPage /> },
      { path: 'inbox', element: <InboxPage /> },
      { path: 'simulation', element: <SimulationLabPage /> },
      { path: 'reliability', element: <ReliabilityPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
  {
    path: 'candidate',
    element: <CandidateLayout />,
    children: [{ path: 'session/:sessionId', element: <CandidateInterviewPage /> }],
  },
]
