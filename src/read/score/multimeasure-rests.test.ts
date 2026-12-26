// A multi-measure rest: several measures of silence drawn as one bar with a
// count over it. MusicXML states it as a <measure-style><multiple-rest> in
// the <attributes> of the measure it starts at, counting that measure; MNX
// states it on a score rendering, pointing at the global measure it begins
// in. The measures it spans stay ordinary measures in both formats.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { MusicXMLError } from '../../errors.js'

const REST = '<note><rest measure="yes"/><duration>4</duration></note>'
const NOTE =
  '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
  '<type>whole</type></note>'

const style = (inner: string, extra = '') => `<measure-style${extra}>${inner}</measure-style>`
const multipleRest = (count: string, extra = '') =>
  style(`<multiple-rest${extra}>${count}</multiple-rest>`)

/** A part whose measures each carry a body, plus extra <attributes> content. */
function part(id: string, measures: readonly { attributes?: string; body: string }[]) {
  const written = measures
    .map((measure, index) => {
      const declared =
        (index === 0
          ? '<divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time>'
          : '') + (measure.attributes ?? '')
      return (
        `<measure number="${String(index + 1)}">` +
        (declared ? `<attributes>${declared}</attributes>` : '') +
        `${measure.body}</measure>`
      )
    })
    .join('')
  return `<part id="${id}">${written}</part>`
}

function convert(...parts: string[]) {
  return convertValid(`<score-partwise>${parts.join('')}</score-partwise>`)
}

const RESTING = [
  { attributes: multipleRest('3'), body: REST },
  { body: REST },
  { body: REST },
  { body: NOTE },
]

