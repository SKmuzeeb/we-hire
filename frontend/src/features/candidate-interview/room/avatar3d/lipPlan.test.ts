import { describe, expect, it } from 'vitest'
import { LipRate, planLips } from './lipPlan'

describe('3D avatar lip timing', () => {
  it('times English words in order with pauses at punctuation, leaving visemes to TalkingHead', () => {
    const p = planLips('Hello there. How are you?', 60)
    expect(p.words).toEqual(['Hello', 'there', 'How', 'are', 'you'])
    expect(p.visemes).toBeUndefined()
    for (let i = 1; i < p.wtimes.length; i++) expect(p.wtimes[i]!).toBeGreaterThan(p.wtimes[i - 1]!)
    // "there." ends a sentence: the next word starts after a pause, not immediately.
    expect(p.wtimes[2]! - (p.wtimes[1]! + p.wdurations[1]!)).toBeGreaterThanOrEqual(300)
    expect(p.totalMs).toBeGreaterThan(p.wtimes.at(-1)!)
  })

  it('gives Hindi/Telugu lines explicit mouth shapes so the lips still move', () => {
    const p = planLips('नमस्ते, कोई बात नहीं। Next question.', 70)
    expect(p.visemes?.length).toBeGreaterThan(5)
    expect(p.vtimes).toEqual([...p.vtimes!].sort((a, b) => a - b))
    expect(p.visemes!.every((v) => /^(aa|E|O|I|U|nn|DD|kk)$/.test(v))).toBe(true)
  })

  it('learns the device voice speed and ignores implausible measurements', () => {
    const r = new LipRate()
    const before = r.get('en')
    r.learn('en', 'This sentence has a fair number of characters in it.', 6000) // slow voice
    expect(r.get('en')).toBeGreaterThan(before)
    const after = r.get('en')
    r.learn('en', 'This sentence has a fair number of characters in it.', 50) // voice muted / cancelled
    expect(r.get('en')).toBe(after)
  })
})
