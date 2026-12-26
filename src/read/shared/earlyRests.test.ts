import { expect, test } from 'vitest'
import { fraction } from '../../fraction.js'
import { backedUpOverRest } from './earlyRests.js'

const eighths = (count: number) => fraction(count, 8)

test.each([
  ['the length of the measure', 0, 6, 0],
  ['a whole', -2, 6, 0],
  ['a whole in a longer measure', 4, 12, 0],
  // Only the whole leaves the cursor inside the measure.
  ['less than a whole', -1, 6, 1],
  ['more than a whole', -4, 6, -2],
  ['less than the measure', 2, 6, 2],
  ['more than a longer measure', -2, 12, -2],
])('a <backup> of %s takes the cursor from %i eighths over a rest of %i', (_, at, lasts, to) => {
  expect(backedUpOverRest(eighths(at), eighths(lasts))).toEqual(eighths(to))
})
