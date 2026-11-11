import { describe, expect, it } from 'vitest'
import { isEcho } from './echo'

describe('interviewer echo', () => {
  const said = 'Thanks. Question 2 of 5. How would you make a payment API safe to retry?'

  it('drops the interviewer’s own words picked up by the microphone', () => {
    expect(isEcho('how would you make a payment api safe to retry', said)).toBe(true)
    expect(isEcho('Question 2 of 5', said)).toBe(true)
  })

  it('keeps real answers, even when they reuse a few words of the question', () => {
    expect(isEcho('I would send an idempotency key with every payment request', said)).toBe(false)
    expect(isEcho('yes', said)).toBe(false)
    expect(isEcho('make it safe to retry with a key stored in the database', said)).toBe(false)
    expect(isEcho('anything', null)).toBe(false)
  })
})
