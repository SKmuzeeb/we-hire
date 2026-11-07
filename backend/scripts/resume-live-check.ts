/**
 * Live check of resume screening and job-description drafting against the real
 * AI provider and database in .env. Uses a throw-away synthetic company and
 * deletes everything it created. Prints scores and verdicts only (no resume text).
 *   npx tsx --env-file=.env scripts/resume-live-check.ts
 */
import type { Principal } from '../src/app/context.ts'
import { createContext } from '../src/app/createContext.ts'
import { loadConfig } from '../src/config/env.ts'
import { connectDatabase } from '../src/db/client.ts'
import { flushLangfuse } from '../src/observability/langfuse.ts'
import { createJobDescription } from '../src/services/catalog.ts'
import { draftJobDescription, listResumes, uploadResume } from '../src/services/resumes.ts'
import { makePdf } from '../tests/helpers/pdf.ts'

const cfg = loadConfig()
const db = await connectDatabase(cfg.MONGODB_URI, cfg.MONGODB_DB_NAME)
const ctx = createContext(cfg, db)
const tenantId = `tnt_livecheck_${Date.now()}`
const p: Principal = { kind: 'user', userId: 'usr_livecheck', tenantId, role: 'admin' }

try {
  console.log('AI provider:', ctx.llm.id)
  const skills = ['Node.js', 'TypeScript', 'MongoDB', 'Kubernetes']
  const d1 = await draftJobDescription(ctx, p, { title: 'Backend Engineer', seniority: 'senior', requiredSkills: skills, previous: [] })
  const d2 = await draftJobDescription(ctx, p, { title: 'Backend Engineer', seniority: 'senior', requiredSkills: skills, previous: [d1.description] })
  console.log('draft 1:', d1.source, d1.description.length, 'chars |', d1.description.slice(0, 90).replace(/\n/g, ' '))
  console.log('draft 2:', d2.source, d2.description.length, 'chars |', d2.description.slice(0, 90).replace(/\n/g, ' '))
  console.log('drafts differ:', d1.description !== d2.description)

  const jd = await createJobDescription(ctx, p, 'live-check', { title: 'Backend Engineer', seniority: 'senior', requiredSkills: skills, description: d1.description })
  const resumes: [string, string[]][] = [
    ['strong.pdf', ['Asha Synthetic', 'asha.synthetic@candidate.example.test | +91 90000 00001', 'Experience', 'Senior Backend Engineer, Example Pay  Jan 2019 - Present', '- Built Node.js and TypeScript payment APIs serving 2 million users', '- Cut MongoDB query latency by 45% with new indexes', '- Ran 40 services on Kubernetes with zero-downtime deploys', '- Mentored 5 engineers', 'Backend Engineer, Example Shop  2016 - 2018', '- Built REST APIs in Node.js, 99.9% uptime', 'Education', 'B.Tech Computer Science 2012 - 2016', 'Skills', 'Node.js, TypeScript, MongoDB, Kubernetes, Docker, Redis']],
    ['partial.pdf', ['Vikram Synthetic', 'vikram.synthetic@candidate.example.test', 'Experience', 'Frontend Developer, Example Labs  2021 - Present', '- Built React and TypeScript dashboards used by 300 clients', '- Wrote a small Node.js BFF for the dashboards', 'Education', 'B.Sc Computer Science 2018 - 2021', 'Skills', 'React, TypeScript, Node.js, CSS']],
    ['other.pdf', ['Meera Synthetic', 'meera.synthetic@candidate.example.test', 'Experience', 'Accountant, Example Traders  2020 - Present', '- Prepared GST filings for 40 clients', '- Reconciled accounts monthly in Tally', 'Education', 'B.Com 2017 - 2020', 'Skills', 'Tally, Excel, GST']],
  ]
  for (const [name, lines] of resumes) {
    const t0 = Date.now()
    const r = await uploadResume(ctx, p, 'live-check', { bytes: makePdf(lines), fileName: name, jobDescriptionId: jd.jobDescriptionId })
    console.log(`${name}: ${r.resume.email} | ATS ${r.resume.ats.score} | match ${r.match?.score} ${r.match?.tier} | AI ${r.match?.aiUsed} | ${Date.now() - t0} ms`)
    console.log(`   why: ${r.match?.summary}`)
  }
  const list = await listResumes(ctx, p, jd.jobDescriptionId)
  console.log('ranked:', list.resumes.map((r) => `${r.email} ${r.match?.tier} ${r.match?.score}`).join(' > '))
  console.log('counts:', JSON.stringify(list.counts))
} finally {
  const c = ctx.cols
  await Promise.all([c.resumes.deleteMany({ tenantId }), c.resumeMatches.deleteMany({ tenantId }), c.jobDescriptions.deleteMany({ tenantId }), c.llmCalls.deleteMany({ tenantId }), c.auditLogs.deleteMany({ tenantId })])
  console.log('cleaned up synthetic company', tenantId)
  await flushLangfuse()
  await db.close()
}
