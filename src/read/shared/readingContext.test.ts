import { expect, test } from 'vitest'
import { parseXmlRoot } from '../../xml/parse.js'
import { WarningCollector } from './collector.js'
import { MeasureContext, PartContext, ScoreContext } from './readingContext.js'

const found = parseXmlRoot('<harmony/>')

test('a context gives its place as a warning and as a refusal state it', () => {
  const score = new ScoreContext(new WarningCollector())
  expect(score.location).toEqual({})
  expect(score.path).toEqual(['score-partwise'])

  const part = new PartContext(score, 'P2')
  expect(part.location).toEqual({ part: 'P2' })
  expect(part.path).toEqual(['score-partwise', 'part P2'])
  expect(part.measureAt(4)).toEqual({ part: 'P2', measure: 5 })

  const measure = new MeasureContext(part, 2, undefined)
  expect(measure.measureIndex).toBe(2)
  expect(measure.location).toEqual({ part: 'P2', measure: 3 })
  expect(measure.path).toEqual(['score-partwise', 'part P2', 'measure 3'])
})

test('a refusal names a measure by its label and a warning by its position', () => {
  const part = new PartContext(new ScoreContext(new WarningCollector()), 'P1')
  const pickup = new MeasureContext(part, 0, 0)

  expect(pickup.location).toEqual({ part: 'P1', measure: 1 })
  expect(pickup.path).toEqual(['score-partwise', 'part P1', 'measure 0'])
})

test('a report goes to the warnings of the score, with the place of its context', () => {
  const warnings = new WarningCollector()
  const measure = new MeasureContext(new PartContext(new ScoreContext(warnings), 'P1'), 0, 1)
  measure.report('unsupported:element', 'Not converted.', found)

  expect(measure.writtenAt(found)).toEqual({ context: { part: 'P1', measure: 1 }, element: found })
  expect(warnings.list()).toEqual([
    {
      code: 'unsupported:element',
      message: 'Not converted.',
      element: 'harmony',
      attribute: undefined,
      context: { part: 'P1', measure: 1, line: 1 },
    },
  ])
})
