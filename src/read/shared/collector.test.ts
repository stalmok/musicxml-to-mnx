import { describe, expect, test } from 'vitest'
import { WarningCollector } from './collector.js'
import { parseXmlRoot } from '../../xml/parse.js'
import { readAttributeNames } from '../../xml/tree.js'

const NOTE = parseXmlRoot('<note/>')

describe('WarningCollector', () => {
  test('starts with nothing reported', () => {
    expect(new WarningCollector().list()).toEqual([])
  })

  test('keeps warnings about one element in the order they were reported', () => {
    const warnings = new WarningCollector()

    warnings.add('unsupported:element', 'first', {}, NOTE)
    warnings.add('unsupported:element', 'second', {}, NOTE)

    expect(warnings.list().map((w) => w.message)).toEqual(['first', 'second'])
  })

  test('hands out a copy, so a caller cannot corrupt the report', () => {
    const warnings = new WarningCollector()
    warnings.add('unsupported:element', 'reported', {}, NOTE)

    const list = warnings.list() as ReturnType<WarningCollector['list']>[number][]
    list.length = 0

    expect(warnings.list()).toHaveLength(1)
  })
})

// The reader reports some losses long after it reads their element, such as
// once every part is read.
describe('the order of the report', () => {
  test('follows where the elements are written, not when they were reported', () => {
    const warnings = new WarningCollector()
    const measure = parseXmlRoot('<measure>\n<note/>\n<sound/>\n</measure>')
    const [note, sound] = [measure.children[0]!, measure.children[1]!]

    warnings.add('unsupported:element', 'third', {}, sound)
    warnings.add('unsupported:element', 'first', {}, measure)
    warnings.add('unsupported:element', 'second', {}, note)

    expect(warnings.list().map((w) => w.message)).toEqual(['first', 'second', 'third'])
  })

  test('tells apart two elements on one line', () => {
    const warnings = new WarningCollector()
    const [tie, slur] = parseXmlRoot('<notations><tied/><slur/></notations>').children

    warnings.add('unclosed:spanner', 'second', {}, slur!)
    warnings.add('unclosed:spanner', 'first', {}, tie!)

    expect(warnings.list().map((w) => w.message)).toEqual(['first', 'second'])
  })

  test('puts a <divisions> left out at the element that needs it', () => {
    const warnings = new WarningCollector()
    const [first, second, third] = parseXmlRoot('<measure><a/><note/><b/></measure>').children

    warnings.add('unsupported:element', 'third', {}, third!)
    warnings.addMissing('missing:divisions', 'second', {}, second!)
    warnings.add('unsupported:element', 'first', {}, first!)

    expect(warnings.list().map((w) => w.message)).toEqual(['first', 'second', 'third'])
  })

  test('puts a signature in force on a measure at the measure', () => {
    const warnings = new WarningCollector()
    const [before, measure] = parseXmlRoot(
      '<part><measure/><measure><attributes/></measure></part>',
    ).children

    warnings.add('unsupported:element', 'third', {}, measure!.children[0]!)
    warnings.addForMeasure('unrepresentable:cross-part-key', 'second', {}, measure!, 'key')
    warnings.add('unsupported:element', 'first', {}, before!)

    expect(warnings.list().map((w) => w.message)).toEqual(['first', 'second', 'third'])
  })
})

describe('a warning about an element', () => {
  test('takes its element and its line from the element', () => {
    const warnings = new WarningCollector()
    const pedal = parseXmlRoot('<direction>\n  <pedal/>\n</direction>').children[0]!

    warnings.add('unsupported:element', 'not converted', { part: 'P1', measure: 4 }, pedal)

    expect(warnings.list()).toEqual([
      {
        code: 'unsupported:element',
        message: 'not converted',
        element: 'pedal',
        context: { part: 'P1', measure: 4, line: 2 },
      },
    ])
  })

  test('counts the attribute it names as read, and no other', () => {
    const warnings = new WarningCollector()
    const sound = parseXmlRoot('<sound tempo="60" dynamics="80"/>')

    warnings.add('unsupported:attribute', 'not converted', {}, sound, 'tempo')

    expect(warnings.list()[0]?.attribute).toBe('tempo')
    expect([...(readAttributeNames(sound) ?? [])]).toEqual(['tempo'])
  })

  test('counts every attribute as read where the element is not converted at all', () => {
    const warnings = new WarningCollector()
    const fermata = parseXmlRoot('<fermata type="inverted" placement="below"/>')

    warnings.addWhole('unrepresentable:fermata', 'not converted', {}, fermata)

    expect(warnings.list()[0]?.element).toBe('fermata')
    expect([...(readAttributeNames(fermata) ?? [])]).toEqual(['type', 'placement'])
  })
})

describe('a warning about an element the source leaves out', () => {
  test('names the element left out, at the line where it is needed', () => {
    const warnings = new WarningCollector()
    const note = parseXmlRoot('<measure>\n  <note/>\n</measure>').children[0]!

    warnings.addMissing('missing:divisions', 'assumed', { measure: 1 }, note)

    expect(warnings.list()).toEqual([
      {
        code: 'missing:divisions',
        message: 'assumed',
        element: 'divisions',
        context: { measure: 1, line: 2 },
      },
    ])
  })
})

describe('a warning about the signature in force on a measure', () => {
  test('names the kind of element and gives no line', () => {
    const warnings = new WarningCollector()

    const measure = parseXmlRoot('<measure/>')

    warnings.addForMeasure(
      'unrepresentable:cross-part-key',
      'differ',
      { measure: 3 },
      measure,
      'key',
    )

    expect(warnings.list()).toEqual([
      {
        code: 'unrepresentable:cross-part-key',
        message: 'differ',
        element: 'key',
        context: { measure: 3 },
      },
    ])
  })
})
