import { describe, expect, test } from 'vitest'
import { fraction } from '../../fraction.js'
import {
  canShareNote,
  compareGraceIndexes,
  comparePositions,
  graceIndexOf,
  settleGraceIndex,
} from './places.js'
import type { GraceIndex } from './places.js'

describe('comparePositions', () => {
  test.each([
    ['an earlier measure', 0, 3, 1, 1, -1],
    ['a later measure', 2, 0, 1, 1, 1],
    ['an earlier position in the measure', 1, 1, 1, 3, -1],
    ['a later position in the measure', 1, 3, 1, 1, 1],
    ['the same point', 1, 2, 1, 2, 0],
  ])('orders %s', (_, measure, quarters, otherMeasure, otherQuarters, order) => {
    const one = { measure, position: fraction(quarters, 4) }
    const other = { measure: otherMeasure, position: fraction(otherQuarters, 4) }

    expect(Math.sign(comparePositions(one, other))).toBe(order)
  })
})

describe('compareGraceIndexes', () => {
  // The notes at one position, in time. No index reads as before all of them.
  const inTime: readonly (GraceIndex | undefined)[] = ['before all', 2, 1, 0]

  test('orders the notes at a position in time', () => {
    for (const [at, one] of inTime.entries()) {
      for (const [otherAt, other] of inTime.entries()) {
        expect(Math.sign(compareGraceIndexes(one, other))).toBe(Math.sign(at - otherAt))
      }
    }
  })

  test('reads no index as before all the grace notes', () => {
    expect(compareGraceIndexes(undefined, 'before all')).toBe(0)
    expect(compareGraceIndexes(undefined, 1)).toBe(-1)
    expect(compareGraceIndexes(1, undefined)).toBe(1)
  })
})

describe('canShareNote', () => {
  const place = (quarters: number, graceIndex?: GraceIndex) => ({
    position: fraction(quarters, 4),
    ...graceIndexOf({ ...(graceIndex === undefined ? {} : { graceIndex }) }),
  })

  test.each([
    ['one grace note', place(1, 1), place(1, 1), true],
    ['two grace notes', place(1, 1), place(1, 2), false],
    ['before all the grace notes and one of them', place(1, 'before all'), place(1, 1), false],
    ['a voice with no grace notes and a grace note', place(1), place(1, 2), true],
    ['a grace note and a voice with no grace notes', place(1, 2), place(1), true],
    ['two positions', place(1), place(2), false],
  ])('compares %s', (_, one, other, shared) => {
    expect(canShareNote(one, other)).toBe(shared)
  })
})

describe('settleGraceIndex', () => {
  test('states no index before all the grace notes, or where none stand', () => {
    expect(settleGraceIndex('before all')).toStrictEqual({})
    expect(settleGraceIndex(undefined)).toStrictEqual({})
  })

  test('keeps the index of a grace note and of the note after them', () => {
    expect(settleGraceIndex(2)).toStrictEqual({ graceIndex: 2 })
    expect(settleGraceIndex(0)).toStrictEqual({ graceIndex: 0 })
  })
})
