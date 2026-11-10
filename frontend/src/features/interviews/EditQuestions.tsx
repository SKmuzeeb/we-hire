import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Save, X } from 'lucide-react'
import type { EditableQuestion, Interview } from '@/api/types'
import { ApiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { useServices } from '@/app/providers/ServicesContext'
import { QuestionEditor, questionProblems } from './QuestionEditor'

/**
 * Edit a scheduled interview's questions before the candidate starts: edit, delete, add, reorder, generate more.
 * Works on its own copy, so the page's periodic refresh never overwrites unsaved edits.
 */
export function EditQuestions({ interview, onDone }: { interview: Interview; onDone: (saved: boolean) => void }) {
  const { api } = useServices()
  const [list, setList] = useState<EditableQuestion[]>(() => interview.questions.map(({ text, competency, weight, answerType, keyPoints }) => ({ text, competency, weight, answerType, keyPoints })))
  const [skills, setSkills] = useState<string[]>(() => [...new Set(interview.questions.map((q) => q.competency))])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void api
      .jobDescriptions()
      .then((jds) => {
        const jd = jds.find((j) => j.jobDescriptionId === interview.jobDescriptionId)
        if (jd) setSkills((s) => [...new Set([...jd.requiredSkills, ...s])])
      })
      .catch(() => {})
  }, [api, interview.jobDescriptionId])

  const generate = async (count: number, mode: 'more' | 'replace') => {
    setBusy(true)
    setError(null)
    try {
      const r = await api.draftQuestions(interview.jobDescriptionId, { count, avoid: list.map((q) => q.text) })
      setList(mode === 'more' ? [...list, ...r.questions] : r.questions)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not generate questions')
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    const problems = questionProblems(list)
    if (problems.length) return setError(problems.join(' '))
    setBusy(true)
    setError(null)
    try {
      await api.updateQuestions(interview.interviewId, list)
      toast.success('Questions saved', { description: `${list.length} questions for this interview.` })
      onDone(true)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the questions')
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <QuestionEditor questions={list} onChange={setList} skills={skills} onGenerate={(n, mode) => void generate(n, mode)} busy={busy} />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={() => onDone(false)}>
          <X aria-hidden />
          Cancel
        </Button>
        <Button disabled={busy} onClick={() => void save()}>
          <Save aria-hidden />
          {busy ? 'Saving…' : 'Save questions'}
        </Button>
      </div>
    </div>
  )
}
