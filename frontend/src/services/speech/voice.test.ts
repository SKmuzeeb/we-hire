import { describe, expect, it } from 'vitest'
import { rankVoice, toSentences } from './BrowserSpeechProvider'

const v = (name: string, lang: string, localService = true) => ({ name, lang, localService })

describe('interviewer voice', () => {
  it('prefers natural or neural voices over the robotic desktop ones, then the right accent', () => {
    const voices = [v('Microsoft Heera - English (India)', 'en-IN'), v('Microsoft Neerja Online (Natural) - English (India)', 'en-IN', false), v('Google UK English Female', 'en-GB', false), v('Microsoft Kalpana - Hindi', 'hi-IN')]
    const best = [...voices].sort((a, b) => rankVoice(b, 'en') - rankVoice(a, 'en'))
    expect(best.map((x) => x.name).slice(0, 3)).toEqual(['Microsoft Neerja Online (Natural) - English (India)', 'Google UK English Female', 'Microsoft Heera - English (India)'])
    // A voice for another language is never chosen.
    expect(rankVoice(voices[3]!, 'en')).toBe(-1)
    expect(rankVoice(voices[3]!, 'hi')).toBeGreaterThan(0)
  })

  it('speaks sentence by sentence, without splitting "Node.js" or "React.memo"', () => {
    expect(toSentences('Thanks. Question 2 of 5. How would you use React.memo in Node.js apps?')).toEqual(['Thanks.', 'Question 2 of 5.', 'How would you use React.memo in Node.js apps?'])
    expect(toSentences('No full stop at the end')).toEqual(['No full stop at the end'])
  })
})