describe('a multi-measure rest', () => {
  test('converts one over three measures, keeping every measure', () => {
    const { mnx, warnings } = convert(part('P1', RESTING), part('P2', RESTING))

    const start = mnx.global.measures[0]?.id
    expect(start).toBeDefined()
    expect(mnx.scores).toEqual([{ name: 'Score', multimeasureRests: [{ start, duration: 3 }] }])
    // The spanned measures still exist, in the score and in every part.
    expect(mnx.global.measures).toHaveLength(4)
    expect(mnx.parts[0]?.measures).toHaveLength(4)
    expect(mnx.parts[1]?.measures).toHaveLength(4)
    expect(warnings).toEqual([])
  })

  test('writes no scores object when the source draws none', () => {
    const { mnx, warnings } = convert(part('P1', [{ body: NOTE }]))

    expect(mnx.scores).toBeUndefined()
    expect(warnings).toEqual([])
  })

  // Legal MusicXML: a single measure drawn in the multi-measure rest style.
  test('converts one spanning a single measure', () => {
    const { mnx, warnings } = convert(
      part('P1', [{ attributes: multipleRest('1'), body: REST }, { body: NOTE }]),
    )

    expect(mnx.scores?.[0]?.multimeasureRests).toEqual([
      { start: mnx.global.measures[0]?.id, duration: 1 },
    ])
    expect(warnings).toEqual([])
  })

  // MusicXML requires a positive integer.
  test.each([['0'], ['-2'], ['three']])('refuses a count of "%s"', (count) => {
    expect(() =>
      convert(part('P1', [{ attributes: multipleRest(count), body: REST }, { body: NOTE }])),
    ).toThrow(MusicXMLError)
  })

  test('converts the first count where staves state different ones', () => {
    const { mnx, warnings } = convert(
      part('P1', [
        {
          attributes: multipleRest('3', '') + '\n' + multipleRest('2', ''),
          body: REST,
        },
        { body: REST },
        { body: REST },
        { body: NOTE },
      ]),
    )

    expect(mnx.scores?.[0]?.multimeasureRests?.[0]?.duration).toBe(3)
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:multimeasure-rest'])
    expect(warnings[0]).toMatchObject({ element: 'multiple-rest', context: { line: 2 } })
  })

  test('does not report a count restated per staff', () => {
    const { warnings } = convert(
      part('P1', [
        {
          attributes:
            '<staves>2</staves>' +
            style('<multiple-rest>3</multiple-rest>', ' number="1"') +
            style('<multiple-rest>3</multiple-rest>', ' number="2"'),
          body: REST,
        },
        { body: REST },
        { body: REST },
        { body: NOTE },
      ]),
    )

    expect(warnings).toEqual([])
  })

  test('converts the first count where parts state different ones', () => {
    const { mnx, warnings } = convert(
      part('P1', RESTING),
      part('P2', [
        { attributes: multipleRest('2'), body: REST },
        { body: REST },
        { body: REST },
        { body: NOTE },
      ]),
    )

    expect(mnx.scores?.[0]?.multimeasureRests?.[0]?.duration).toBe(3)
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:cross-part-multimeasure-rest'])
    expect(warnings[0]?.element).toBe('multiple-rest')
  })

  // A part that states no count does not disagree. Only two parts that state
  // different counts do.
  test('does not report a part that states no count at all', () => {
    const { mnx, warnings } = convert(
      part('P1', RESTING),
      part('P2', [{ body: REST }, { body: REST }, { body: REST }, { body: NOTE }]),
    )

    expect(mnx.scores?.[0]?.multimeasureRests?.[0]?.duration).toBe(3)
    expect(warnings).toEqual([])
  })

  // The choice between the single thick bar and the stacked church-rest
  // symbols. MNX has no way to state it, so the rest is drawn the default way.
  test('reports a rest drawn with symbols, and converts it anyway', () => {
    const { mnx, warnings } = convert(
      part('P1', [
        { attributes: multipleRest('3', ' use-symbols="yes"'), body: REST },
        { body: REST },
        { body: REST },
        { body: NOTE },
      ]),
    )

    expect(mnx.scores?.[0]?.multimeasureRests?.[0]?.duration).toBe(3)
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:multiple-rest-symbols'])
  })

  // Saying use-symbols="no" asks for the default drawing, so nothing is lost.
  test('does not report use-symbols="no"', () => {
    const { warnings } = convert(
      part('P1', [
        { attributes: multipleRest('3', ' use-symbols="no"'), body: REST },
        { body: REST },
        { body: REST },
        { body: NOTE },
      ]),
    )

    expect(warnings).toEqual([])
  })

  test('cuts one that runs past the last measure to the measures left', () => {
    const { mnx, warnings } = convert(
      part('P1', [{ body: NOTE }, { attributes: multipleRest('4'), body: REST }, { body: REST }]),
    )

    expect(mnx.scores?.[0]?.multimeasureRests).toEqual([
      { start: mnx.global.measures[1]?.id, duration: 2 },
    ])
    expect(warnings.map((w) => [w.code, w.element, w.context.measure])).toEqual([
      ['inconsistent:multimeasure-rest', 'multiple-rest', 2],
    ])
  })

  test('drops one that starts inside an earlier one of the same part', () => {
    const { mnx, warnings } = convert(
      part('P1', [
        { attributes: multipleRest('3'), body: REST },
        { attributes: multipleRest('2'), body: REST },
        { body: REST },
        { body: NOTE },
      ]),
    )

    expect(mnx.scores?.[0]?.multimeasureRests).toEqual([
      { start: mnx.global.measures[0]?.id, duration: 3 },
    ])
    expect(warnings.map((w) => [w.code, w.element, w.context.measure])).toEqual([
      ['inconsistent:multimeasure-rest', 'multiple-rest', 2],
    ])
  })

  test('drops one over a measure where its own part sounds a note', () => {
    const { mnx, warnings } = convert(
      part('P1', [{ attributes: multipleRest('2'), body: REST }, { body: NOTE }]),
    )

    expect(mnx.scores).toBeUndefined()
    expect(warnings.map((w) => [w.code, w.element, w.context.measure])).toEqual([
      ['inconsistent:multimeasure-rest', 'multiple-rest', 1],
    ])
  })

  test('drops one that starts inside a rest of another part', () => {
    const { mnx, warnings } = convert(
      part('P1', [
        { attributes: multipleRest('2'), body: REST },
        { body: REST },
        { body: REST },
        { body: NOTE },
      ]),
      part('P2', [
        { body: REST },
        { attributes: multipleRest('2'), body: REST },
        { body: REST },
        { body: NOTE },
      ]),
    )

    expect(mnx.scores?.[0]?.multimeasureRests).toEqual([
      { start: mnx.global.measures[0]?.id, duration: 2 },
    ])
    expect(warnings.map((w) => [w.code, w.element, w.context.measure])).toEqual([
      ['unrepresentable:cross-part-multimeasure-rest', 'multiple-rest', 2],
    ])
    expect(warnings[0]?.message).toContain('starts inside one another part states from measure 1.')
  })

  test('drops one over a measure where another part sounds a note', () => {
    const { mnx, warnings } = convert(
      part('P1', [
        { attributes: multipleRest('2'), body: REST },
        { body: REST },
        { body: REST },
        { body: NOTE },
      ]),
      part('P2', [
        { body: NOTE },
        { attributes: multipleRest('2'), body: REST },
        { body: REST },
        { body: NOTE },
      ]),
    )

    // P1's rest covers P2's note in measure 1. P2's rest no longer starts
    // inside a rest, and P1 rests under it.
    expect(mnx.scores?.[0]?.multimeasureRests).toEqual([
      { start: mnx.global.measures[1]?.id, duration: 2 },
    ])
    expect(warnings.map((w) => [w.code, w.element, w.context.measure])).toEqual([
      ['unrepresentable:cross-part-multimeasure-rest', 'multiple-rest', 1],
    ])
  })

  test('keeps one that starts where the one before it ends', () => {
    const { mnx, warnings } = convert(
      part('P1', [
        { attributes: multipleRest('2'), body: REST },
        { body: REST },
        { attributes: multipleRest('2'), body: REST },
        { body: REST },
        { body: NOTE },
      ]),
      part('P2', [
        { body: REST },
        { body: REST },
        { attributes: multipleRest('2'), body: REST },
        { body: REST },
        { body: NOTE },
      ]),
    )

    expect(mnx.scores?.[0]?.multimeasureRests).toEqual([
      { start: mnx.global.measures[0]?.id, duration: 2 },
      { start: mnx.global.measures[2]?.id, duration: 2 },
    ])
    expect(warnings).toEqual([])
  })

  test('reports only the overlap of one that also runs past the last measure', () => {
    const { mnx, warnings } = convert(
      part('P1', [
        { attributes: multipleRest('3'), body: REST },
        { attributes: multipleRest('5'), body: REST },
        { body: REST },
        { body: NOTE },
      ]),
    )

    expect(mnx.scores?.[0]?.multimeasureRests).toEqual([
      { start: mnx.global.measures[0]?.id, duration: 3 },
    ])
    expect(warnings.map((w) => w.message)).toEqual([
      'This multi-measure rest starts inside the one from measure 1, and is not converted.',
    ])
  })

  test('drops one over a grace note of another part', () => {
    const grace =
      '<note><grace/><pitch><step>D</step><octave>4</octave></pitch><type>eighth</type></note>'
    const { mnx, warnings } = convert(
      part('P1', [{ attributes: multipleRest('2'), body: REST }, { body: REST }]),
      part('P2', [
        { body: REST },
        { body: grace + '<note><rest/><duration>4</duration><type>whole</type></note>' },
      ]),
    )

    expect(mnx.scores).toBeUndefined()
    expect(warnings.map((w) => [w.code, w.context.part, w.context.measure])).toEqual([
      ['unrepresentable:cross-part-multimeasure-rest', 'P1', 1],
    ])
  })

  test('converts the next span where the first spans a note of another part', () => {
    const { mnx, warnings } = convert(
      part('P1', [
        { attributes: multipleRest('3'), body: REST },
        { body: REST },
        { body: REST },
        { body: NOTE },
      ]),
      part('P2', [
        { attributes: multipleRest('2'), body: REST },
        { body: REST },
        { body: NOTE },
        { body: NOTE },
      ]),
    )

    expect(mnx.scores?.[0]?.multimeasureRests).toEqual([
      { start: mnx.global.measures[0]?.id, duration: 2 },
    ])
    expect(warnings.map((w) => [w.code, w.context.part])).toEqual([
      ['unrepresentable:cross-part-multimeasure-rest', 'P1'],
    ])
  })

  test('reports each part whose span is dropped', () => {
    const resting = part('P1', [
      { attributes: multipleRest('3'), body: REST },
      { body: REST },
      { body: REST },
      { body: NOTE },
    ])
    const { mnx, warnings } = convert(
      resting,
      part('P2', [
        { attributes: multipleRest('2'), body: REST },
        { body: REST },
        { body: NOTE },
        { body: NOTE },
      ]),
      resting.replace('id="P1"', 'id="P3"'),
    )

    expect(mnx.scores?.[0]?.multimeasureRests).toEqual([
      { start: mnx.global.measures[0]?.id, duration: 2 },
    ])
    expect(warnings.map((w) => [w.code, w.context.part])).toEqual([
      ['unrepresentable:cross-part-multimeasure-rest', 'P1'],
      ['unrepresentable:cross-part-multimeasure-rest', 'P3'],
    ])
  })

  test('does not report the cut of one dropped for a note of another part', () => {
    const { mnx, warnings } = convert(
      part('P1', [
        { attributes: multipleRest('5'), body: REST },
        { body: REST },
        { body: REST },
        { body: REST },
      ]),
      part('P2', [{ body: REST }, { body: REST }, { body: REST }, { body: NOTE }]),
    )

    expect(mnx.scores).toBeUndefined()
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:cross-part-multimeasure-rest'])
  })

  test('cuts the rest of each part that states one past the last measure', () => {
    const { mnx, warnings } = convert(
      part('P1', [{ attributes: multipleRest('5'), body: REST }, { body: REST }]),
      part('P2', [{ attributes: multipleRest('6'), body: REST }, { body: REST }]),
    )

    expect(mnx.scores?.[0]?.multimeasureRests).toEqual([
      { start: mnx.global.measures[0]?.id, duration: 2 },
    ])
    expect(warnings.map((w) => [w.code, w.context.part])).toEqual([
      ['inconsistent:multimeasure-rest', 'P1'],
      ['inconsistent:multimeasure-rest', 'P2'],
    ])
  })

  test('drops one over a measure where one voice of another part sounds a note', () => {
    const { mnx, warnings } = convert(
      part('P1', [{ attributes: multipleRest('2'), body: REST }, { body: REST }]),
      part('P2', [
        { body: REST },
        {
          body:
            NOTE.replace('</note>', '<voice>1</voice></note>') +
            '<backup><duration>4</duration></backup>' +
            '<note><rest measure="yes"/><duration>4</duration><voice>2</voice></note>',
        },
      ]),
    )

    expect(mnx.scores).toBeUndefined()
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:cross-part-multimeasure-rest'])
  })

  test('keeps one over a measure where another part skips time and rests', () => {
    const { mnx, warnings } = convert(
      part('P1', [{ attributes: multipleRest('2'), body: REST }, { body: REST }]),
      part('P2', [
        { body: REST },
        {
          body:
            '<forward><duration>2</duration></forward>' +
            '<note><rest/><duration>2</duration><type>half</type></note>',
        },
      ]),
    )

    expect(mnx.scores?.[0]?.multimeasureRests).toEqual([
      { start: mnx.global.measures[0]?.id, duration: 2 },
    ])
    expect(warnings).toEqual([])
  })

  test('keeps reporting the other measure-style children', () => {
    const { mnx, warnings } = convert(
      part('P1', [
        { attributes: style('<slash type="start" use-stems="no"/>'), body: NOTE },
        { attributes: style('<beat-repeat type="start"/>'), body: NOTE },
      ]),
    )

    expect(mnx.scores).toBeUndefined()
    expect(warnings.map((w) => [w.code, w.element])).toEqual([
      ['unrepresentable:element', 'slash'],
      ['unrepresentable:element', 'beat-repeat'],
    ])
  })
})
