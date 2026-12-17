import { env } from '@/config/env'
import type {
  CodeLanguage,
  CodingAvailability,
  CodingResult,
  CodingRound,
  CodingRunResult,
  EditableQuestion,
  FollowUpDecision,
  IntegrityInput,
  PersonalityReport,
  Billing,
  CreditGrant,
  PitchSession,
  ProspectInput,
  SalesCall,
  SalesProspect,
  SalesStage,
  SalesStatus,
  PlanId,
  CustomPlan,
  Purchase,
  PurchaseForReview,
  StartedPurchase,
  CandidateSession,
  AuthSession,
  CodeSent,
  Costs,
  Dashboard,
  EmailProvider,
  HealthDb,
  HealthLlm,
  HumanDecision,
  InboxItem,
  IngestResult,
  Interview,
  InterviewDetail,
  InterviewerTurn,
  InterviewListItem,
  InterviewStatus,
  Invariants,
  InviteEmail,
  JobDescription,
  ResumeList,
  ResumeMatch,
  UploadedResume,
  JobRecord,
  EventRecord,
  Me,
  Paged,
  Payment,
  PlatformCompanyInterviews,
  PlatformOverview,
  Report,
  ReportView,
  RescoreResult,
  ScenarioRun,
  ScenarioSummary,
  TeamMember,
} from './types'

/** An error returned by the backend as application/problem+json (or a network failure, status 0). */
export class ApiError extends Error {
  readonly correlationId: string | null

  constructor(
    readonly status: number,
    message: string,
    readonly body: Record<string, unknown> = {},
    correlationId?: string | null,
  ) {
    super(message)
    this.name = 'ApiError'
    this.correlationId = correlationId ?? (typeof body.correlationId === 'string' ? body.correlationId : null)
  }
  get isNetwork() {
    return this.status === 0
  }
}

export type TokenSource = () => string | null

/**
 * The only way the UI talks to the backend. Every request carries the bearer
 * token; the tenant is derived on the server from that token — never sent by
 * the client.
 */
