import { describe, expect, it } from 'vitest'
import { describeCheck, describeTarget, describeValue } from './describeCheck'

describe('scenario check wording', () => {
  it('turns compact keys into plain language', () => {
    expect(describeTarget('i1')).toBe('Interview 1')
    expect(describeTarget('_global')).toBe('Whole run')
    expect(describeCheck('score.q3')).toBe('Score for question 3 (out of 5)')
    expect(describeCheck('rescoreIdentical')).toBe('Re-scoring gives the same result')
    expect(describeCheck('invariants')).toBe('Reliability checks: nothing lost, nothing charged twice')
    expect(describeCheck('somethingNew')).toBe('somethingNew')
  })

  it('formats values for people', () => {
    expect(describeValue(true)).toBe('Yes')
    expect(describeValue('completed')).toBe('completed')
    expect(describeValue({ late_after_finalisation: 1 })).toBe('late after finalisation: 1')
  })
})
