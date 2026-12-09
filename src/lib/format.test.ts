import { describe, expect, it } from 'vitest'
import { ageOn, fullName } from './format'

describe('ageOn', () => {
  it('counts a birthday not yet reached this year', () => {
    expect(ageOn('2014-06-15', new Date('2026-06-14'))).toBe(11)
    expect(ageOn('2014-06-15', new Date('2026-06-15'))).toBe(12)
  })
})

describe('fullName', () => {
  it('joins available parts', () => {
    expect(fullName({ first_name: 'Kasun', last_name: 'Perera' })).toBe('Kasun Perera')
    expect(fullName({ first_name: 'Kasun' })).toBe('Kasun')
    expect(fullName({})).toBe('—')
  })
})
