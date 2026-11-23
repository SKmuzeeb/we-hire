import { describe, expect, it } from 'vitest'
import { candidatesFromRows, parseCsv } from './candidateSheet'

describe('candidate spreadsheets', () => {
  it('uses the Email / Name header columns, also First + Last name', () => {
    expect(candidatesFromRows([['Sl', 'Full Name', 'Email ID'], [1, 'Priya Sharma', 'priya@x.com'], [2, 'Bad', 'not-mail'], [3, '', 'anon.user@x.com']])).toEqual({
      found: [
        { name: 'Priya Sharma', email: 'priya@x.com' },
        { name: 'Anon User', email: 'anon.user@x.com' },
      ],
      skipped: 1,
    })
    expect(candidatesFromRows([['First name', 'Last name', 'E-mail'], ['Dev', 'Kumar', 'dev@x.com']]).found).toEqual([{ name: 'Dev Kumar', email: 'dev@x.com' }])
  })

  it('without a header, takes each row’s email and its first text cell as the name', () => {
    expect(candidatesFromRows([['Rahul', '98765 43210', 'mailto:rahul@x.com'], ['nothing here'], []]).found).toEqual([{ name: 'Rahul', email: 'rahul@x.com' }])
  })

  it('reads CSV with quotes, semicolons and CRLF', () => {
    expect(parseCsv('﻿Name,Email\r\n"Verma, Rahul",r@x.com\r\n"He said ""hi""",h@x.com')).toEqual([
      ['Name', 'Email'],
      ['Verma, Rahul', 'r@x.com'],
      ['He said "hi"', 'h@x.com'],
    ])
    expect(parseCsv('Name;Email\nA;a@x.com\n')).toEqual([
      ['Name', 'Email'],
      ['A', 'a@x.com'],
    ])
  })
})