export class ApiClient {
  constructor(
    private readonly token: TokenSource,
    private readonly baseUrl = env.apiBaseUrl,
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {}

  /**
   * Every call to the backend goes through here. The session token, if any, is sent as
   * `Authorization: Bearer <token>`. Calls made with `auth: false` (sign-up, sign-in) are sent without it.
   */
  async request<T>(method: string, path: string, opts: { body?: unknown; headers?: Record<string, string>; raw?: Blob; auth?: boolean } = {}): Promise<T> {
    return (await this.requestWithMetadata<T>(method, path, opts)).data
  }

  private async requestWithMetadata<T>(method: string, path: string, opts: { body?: unknown; headers?: Record<string, string>; raw?: Blob; auth?: boolean } = {}) {
    const headers: Record<string, string> = { ...opts.headers }
    const token = opts.auth === false ? null : this.token()
    if (token) headers.Authorization = `Bearer ${token}`
    let body: BodyInit | undefined
    if (opts.raw) {
      body = opts.raw
      headers['Content-Type'] = opts.raw.type || 'audio/webm'
    } else if (opts.body !== undefined) {
      body = JSON.stringify(opts.body)
      headers['Content-Type'] = 'application/json'
    }
    let res: Response
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, { method, headers, body })
    } catch {
      throw new ApiError(0, 'Cannot reach HIRENZO right now. Check your connection and try again.')
    }
    const text = await res.text()
    let data: unknown
    try {
      data = text ? (JSON.parse(text) as unknown) : undefined
    } catch {
      throw new ApiError(res.status || 502, `Unexpected response from the server (${res.status})`, {}, res.headers.get('X-Correlation-Id'))
    }
    if (!res.ok) {
      const b = (data ?? {}) as Record<string, unknown>
      throw new ApiError(res.status, String(b.title ?? b.message ?? `Request failed (${res.status})`), b, res.headers.get('X-Correlation-Id'))
    }
    return { data: data as T, status: res.status, correlationId: res.headers.get('X-Correlation-Id') }
  }

  // ---- accounts (no token needed)
  register = (body: { name: string; email: string; password: string; companyName: string }) => this.request<CodeSent>('POST', '/auth/register', { body, auth: false })
  verifyEmail = (body: { email: string; code: string }) => this.request<AuthSession>('POST', '/auth/verify-email', { body, auth: false })
  resendVerification = (email: string) => this.request<CodeSent>('POST', '/auth/resend-verification', { body: { email }, auth: false })
  login = (body: { email: string; password: string }) => this.request<AuthSession>('POST', '/auth/login', { body, auth: false })
  forgotPassword = (email: string) => this.request<CodeSent>('POST', '/auth/forgot-password', { body: { email }, auth: false })
  resetPassword = (body: { email: string; code: string; password: string }) => this.request<AuthSession>('POST', '/auth/reset-password', { body, auth: false })
  /** "Who am I?": name, role and company of the signed-in user. */
  me = () => this.request<Me>('GET', '/me')
  changePassword = (body: { currentPassword: string; newPassword: string }) => this.request<AuthSession>('POST', '/auth/change-password', { body })
  logoutEverywhere = () => this.request<{ status: string }>('POST', '/auth/logout-everywhere')

  // ---- plans & billing
  billing = () => this.request<Billing>('GET', '/billing')
  startPurchase = (planId: PlanId, phone: string) => this.request<StartedPurchase>('POST', '/billing/purchases', { body: { planId, phone } })
  confirmRazorpay = (purchaseId: string, body: { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }) => this.request<Purchase>('POST', `/billing/purchases/${encodeURIComponent(purchaseId)}/razorpay`, { body })
  confirmCashfree = (purchaseId: string) => this.request<Purchase>('POST', `/billing/purchases/${encodeURIComponent(purchaseId)}/cashfree`)
  submitPayment = (purchaseId: string, utr: string) => this.request<Purchase>('POST', `/billing/purchases/${encodeURIComponent(purchaseId)}/submit`, { body: { utr } })
  purchasesForReview = () => this.request<{ purchases: PurchaseForReview[] }>('GET', '/platform/purchases')
  approvePurchase = (purchaseId: string) => this.request<Purchase>('POST', `/platform/purchases/${encodeURIComponent(purchaseId)}/approve`)
  rejectPurchase = (purchaseId: string, reason: string) => this.request<Purchase>('POST', `/platform/purchases/${encodeURIComponent(purchaseId)}/reject`, { body: { reason } })

  // ---- team
  team = () => this.request<TeamMember[]>('GET', '/team')
  inviteTeammate = (body: { name: string; email: string; role: 'admin' | 'recruiter' | 'reviewer' }) => this.request<{ member: TeamMember; sentTo: string; devCode?: string }>('POST', '/team', { body })
  resendTeamInvite = (userId: string) => this.request<{ sentTo: string; devCode?: string }>('POST', `/team/${encodeURIComponent(userId)}/resend-invite`)
  updateTeammate = (userId: string, body: { role?: 'admin' | 'recruiter' | 'reviewer'; status?: 'active' | 'disabled' }) => this.request<TeamMember>('PATCH', `/team/${encodeURIComponent(userId)}`, { body })

  // ---- health
  healthDb = () => this.request<HealthDb>('GET', '/health/db', { auth: false }).catch((e: ApiError) => (e.body?.status ? (e.body as unknown as HealthDb) : Promise.reject(e)))
  healthLlm = () => this.request<HealthLlm>('GET', '/health/llm', { auth: false })

  // ---- recruiter workspace
  dashboard = () => this.request<Dashboard>('GET', '/dashboard')
  jobDescriptions = () => this.request<JobDescription[]>('GET', '/job-descriptions')
  createJobDescription = (body: { title: string; description: string; requiredSkills: string[]; seniority: JobDescription['seniority'] }) => this.request<JobDescription>('POST', '/job-descriptions', { body })
  draftJobDescription = (body: { title: string; seniority: JobDescription['seniority']; requiredSkills: string[]; previous: string[] }) => this.request<{ description: string; source: string }>('POST', '/job-descriptions/draft', { body })

  // ---- resume screening
  resumes = (jobDescriptionId?: string) => this.request<ResumeList>('GET', `/resumes${jobDescriptionId ? `?jobDescriptionId=${encodeURIComponent(jobDescriptionId)}` : ''}`)
  uploadResume = (file: File, jobDescriptionId?: string) =>
    this.request<UploadedResume>('POST', `/resumes?${new URLSearchParams({ fileName: file.name, ...(jobDescriptionId ? { jobDescriptionId } : {}) })}`, { raw: new Blob([file], { type: 'application/pdf' }) })
  screenResume = (resumeId: string, jobDescriptionId: string, refresh = false) => this.request<ResumeMatch>('POST', `/resumes/${encodeURIComponent(resumeId)}/screen`, { body: { jobDescriptionId, refresh } })
  deleteResume = (resumeId: string) => this.request<{ deleted: true }>('DELETE', `/resumes/${encodeURIComponent(resumeId)}`)
  interviews = (q: { status?: InterviewStatus; q?: string; jobDescriptionId?: string; page?: number; pageSize?: number }) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v))
    return this.request<Paged<InterviewListItem>>('GET', `/interviews?${p}`)
  }
  /** "Continue with Google": the button's client id (null = not set up), and sign-in / sign-up with Google's ID token. */
  googleConfig = () => this.request<{ clientId: string | null }>('GET', '/auth/google/config')
  googleSignIn = (body: { credential: string; mode: 'signin' | 'register'; companyName?: string }) => this.request<{ token: string; expiresInS: number; created: boolean }>('POST', '/auth/google', { body })
  createInterview = async (body: { candidate: { name: string; email: string }; jobDescriptionId: string; channel: string; timezone: string; plannedDurationMin: number; deadlineHours: number; questionCount: number; sendInvite?: boolean; questions?: EditableQuestion[]; avoid?: string[]; coding?: { questionCount: number; visibleTests: number } | null }) => {
    const response = await this.requestWithMetadata<{ interview: Interview; candidateLink: string; invite: InviteEmail | null; emailProvider: EmailProvider }>('POST', '/interviews', { body })
    return {
      ...response.data,
      apiRequest: { method: 'POST' as const, path: '/interviews' as const, status: response.status, correlationId: response.correlationId },
    }
  }
  /** Generate questions to review (nothing is scheduled); `avoid` = questions already in the list. */
  draftQuestions = (jobDescriptionId: string, body: { count: number; avoid: string[] }) =>
    this.request<{ questions: EditableQuestion[]; skills: string[] }>('POST', `/job-descriptions/${encodeURIComponent(jobDescriptionId)}/questions/draft`, { body })
  /** Replace the questions of a scheduled interview (refused once the candidate has started). */
  updateQuestions = (interviewId: string, questions: EditableQuestion[]) => this.request<Interview>('PUT', `/interviews/${encodeURIComponent(interviewId)}/questions`, { body: { questions } })
  sendInvite = (id: string) => this.request<{ invite: InviteEmail | null; emails: InviteEmail[]; emailProvider: EmailProvider }>('POST', `/interviews/${encodeURIComponent(id)}/invite`)
  inviteEmails = (id: string) => this.request<{ emails: InviteEmail[]; emailProvider: EmailProvider }>('GET', `/interviews/${encodeURIComponent(id)}/emails`)
  interview = (id: string) => this.request<InterviewDetail>('GET', `/interviews/${encodeURIComponent(id)}`)
  /** The coding round's result (problems, best code, score, review); null when the interview has none. */
  interviewCoding = (id: string) => this.request<{ coding: CodingResult | null }>('GET', `/interviews/${encodeURIComponent(id)}/coding`)
  updateCodingTests = (id: string, questions: { questionId: string; tests: { input: string; expected: string; visible: boolean; explanation: string }[] }[]) =>
    this.request<CodingResult>('PUT', `/interviews/${encodeURIComponent(id)}/coding/tests`, { body: { questions } })
  codingAvailability = () => this.request<CodingAvailability>('GET', '/coding/availability')
  candidateLink = (id: string) => this.request<{ url: string }>('POST', `/interviews/${encodeURIComponent(id)}/candidate-link`)
  platformFailure = (id: string, reason: string) => this.request<Interview>('POST', `/interviews/${encodeURIComponent(id)}/platform-failure`, { body: { reason } })

  reports = () => this.request<Report[]>('GET', '/reports')
  report = (id: string) => this.request<ReportView>('GET', `/reports/${encodeURIComponent(id)}`)
  /** Make (or remake) the personality and honesty report for a finished interview. */
  generatePersonality = (id: string) => this.request<PersonalityReport>('POST', `/reports/${encodeURIComponent(id)}/personality`)
  rescore = (id: string, mode: 'cached' | 'replay') => this.request<RescoreResult>('POST', `/reports/${encodeURIComponent(id)}/rescore?mode=${mode}`)

  inbox = (q: { status?: 'pending' | 'resolved' } = {}) => this.request<InboxItem[]>('GET', `/inbox${q.status ? `?status=${q.status}` : ''}`)
  inboxItem = (id: string) => this.request<InboxItem>('GET', `/inbox/${encodeURIComponent(id)}`)
  /** The Idempotency-Key must be stable across retries of the SAME decision. */
  decide = (id: string, idempotencyKey: string, body: { decision: HumanDecision; reason: string }) =>
    this.request<Record<string, unknown>>('POST', `/inbox/${encodeURIComponent(id)}/decision`, { body, headers: { 'Idempotency-Key': idempotencyKey } })

  costs = () => this.request<Costs>('GET', '/costs')

  // ---- Product admin (cross-company, aggregate only)
  platformOverview = () => this.request<PlatformOverview>('GET', '/platform/overview')
  platformCompany = (tenantId: string, q: { status?: InterviewStatus; page?: number; pageSize?: number } = {}) => {
    const p = new URLSearchParams()
    if (q.status) p.set('status', q.status)
    if (q.page) p.set('page', String(q.page))
    if (q.pageSize) p.set('pageSize', String(q.pageSize))
    return this.request<PlatformCompanyInterviews>('GET', `/platform/companies/${encodeURIComponent(tenantId)}/interviews?${p}`)
  }
  /** The Idempotency-Key must be stable across retries of the SAME payment, so a double submit is stored once. */
  recordPayment = (tenantId: string, idempotencyKey: string, body: { amount: number; reference: string; receivedAt?: string }) =>
    this.request<{ payment: Payment; replayed: boolean }>('POST', `/platform/companies/${encodeURIComponent(tenantId)}/payments`, { body, headers: { 'Idempotency-Key': idempotencyKey } })
  /** Free interview credits for a company. Same key on a retry → credited once. */
  customPlan = (tenantId: string) => this.request<{ customPlan: CustomPlan | null }>('GET', `/platform/companies/${encodeURIComponent(tenantId)}/custom-plan`)
  setCustomPlan = (tenantId: string, customPlan: { interviews: number; amount: number; includeCodingRound: boolean; codingQuestionLimit: number | null; questionLimit: number | null; includeResumeAts: boolean } | null) =>
    this.request<{ customPlan: CustomPlan | null }>('PUT', `/platform/companies/${encodeURIComponent(tenantId)}/custom-plan`, { body: { customPlan } })
  grantCredits = (tenantId: string, idempotencyKey: string, body: { credits: number; note: string }) =>
    this.request<{ grant: CreditGrant; credits: number; replayed: boolean }>('POST', `/platform/companies/${encodeURIComponent(tenantId)}/credits`, { body, headers: { 'Idempotency-Key': idempotencyKey } })

  // ---- B2B sales room (product admin)
  salesStatus = () => this.request<SalesStatus>('GET', '/sales/status')
  prospects = () => this.request<{ prospects: SalesProspect[] }>('GET', '/sales/prospects')
  prospect = (id: string) => this.request<{ prospect: SalesProspect; calls: SalesCall[] }>('GET', `/sales/prospects/${encodeURIComponent(id)}`)
  createProspect = (body: ProspectInput) => this.request<SalesProspect>('POST', '/sales/prospects', { body })
  updateProspect = (id: string, body: Partial<ProspectInput> & { stage?: SalesStage; doNotCall?: boolean }) => this.request<{ prospect: SalesProspect; calls: SalesCall[] }>('PATCH', `/sales/prospects/${encodeURIComponent(id)}`, { body })
  deleteProspect = (id: string) => this.request<{ deleted: boolean }>('DELETE', `/sales/prospects/${encodeURIComponent(id)}`)
  callProspect = (id: string) => this.request<SalesCall>('POST', `/sales/prospects/${encodeURIComponent(id)}/call`)
  rehearse = (id: string) => this.request<SalesCall>('POST', `/sales/prospects/${encodeURIComponent(id)}/rehearse`)
  salesCall = (callId: string) => this.request<SalesCall>('GET', `/sales/calls/${encodeURIComponent(callId)}`)
  rehearsalReply = (callId: string, text: string) => this.request<SalesCall>('POST', `/sales/calls/${encodeURIComponent(callId)}/reply`, { body: { text } })
  endSalesCall = (callId: string) => this.request<SalesCall>('POST', `/sales/calls/${encodeURIComponent(callId)}/end`)
  redoCallFeedback = (callId: string) => this.request<SalesCall>('POST', `/sales/calls/${encodeURIComponent(callId)}/feedback`)
  draftProposal = (id: string, previous: string[]) => this.request<{ subject: string; body: string }>('POST', `/sales/prospects/${encodeURIComponent(id)}/proposal/draft`, { body: { previous } })
  sendProposal = (id: string, body: { to: string; subject: string; body: string }) => this.request<{ prospect: SalesProspect; calls: SalesCall[] }>('POST', `/sales/prospects/${encodeURIComponent(id)}/proposal/send`, { body })
  practiceSessions = () => this.request<{ sessions: PitchSession[] }>('GET', '/sales/practice')
  startPractice = (body: { title: string; scenario: string }) => this.request<PitchSession>('POST', '/sales/practice', { body })
  practiceReply = (id: string, text: string) => this.request<PitchSession>('POST', `/sales/practice/${encodeURIComponent(id)}/reply`, { body: { text } })
  scorePractice = (id: string) => this.request<PitchSession>('POST', `/sales/practice/${encodeURIComponent(id)}/score`)
  deletePractice = (id: string) => this.request<{ deleted: boolean }>('DELETE', `/sales/practice/${encodeURIComponent(id)}`)
  events = (q: { interviewId?: string; type?: string; status?: string; limit?: number } = {}) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, String(v))
    return this.request<EventRecord[]>('GET', `/reliability/events?${p}`)
  }
  jobs = () => this.request<{ jobs: JobRecord[]; sideEffects: { effectKey: string; kind: string; interviewId: string | null; createdAt: string }[]; outageOpen: boolean }>('GET', '/reliability/jobs')
  invariants = () => this.request<Invariants>('GET', '/admin/invariants')
  simulations = () => this.request<ScenarioSummary[]>('GET', '/simulations')
  runSimulation = (n: number) => this.request<ScenarioRun>('POST', `/simulations/${n}/run`)

  // ---- candidate (candidate token)
  candidateSession = () => this.request<CandidateSession>('GET', '/candidate/session')
  startVerification = () => this.request<{ sentTo: string; expiresInS: number; devCode?: string }>('POST', '/candidate/verify/start')
  confirmVerification = (code: string) => this.request<{ token: string }>('POST', '/candidate/verify/confirm', { body: { code } })
  sendEvents = (events: unknown[]) => this.request<{ results: IngestResult[] }>('POST', '/events', { body: { events } })
  turn = (body: { kind: 'greeting' | 'present_question' | 'acknowledge' | 'closing'; questionId?: string; language: 'en' | 'hi' | 'te'; afterAnswer?: boolean }) => this.request<InterviewerTurn>('POST', '/candidate/turn', { body })
  /** G5: "I'm still here" from the open interview room. */
  heartbeat = () => this.request<{ ok: boolean; live: boolean }>('POST', '/candidate/heartbeat')
  transcribe = (audio: Blob, language: 'en' | 'hi' | 'te') => this.request<{ text: string; confidence: number | null; audioSeconds: number }>('POST', `/candidate/transcribe?language=${language}`, { raw: audio })
  /** After an answer is saved, before it is completed: should the interviewer ask one follow-up question? */
  followUp = (body: { questionId: string; language: 'en' | 'hi' | 'te' }) => this.request<FollowUpDecision>('POST', '/candidate/followup', { body })
  integrity = (body: IntegrityInput) => this.request<{ integrityId: string; snapshot: boolean }>('POST', '/candidate/integrity', { body })
  // Round 2: technical coding round
  codingRound = () => this.request<CodingRound>('GET', '/candidate/coding')
  startCodingRound = () => this.request<CodingRound>('POST', '/candidate/coding/start')
  runCode = (questionId: string, body: { language: CodeLanguage; code: string; customInput?: string | null }) => this.request<CodingRunResult>('POST', `/candidate/coding/${encodeURIComponent(questionId)}/run`, { body })
  submitCode = (questionId: string, body: { language: CodeLanguage; code: string }) => this.request<CodingRunResult>('POST', `/candidate/coding/${encodeURIComponent(questionId)}/submit`, { body })
  finishCodingRound = () => this.request<CodingRound>('POST', '/candidate/coding/finish')
  uploadSnapshot = (integrityId: string, image: Blob) => this.request<{ snapshotId: string }>('PUT', `/candidate/integrity/${encodeURIComponent(integrityId)}/snapshot`, { raw: image })

  /** A report's camera snapshot, as a Blob for an object URL (images need the Authorization header). */
  async snapshot(reportId: string, snapshotId: string): Promise<Blob> {
    const token = this.token()
    const res = await this.fetchImpl(`${this.baseUrl}/reports/${encodeURIComponent(reportId)}/snapshots/${encodeURIComponent(snapshotId)}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }).catch(() => {
      throw new ApiError(0, 'Cannot reach HIRENZO right now. Check your connection and try again.')
    })
    if (!res.ok) throw new ApiError(res.status, `Snapshot not available (${res.status})`)
    return res.blob()
  }
}
