// A D.C. or D.S. is settled once the whole score is read: the first Fine or
// to-coda jump met on the way back through says whether it is al Fine or al
// Coda.

import { readFailure, readValid } from '../../../tests/support/read.js'
import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { WarningCollector } from '../shared/collector.js'
import type { ConversionWarning } from '../../warnings.js'

const NOTE =
  '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
  '<type>quarter</type></note>'

const SEGNO = '<direction><direction-type><segno/></direction-type></direction>'
const CODA = '<direction><direction-type><coda/></direction-type></direction>'
const FINE = '<sound fine="yes"/>'
const TO_CODA = '<sound tocoda="coda"/>'
const DA_CAPO = '<sound dacapo="yes"/>'
const DAL_SEGNO = '<sound dalsegno="segno"/>'

function score(...bodies: string[]): string {
  const measures = bodies
    .map(
      (body, index) =>
        `<measure number="${String(index + 1)}">` +
        (index === 0 ? '<attributes><divisions>4</divisions></attributes>' : '') +
        `${body}</measure>`,
    )
    .join('')
  return `<score-partwise><part id="P1">${measures}</part></score-partwise>`
}

function jumps(...bodies: string[]) {
  const warnings = new WarningCollector()
  const { globalMeasures } = readValid(score(...bodies), warnings)
  return {
    types: globalMeasures.map((measure) => measure.jump?.type),
    warnings: warnings.list(),
  }
}

describe('a D.C.', () => {
  test('is a plain D.C. where the score has no Fine and no to-coda jump', () => {
    expect(jumps(NOTE, NOTE + DA_CAPO).types).toEqual([undefined, 'dc'])
  })

  test('is a D.C. al Fine where the score has a Fine', () => {
    const { types, warnings } = jumps(NOTE + FINE, NOTE + DA_CAPO)

    expect(types).toEqual([undefined, 'dcAlFine'])
    expect(warnings).toEqual([])
  })

  test('is a D.C. al Coda where the score has a to-coda jump', () => {
    const { types, warnings } = jumps(NOTE + TO_CODA, NOTE + DA_CAPO, CODA + NOTE)

    expect(types).toEqual(['toCoda', 'dcAlCoda', undefined])
    expect(warnings).toEqual([])
  })
})

describe('a D.S.', () => {
  test('is a D.S. al Coda where a to-coda jump follows the segno', () => {
    const { types, warnings } = jumps(SEGNO + NOTE + TO_CODA, NOTE + DAL_SEGNO, CODA + NOTE)

    expect(types).toEqual(['toCoda', 'dsAlCoda', undefined])
    expect(warnings).toEqual([])
  })

  // Replay from the segno never reaches a to-coda jump written before it.
  test('stays a plain D.S. where the to-coda jump stands before the segno', () => {
    const { types } = jumps(NOTE + TO_CODA, SEGNO + NOTE, NOTE + DAL_SEGNO, CODA + NOTE)

    expect(types).toEqual(['toCoda', undefined, 'segno', undefined])
  })

  // Replay starts at the segno, not at the start of its measure.
  test('ignores a to-coda jump earlier in the measure than the segno', () => {
    const { types } = jumps(NOTE + TO_CODA + NOTE + SEGNO + NOTE, NOTE + DAL_SEGNO, CODA + NOTE)

    expect(types).toEqual(['toCoda', 'segno', undefined])
  })

  test('ignores a Fine earlier in the measure than a segno on its closing barline', () => {
    const { types } = jumps(
      NOTE + FINE + NOTE + '<barline location="right"><segno/></barline>',
      NOTE + DAL_SEGNO,
    )

    expect(types).toEqual([undefined, 'segno'])
  })

  // Only the segno's own measure is cut at the segno.
  test('takes a Fine in a later measure at an earlier point than the segno', () => {
    expect(jumps(NOTE + NOTE + SEGNO + NOTE, NOTE + FINE, NOTE + DAL_SEGNO).types).toEqual([
      undefined,
      undefined,
      'dsAlFine',
    ])
  })

  // Replay from the segno never reaches a Fine written before it.
  test('stays a plain D.S. where the Fine stands before the segno', () => {
    expect(jumps(NOTE + FINE, SEGNO + NOTE, NOTE + DAL_SEGNO).types).toEqual([
      undefined,
      undefined,
      'segno',
    ])
  })

  test('takes a Fine at the same point as the segno', () => {
    expect(jumps(NOTE + SEGNO + FINE + NOTE, NOTE + DAL_SEGNO).types).toEqual([
      undefined,
      'dsAlFine',
    ])
  })
})

// <sound segno> and <sound coda> with no sign beside them mark a destination
// for playback only. MNX's segno and coda are drawn signs, so a jump that goes
// to one is not converted.
describe('a jump to a sign the score does not draw', () => {
  const undrawn = (warnings: readonly ConversionWarning[]) =>
    warnings
      .filter((w) => w.code === 'unrepresentable:undrawn-destination')
      .map((w) => [w.message, w.element, w.attribute, w.context.measure])

  test('does not convert a D.S. to a segno marked only for playback', () => {
    const { types, warnings } = jumps('<sound segno="a"/>' + NOTE, NOTE + '<sound dalsegno="a"/>')

    expect(types).toEqual([undefined, undefined])
    expect(undrawn(warnings)).toEqual([
      [
        'This dal segno jump returns to a segno the score marks only for playback, with ' +
          '<sound segno>, and does not draw. MNX states a segno only as a drawn sign, so ' +
          'the jump is not converted.',
        'sound',
        'dalsegno',
        2,
      ],
    ])
  })

  test('does not convert a D.S. to an undrawn segno in a direction', () => {
    const { types, warnings } = jumps(
      '<direction><direction-type><words>here</words></direction-type>' +
        '<sound segno="a"/></direction>' +
        NOTE,
      NOTE + '<sound dalsegno="a"/>',
    )

    expect(types).toEqual([undefined, undefined])
    expect(undrawn(warnings).map((w) => w[3])).toEqual([2])
  })

  // The score draws one segno, so the D.S. returns to it.
  test('returns a D.S. naming an undrawn segno to the one drawn', () => {
    const { types, warnings } = jumps(
      '<direction><direction-type><segno/></direction-type><sound segno="b"/></direction>' + NOTE,
      '<sound segno="a"/>' + NOTE,
      NOTE + '<sound dalsegno="a"/>',
    )

    expect(types).toEqual([undefined, undefined, 'segno'])
    expect(undrawn(warnings)).toEqual([])
  })

  test('returns a D.S. naming no sign to the one segno drawn', () => {
    const { types, warnings } = jumps(
      SEGNO + NOTE,
      '<sound segno="a"/>' + NOTE,
      NOTE + '<sound dalsegno=""/>',
    )

    expect(types).toEqual([undefined, undefined, 'segno'])
    expect(undrawn(warnings)).toEqual([])
  })

  // Another part draws the sign at that measure.
  test('converts a D.S. to a segno another part draws', () => {
    const warnings = new WarningCollector()
    const part = (id: string, first: string) =>
      `<part id="${id}"><measure number="1"><attributes><divisions>4</divisions></attributes>` +
      `${first}${NOTE}</measure><measure number="2">${NOTE}<sound dalsegno="a"/></measure></part>`
    const { globalMeasures } = readValid(
      '<score-partwise>' +
        part('P1', '<sound segno="a"/>') +
        part(
          'P2',
          '<direction><direction-type><segno/></direction-type><sound segno="a"/></direction>',
        ) +
        '</score-partwise>',
      warnings,
    )

    expect(globalMeasures.map((measure) => measure.jump?.type)).toEqual([undefined, 'segno'])
    expect(undrawn(warnings.list())).toEqual([])
  })

  test('does not convert a to-coda jump to a coda marked only for playback', () => {
    const { types, warnings } = jumps(
      NOTE + '<sound tocoda="c"/>',
      NOTE + DA_CAPO,
      '<sound coda="c"/>' + NOTE,
    )

    expect(types).toEqual([undefined, 'dc', undefined])
    expect(undrawn(warnings)).toEqual([
      [
        'This to-coda jump goes on to a coda the score marks only for playback, with ' +
          '<sound coda>, and does not draw. MNX states a coda only as a drawn sign, so ' +
          'the jump is not converted.',
        'sound',
        'tocoda',
        1,
      ],
    ])
  })

  test('does not convert a D.S. to a segno marked only for playback, whatever it names', () => {
    const { types, warnings } = jumps('<sound segno="S"/>' + NOTE, NOTE + '<sound dalsegno="T"/>')

    expect(types).toEqual([undefined, undefined])
    expect(undrawn(warnings).map((w) => w[3])).toEqual([2])
  })

  test('does not convert a D.S. to one of several segnos marked only for playback', () => {
    const { types, warnings } = jumps(
      '<sound segno="a"/>' + NOTE,
      '<sound segno="c"/>' + NOTE,
      NOTE + '<sound dalsegno="a"/>',
    )

    expect(types).toEqual([undefined, undefined, undefined])
    expect(undrawn(warnings).map((w) => w[3])).toEqual([3])
  })

  // A segno marked for playback counts only where the score draws none.
  test('returns a D.S. to the one segno drawn, past a segno marked for playback', () => {
    const { types, warnings } = jumps(
      NOTE,
      SEGNO + NOTE,
      '<direction><direction-type><words>here</words></direction-type>' +
        '<sound segno="segno"/></direction>' +
        NOTE,
      NOTE + '<sound dalsegno="segno"/>',
    )

    expect(types).toEqual([undefined, undefined, undefined, 'segno'])
    expect(undrawn(warnings)).toEqual([])
  })

  test('takes a to-coda jump marking a coda beside it to the one coda drawn', () => {
    const { types, warnings } = jumps(
      NOTE,
      NOTE + '<sound tocoda="coda" coda="coda"/>',
      NOTE + DA_CAPO,
      CODA + NOTE,
    )

    expect(types).toEqual([undefined, 'toCoda', 'dcAlCoda', undefined])
    expect(undrawn(warnings)).toEqual([])
  })

  test('does not convert a D.S. to a segno one part of several marks for playback', () => {
    const warnings = new WarningCollector()
    const part = (id: string, mark: string) =>
      `<part id="${id}"><measure number="1"><attributes><divisions>4</divisions></attributes>` +
      `${mark}${NOTE}</measure><measure number="2">${NOTE}<sound dalsegno="a"/></measure></part>`
    const { globalMeasures } = readValid(
      `<score-partwise>${part('P1', '')}${part('P2', '<sound segno="a"/>')}</score-partwise>`,
      warnings,
    )

    expect(globalMeasures.map((measure) => measure.jump?.type)).toEqual([undefined, undefined])
    expect(undrawn(warnings.list()).map((w) => w[3])).toEqual([2])
  })

  // A coda marked for playback is no segno.
  test('refuses a D.S. where the score marks only a coda for playback', () => {
    expect(readFailure(score('<sound coda="c"/>' + NOTE, NOTE + DAL_SEGNO)).detail).toContain(
      'draws no segno',
    )
  })

  // The dropped to-coda jump does not end the replay, so the Fine after it does.
  test('makes a D.S. al Fine where it meets only a to-coda jump not converted', () => {
    const { types, warnings } = jumps(
      SEGNO + NOTE + '<sound tocoda="c"/>',
      NOTE + FINE,
      NOTE + DAL_SEGNO,
      '<sound coda="c"/>' + NOTE,
    )

    expect(types).toEqual([undefined, undefined, 'dsAlFine', undefined])
    expect(undrawn(warnings).map((w) => w[3])).toEqual([1])
  })

  test('writes the score without the jump onto schema-valid MNX', () => {
    const { mnx } = convertValid(score('<sound segno="a"/>' + NOTE, NOTE + '<sound dalsegno="a"/>'))

    expect(mnx.global.measures.map((measure) => measure.jump)).toEqual([undefined, undefined])
  })
})

// MNX states a jump to a segno, a coda or a Fine only in a score with exactly
// one of it.
describe('a jump in a score without exactly one sign for it', () => {
  const segno = (name: string) =>
    `<direction><direction-type><segno/></direction-type><sound segno="${name}"/></direction>`
  const coda = (name: string) =>
    `<direction><direction-type><coda/></direction-type><sound coda="${name}"/></direction>`

  test.each([
    [
      'a D.S. where the score draws no segno',
      [NOTE, NOTE + '\n' + DAL_SEGNO],
      'The score has a dal segno jump and draws no segno. MNX requires exactly one segno ' +
        'in a score with a dal segno jump.',
      ['score-partwise', 'measure 2'],
    ],
    [
      'a D.S. where the score draws two segnos',
      [segno('a') + NOTE, segno('b') + NOTE, NOTE + '\n' + '<sound dalsegno="a"/>'],
      'The score has a dal segno jump and draws 2 segnos. MNX requires exactly one segno ' +
        'in a score with a dal segno jump.',
      ['score-partwise', 'measure 3'],
    ],
    [
      'a to-coda jump where the score draws no coda',
      [NOTE + '\n' + TO_CODA, NOTE + DA_CAPO],
      'The score has a to-coda jump and draws no coda. MNX requires exactly one coda ' +
        'in a score with a to-coda jump.',
      ['score-partwise', 'measure 1'],
    ],
    [
      'a to-coda jump where the score draws two codas',
      [NOTE + '\n' + TO_CODA, NOTE + DA_CAPO, coda('coda') + NOTE, coda('coda') + NOTE],
      'The score has a to-coda jump and draws 2 codas. MNX requires exactly one coda ' +
        'in a score with a to-coda jump.',
      ['score-partwise', 'measure 1'],
    ],
    [
      'an al Fine jump where the score has two Fines',
      [NOTE + FINE, NOTE + '\n' + DA_CAPO, NOTE + FINE],
      'The score has an al Fine jump and 2 Fines. MNX requires exactly one Fine in a score ' +
        'with an al Fine jump.',
      ['score-partwise', 'measure 2'],
    ],
  ])('refuses %s', (_, bodies, detail, path) => {
    const error = readFailure(score(...bodies))

    expect(error.detail).toBe(detail)
    expect(error.path).toEqual(path)
    expect(error.line).toBe(2)
  })

  test('names the measure of the jump as the source numbers it', () => {
    const source = score(NOTE, NOTE + DAL_SEGNO).replace(
      '<measure number="2">',
      '<measure number="7">',
    )

    expect(readFailure(source).path).toEqual(['score-partwise', 'measure 7'])
  })

  test('keeps every segno and coda where no jump goes to them', () => {
    const { mnx, warnings } = convertValid(
      score(segno('a') + NOTE, segno('b') + NOTE, coda('c') + NOTE, coda('d') + NOTE + DA_CAPO),
    )

    expect(
      mnx.global.measures.map((measure) => [
        measure.segno !== undefined,
        measure.coda !== undefined,
      ]),
    ).toEqual([
      [true, false],
      [true, false],
      [false, true],
      [false, true],
    ])
    expect(mnx.global.measures[3]?.jump?.type).toBe('dc')
    expect(warnings.map((w) => w.code)).not.toContain('unrepresentable:element')
  })

  test('keeps every Fine where no jump is al Fine', () => {
    const { types } = jumps(NOTE + TO_CODA, NOTE + FINE, NOTE + FINE, NOTE + DA_CAPO, CODA + NOTE)

    expect(types).toEqual(['toCoda', undefined, undefined, 'dcAlCoda', undefined])
  })

  test('goes to the only coda whatever it is named', () => {
    const { types, warnings } = jumps(
      NOTE + '<sound tocoda="x"/>',
      NOTE + DA_CAPO,
      coda('a') + NOTE,
    )

    expect(types).toEqual(['toCoda', 'dcAlCoda', undefined])
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:attribute'])
  })

  test('says nothing where a coda is drawn on a barline', () => {
    const { warnings } = jumps(NOTE + TO_CODA, '<barline location="left"><coda/></barline>' + NOTE)

    expect(warnings).toEqual([])
  })
})

// A segno or a coda at the point of a jump is how a source draws the jump:
// "D.S." beside a segno, "To Coda" or "al Coda" beside a coda. It is not a
// sign the jump goes to.
describe('a sign drawn at the point of a jump', () => {
  const drawn = (sign: string, sound: string) =>
    `<direction><direction-type><${sign}/></direction-type>${sound}</direction>`
  const TO_CODA_WORDS =
    '<direction><direction-type><words>To Coda</words></direction-type>' + TO_CODA + '</direction>'

  function signs(source: string) {
    const warnings = new WarningCollector()
    const { globalMeasures } = readValid(source, warnings)
    return {
      types: globalMeasures.map((measure) => measure.jump?.type),
      segnos: globalMeasures.map((measure) => measure.segno !== undefined),
      codas: globalMeasures.map((measure) => measure.coda !== undefined),
      warnings: warnings.list().map((w) => w.element),
    }
  }

  test.each([
    ['in a direction before the <sound tocoda>', CODA + TO_CODA, []],
    ['in a direction after the <sound tocoda>', TO_CODA + CODA, []],
    ['apart from the direction that holds the <sound tocoda>', CODA + TO_CODA_WORDS, ['words']],
    ['on the barline the <sound tocoda> stands at', TO_CODA + '<barline><coda/></barline>', []],
  ])('takes a coda %s as the to-coda jump', (_, marks, losses) => {
    const result = signs(score(NOTE + marks, NOTE + DA_CAPO, CODA + NOTE))

    expect(result.types).toEqual(['toCoda', 'dcAlCoda', undefined])
    expect(result.codas).toEqual([false, false, true])
    expect(result.warnings).toEqual(losses)
  })

  test('takes a segno in the direction of a D.S. as the D.S.', () => {
    const result = signs(score(SEGNO + NOTE, NOTE + drawn('segno', DAL_SEGNO)))

    expect(result.types).toEqual([undefined, 'segno'])
    expect(result.segnos).toEqual([true, false])
    expect(result.warnings).toEqual([])
  })

  test.each([
    ['D.C.', NOTE + TO_CODA, DA_CAPO, 'dcAlCoda'],
    ['D.S.', SEGNO + NOTE + TO_CODA, DAL_SEGNO, 'dsAlCoda'],
  ])('takes a coda in the direction of a %s as al Coda', (_, opening, sound, type) => {
    const result = signs(score(opening, NOTE + drawn('coda', sound), CODA + NOTE))

    expect(result.types).toEqual(['toCoda', type, undefined])
    expect(result.codas).toEqual([false, false, true])
    expect(result.warnings).toEqual([])
  })

  // Without a to-coda jump, nothing is al Coda, and a coda goes nowhere.
  test.each([
    ['D.C.', DA_CAPO, 'dc'],
    ['D.S.', DAL_SEGNO, 'segno'],
  ])('keeps a coda in the direction of a %s in a score with no to-coda jump', (_, sound, type) => {
    const result = signs(score(SEGNO + NOTE, NOTE + drawn('coda', sound)))

    expect(result.types).toEqual([undefined, type])
    expect(result.codas).toEqual([false, true])
  })

  test('keeps a segno in the direction of a D.C.', () => {
    const result = signs(score(NOTE + drawn('segno', DA_CAPO)))

    expect(result.types).toEqual(['dc'])
    expect(result.segnos).toEqual([true])
  })

  // MNX states one sign of each kind per measure. The jump's drawing is not
  // a second one.
  test.each([
    ['segno', SEGNO + NOTE + drawn('segno', DAL_SEGNO), ['segno'], 'segno'],
    ['coda', CODA + NOTE + CODA + TO_CODA, ['toCoda'], 'coda'],
  ] as const)(
    'keeps a %s at the start of the jump’s measure without a report',
    (_, body, types, kind) => {
      const warnings = new WarningCollector()
      const { globalMeasures } = readValid(score(body), warnings)

      expect(globalMeasures.map((measure) => measure.jump?.type)).toEqual(types)
      expect(globalMeasures[0]?.[kind]?.location).toEqual({ num: 0, den: 1 })
      expect(warnings.list()).toEqual([])
    },
  )

  // A coda before the coda section can share the point of the D.C. or D.S.
  // that leads there.
  test.each([
    ['D.C.', '', DA_CAPO, 'dcAlCoda'],
    ['D.S.', SEGNO, DAL_SEGNO, 'dsAlCoda'],
  ])('takes the only coda at the point of a %s as the coda', (_, segno, sound, type) => {
    const result = signs(
      score(segno + NOTE + TO_CODA, NOTE + sound + '<barline><coda/></barline>', NOTE),
    )

    expect(result.types).toEqual(['toCoda', type, undefined])
    expect(result.codas).toEqual([false, true, false])
    expect(result.warnings).toEqual([])
  })

  test('reports a coda at the point of a D.S. that meets no to-coda jump', () => {
    const warnings = new WarningCollector()
    const { globalMeasures } = readValid(
      score(NOTE + TO_CODA, SEGNO + NOTE, NOTE + drawn('coda', DAL_SEGNO), CODA + NOTE),
      warnings,
    )

    expect(globalMeasures.map((measure) => measure.jump?.type)).toEqual([
      'toCoda',
      undefined,
      'segno',
      undefined,
    ])
    expect(globalMeasures.map((measure) => measure.coda !== undefined)).toEqual([
      false,
      false,
      false,
      true,
    ])
    expect(warnings.list().map((w) => [w.code, w.element, w.context.measure])).toEqual([
      ['unrepresentable:element', 'coda', 3],
    ])
  })

  // The jump is not converted, so nothing else draws the sign.
  test.each([
    [
      'segno beside a D.S.',
      [NOTE + '<sound segno="s"/>', NOTE + drawn('segno', DAL_SEGNO)],
      'segno',
      ['unrepresentable:attribute', 'unrepresentable:undrawn-destination'],
    ],
    [
      'coda beside a to-coda jump',
      [NOTE + CODA + TO_CODA, NOTE + '<sound coda="coda"/>'],
      'coda',
      ['unrepresentable:undrawn-destination', 'unrepresentable:attribute'],
    ],
  ] as const)('keeps a %s to a sign marked only for playback', (_, bodies, kind, codes) => {
    const warnings = new WarningCollector()
    const { globalMeasures } = readValid(score(...bodies), warnings)

    expect(globalMeasures.map((measure) => measure.jump?.type)).toEqual([undefined, undefined])
    expect(globalMeasures.map((measure) => measure[kind] !== undefined)).toEqual(
      kind === 'segno' ? [false, true] : [true, false],
    )
    expect(warnings.list().map((w) => w.code)).toEqual(codes)
  })

  // MNX states one jump per measure, so the second is reported, and its
  // drawing goes with it.
  test.each([
    [
      'a second to-coda jump',
      [NOTE + drawn('coda', TO_CODA) + NOTE + '\n' + drawn('coda', TO_CODA), NOTE + DA_CAPO, CODA],
      ['toCoda', 'dcAlCoda', undefined],
      [false, false, true],
    ],
    [
      'a to-coda jump after a D.S.',
      [SEGNO + NOTE, DAL_SEGNO + NOTE + '\n' + drawn('coda', TO_CODA)],
      [undefined, 'segno'],
      [false, false],
    ],
  ])('drops the coda drawn by %s the measure cannot hold', (_, bodies, types, codas) => {
    const result = signs(score(...bodies))

    expect(result.types).toEqual(types)
    expect(result.codas).toEqual(codas)
    expect(result.warnings).toEqual(['sound'])
  })

  test('keeps a segno beside a D.S. that is not converted in a score with a to-coda jump', () => {
    const warnings = new WarningCollector()
    const { globalMeasures } = readValid(
      score(
        NOTE + '<sound segno="s"/>' + TO_CODA,
        NOTE + drawn('segno', DAL_SEGNO),
        NOTE + DA_CAPO,
        CODA + NOTE,
      ),
      warnings,
    )

    expect(globalMeasures.map((measure) => measure.jump?.type)).toEqual([
      'toCoda',
      undefined,
      'dcAlCoda',
      undefined,
    ])
    expect(globalMeasures.map((measure) => measure.segno !== undefined)).toEqual([
      false,
      true,
      false,
      false,
    ])
    expect(warnings.list().map((w) => w.code)).toEqual([
      'unrepresentable:attribute',
      'unrepresentable:undrawn-destination',
    ])
  })

  test('counts a coda at another point of the to-coda jump’s measure', () => {
    const error = readFailure(score(CODA + NOTE + TO_CODA, NOTE + DA_CAPO, CODA + NOTE))

    expect(error.detail).toContain('draws 2 codas')
  })

  // Each part restates the score's marks, one with the <sound> and one
  // without.
  test.each([
    ['P1', 'P2'],
    ['P2', 'P1'],
  ])('takes the coda %s draws with no jump as the to-coda jump %s states', (_, sounding) => {
    const part = (id: string) =>
      `<part id="${id}">` +
      `<measure number="1"><attributes><divisions>4</divisions></attributes>${NOTE}` +
      (id === sounding ? drawn('coda', TO_CODA) : CODA) +
      '</measure>' +
      `<measure number="2">${NOTE}${id === sounding ? DA_CAPO : ''}</measure>` +
      `<measure number="3">${CODA}${NOTE}</measure></part>`
    const result = signs(`<score-partwise>${part('P1')}${part('P2')}</score-partwise>`)

    expect(result.types).toEqual(['toCoda', 'dcAlCoda', undefined])
    expect(result.codas).toEqual([false, false, true])
    expect(result.warnings).toEqual([])
  })

  describe('that another part draws otherwise', () => {
    const drawnAs = (sign: string, sound = '') =>
      `<direction><direction-type><${sign}/></direction-type>${sound}</direction>`
    const convert = (...parts: string[][]) => {
      const { mnx, warnings } = convertValid(
        '<score-partwise>' +
          parts
            .map((bodies, part) => {
              const measures = bodies.map(
                (body, at) =>
                  `<measure number="${String(at + 1)}">` +
                  (at === 0 ? '<attributes><divisions>4</divisions></attributes>' : '') +
                  `${body}</measure>`,
              )
              return `<part id="P${String(part + 1)}">${measures.join('')}</part>`
            })
            .join('') +
          '</score-partwise>',
      )
      const { measures } = mnx.global
      return {
        segnos: measures.map(({ segno }) => segno && (segno.glyph ?? 'plain')),
        codas: measures.map(({ coda }) => coda && (coda.glyph ?? 'plain')),
        warnings: warnings.map(({ code, message, context: { part, measure } }) => [
          code,
          message,
          part,
          measure,
        ]),
      }
    }
    const NEITHER =
      'The first stated is at the point of a jump and is not converted, so neither is this one.'

    test('reports that neither coda beside an al Coda is converted', () => {
      const { codas, warnings } = convert(
        [NOTE + TO_CODA, NOTE + drawnAs('coda', DA_CAPO), CODA + NOTE],
        [NOTE, NOTE + drawnAs('coda smufl="codaSquare"'), NOTE],
        [NOTE, NOTE + CODA, CODA + NOTE],
      )

      expect(codas).toEqual([undefined, undefined, 'plain'])
      expect(warnings).toEqual([
        [
          'unrepresentable:cross-part-mark',
          `The parts of this score state different codas on this measure. ${NEITHER}`,
          'P2',
          2,
        ],
      ])
    })

    test('reports that neither segno beside a D.S. is converted', () => {
      const { segnos, warnings } = convert(
        [SEGNO + NOTE, NOTE + drawnAs('segno', DAL_SEGNO)],
        [NOTE, NOTE + drawnAs('segno color="#FF0000"')],
      )

      expect(segnos).toEqual(['plain', undefined])
      expect(warnings).toEqual([
        [
          'unrepresentable:cross-part-segno',
          `The parts of this score state different segnos on this measure. ${NEITHER}`,
          'P2',
          2,
        ],
      ])
    })

    test('reports each part that differs from the coda converted', () => {
      const square = [NOTE, drawnAs('coda smufl="codaSquare"') + NOTE]
      const { codas, warnings } = convert([NOTE, CODA + NOTE], square, square)

      expect(codas).toEqual([undefined, 'plain'])
      expect(warnings).toEqual(
        ['P2', 'P3'].map((part) => [
          'unrepresentable:cross-part-mark',
          `The parts of this score state different codas on this measure, and MNX ` +
            'states one there. The first stated is the one converted.',
          part,
          2,
        ]),
      )
    })
  })

  test('writes one coda to schema-valid MNX', () => {
    const { mnx } = convertValid(score(NOTE + CODA + TO_CODA, NOTE + DA_CAPO, CODA + NOTE))

    expect(mnx.global.measures.map((measure) => measure.coda !== undefined)).toEqual([
      false,
      false,
      true,
    ])
  })
})

test('a refused jump in a measure with no number is named by its position', () => {
  const { path } = readFailure(score(NOTE, NOTE + DAL_SEGNO).replaceAll(/ number="\d"/g, ''))

  expect(path).toEqual(['score-partwise', 'measure 2'])
})

// The end of a measure and the start of the next are one point where the music runs
// on from one to the other.
describe('a sign on both sides of a barline', () => {
  const right = (inner: string) => `<barline location="right">${inner}</barline>`
  const left = (inner: string) => `<barline location="left">${inner}</barline>`
  const drawnAs = (sign: string) =>
    `<direction><direction-type><${sign}/></direction-type></direction>`
  const source = (...parts: string[][]) =>
    '<score-partwise>' +
    parts
      .map((bodies, part) => {
        const measures = bodies.map(
          (body, at) =>
            `<measure number="${String(at + 1)}">` +
            (at === 0 ? '<attributes><divisions>4</divisions></attributes>' : '') +
            `${body}</measure>`,
        )
        return `<part id="P${String(part + 1)}">${measures.join('')}</part>`
      })
      .join('') +
    '</score-partwise>'
  const convert = (...parts: string[][]) => {
    const { mnx, warnings } = convertValid(source(...parts))
    const { measures } = mnx.global
    return {
      types: measures.map(({ jump }) => jump?.type),
      segnos: measures.map(({ segno }) => segno),
      codas: measures.map(({ coda }) => coda),
      warnings: warnings.map(({ code, message, context: { part, measure } }) => ({
        code,
        message,
        part,
        measure,
      })),
    }
  }
  const START = { location: { fraction: [0, 1] } }
  const worded = (words: string) =>
    `<direction><direction-type><words>${words}</words></direction-type>` +
    '<direction-type><segno/></direction-type></direction>'

  test.each<[string, ...string[][]]>([
    [
      'another part',
      [NOTE, SEGNO + NOTE, NOTE + DAL_SEGNO],
      [NOTE + right('<segno/>'), NOTE, NOTE],
    ],
    [
      'a later part',
      [NOTE + right('<segno/>'), NOTE, NOTE + DAL_SEGNO],
      [NOTE, SEGNO + NOTE, NOTE],
    ],
    ['the same part', [NOTE + right('<segno/>'), SEGNO + NOTE, NOTE + DAL_SEGNO]],
    ['a left barline', [NOTE + right('<segno/>'), left('<segno/>') + NOTE, NOTE + DAL_SEGNO]],
    ['a second direction', [NOTE + SEGNO, SEGNO + NOTE, NOTE + DAL_SEGNO]],
  ])('is one segno where %s draws it again', (_, ...parts) => {
    const { types, segnos, warnings } = convert(...parts)

    expect(types).toEqual([undefined, undefined, 'segno'])
    expect(segnos).toEqual([undefined, START, undefined])
    expect(warnings).toEqual([])
  })

  test('is one coda for a to-coda jump', () => {
    const { types, codas, warnings } = convert([
      NOTE + TO_CODA,
      NOTE + DA_CAPO,
      NOTE + right('<coda/>'),
      CODA + NOTE,
    ])

    expect(types).toEqual(['toCoda', 'dcAlCoda', undefined, undefined])
    expect(codas).toEqual([undefined, undefined, undefined, START])
    expect(warnings).toEqual([])
  })

  test('is written once in a score with no jump', () => {
    const { segnos, codas } = convert([NOTE + SEGNO + CODA, SEGNO + CODA + NOTE])

    expect(segnos).toEqual([undefined, START])
    expect(codas).toEqual([undefined, START])
  })

  // A jump at the start of the next measure is at the same point, so the sign draws it.
  test('is the drawing of a jump at the start of the next measure', () => {
    const { types, codas } = convert([
      NOTE + right('<coda/>'),
      TO_CODA + CODA + NOTE,
      NOTE + DA_CAPO,
      CODA + NOTE,
    ])

    expect(types).toEqual([undefined, 'toCoda', 'dcAlCoda', undefined])
    expect(codas).toEqual([undefined, undefined, undefined, START])
  })

  test.each([
    ['segno', [NOTE + right('<segno/>'), SEGNO + DAL_SEGNO + NOTE], [undefined, 'segno']],
    [
      'coda',
      [NOTE + right('<coda/>'), CODA + TO_CODA + NOTE, NOTE + DA_CAPO],
      [undefined, 'toCoda', 'dcAlCoda'],
    ],
  ])('stays the %s that jump goes to where the score has no other', (kind, bodies, jumps) => {
    const { types, segnos, codas, warnings } = convert(bodies)

    expect(types).toEqual(jumps)
    expect((kind === 'segno' ? segnos : codas).map((sign) => sign?.location)).toEqual([
      { fraction: [1, 4] },
      ...bodies.slice(1).map(() => undefined),
    ])
    expect(warnings).toEqual([])
  })

  // The words can make the sign the drawing of a jump the source gives no <sound>.
  test.each([
    ['first', [NOTE + worded('D.S.'), SEGNO + NOTE]],
    ['second', [NOTE + SEGNO, worded('D.S.') + NOTE]],
  ])('is two segnos where the %s is drawn with words', (_, bodies) => {
    const { segnos } = convert(bodies)

    expect(segnos).toEqual([{ location: { fraction: [1, 4] } }, START])
  })

  test('is one segno where the words beside it are blank', () => {
    const { segnos } = convert([NOTE + worded(' '), SEGNO + NOTE])

    expect(segnos).toEqual([undefined, START])
  })

  test('ends where the longest part does', () => {
    const { segnos } = convert([NOTE + SEGNO, SEGNO + NOTE], [NOTE + NOTE, NOTE])

    expect(segnos).toEqual([{ location: { fraction: [1, 4] } }, START])
  })

  test.each([
    ['before the end of the first', [SEGNO + NOTE, SEGNO + NOTE]],
    ['after the start of the second', [NOTE + SEGNO, NOTE + SEGNO]],
    ['at the two ends of a measure between them', [NOTE + SEGNO, NOTE, SEGNO + NOTE]],
    [
      'at a backward repeat',
      [NOTE + right('<segno/><repeat direction="backward"/>'), SEGNO + NOTE],
    ],
    ['at the end of a D.C.', [NOTE + SEGNO + DA_CAPO, SEGNO + NOTE]],
    ['at a Fine', [NOTE + SEGNO + FINE, SEGNO + NOTE]],
    [
      'at the start of an ending',
      [
        NOTE + SEGNO,
        left('<ending number="1" type="start"/>') +
          SEGNO +
          NOTE +
          right('<ending number="1" type="stop"/>'),
      ],
    ],
  ])('is two where they are %s', (_, bodies) => {
    const { segnos } = convert(bodies)

    expect(segnos.filter((segno) => segno !== undefined)).toHaveLength(2)
    expect(readFailure(source([...bodies, NOTE + DAL_SEGNO])).detail).toContain('draws 2 segnos')
  })

  test.each([
    ['a forward repeat', NOTE + SEGNO, left('<repeat direction="forward"/>') + SEGNO + NOTE],
    ['a Fine before the end', FINE + NOTE + SEGNO, SEGNO + NOTE],
    ['a D.C. before the end', DA_CAPO + NOTE + SEGNO, SEGNO + NOTE],
    [
      'the end of the last ending',
      left('<ending number="2" type="start"/>') +
        NOTE +
        SEGNO +
        right('<ending number="2" type="stop"/>'),
      SEGNO + NOTE,
    ],
  ])('is one over %s, where the music runs on', (_, first, second) => {
    expect(convert([first, second]).segnos).toEqual([undefined, START])
  })

  const SQUARE = 'coda smufl="codaSquare"'

  test('is drawn as the first part draws it, and the other is reported', () => {
    const { codas, warnings } = convert(
      [NOTE, CODA + NOTE],
      [NOTE + drawnAs(SQUARE), NOTE],
      [NOTE + CODA, NOTE],
      [NOTE + drawnAs(SQUARE), drawnAs(SQUARE) + NOTE],
    )

    expect(codas).toEqual([undefined, START])
    expect(warnings.map(({ part, measure }) => [part, measure])).toEqual([
      ['P2', 1],
      ['P4', 2],
    ])
    expect(warnings[0]).toMatchObject({
      code: 'unrepresentable:cross-part-mark',
      message:
        'The parts of this score state different codas at one barline, and MNX states one ' +
        'there. The first stated is the one converted.',
    })
  })

  test('takes the drawing of the end of the first measure where that is stated first', () => {
    const { segnos, warnings } = convert(
      [NOTE + drawnAs('segno color="#FF0000"'), NOTE],
      [NOTE, SEGNO + NOTE],
    )

    expect(segnos).toEqual([undefined, { ...START, color: '#FF0000' }])
    expect(warnings).toEqual([
      {
        code: 'unrepresentable:cross-part-segno',
        message:
          'The parts of this score state different segnos at one barline, and MNX states one ' +
          'for the score. The first stated is the one converted.',
        part: 'P2',
        measure: 2,
      },
    ])
  })

  test('is reported where one part draws it in two ways', () => {
    const { codas, warnings } = convert([NOTE + CODA, drawnAs(SQUARE) + NOTE])

    expect(codas).toEqual([undefined, START])
    expect(warnings).toEqual([
      {
        code: 'unrepresentable:element',
        message:
          'This part states different codas at one barline, and MNX states one there. The ' +
          'first stated is the one converted.',
        part: 'P1',
        measure: 2,
      },
    ])
  })
})

// Grace notes take no time, so marks before, between and after them share a location.
describe('marks among grace notes', () => {
  const GRACE =
    '<note><grace/><pitch><step>D</step><octave>4</octave></pitch><type>eighth</type></note>'
  const convert = (source: string) => {
    const { mnx, warnings } = convertValid(source)
    const { measures } = mnx.global
    return {
      types: measures.map(({ jump }) => jump?.type),
      segnos: measures.map(({ segno }) => segno?.location.graceIndex),
      signs: measures.map(({ segno, coda }) => (segno ?? coda) !== undefined),
      codes: warnings.map(({ code }) => code),
    }
  }

  test('do not make a coda before a grace note the drawing of a jump after it', () => {
    const body = CODA + GRACE + TO_CODA + NOTE

    expect(convert(score(body, NOTE + DA_CAPO))).toMatchObject({
      types: ['toCoda', 'dcAlCoda'],
      signs: [true, false],
    })
  })

  test.each([
    [
      'coda',
      [NOTE + TO_CODA + GRACE + CODA, NOTE + DA_CAPO, CODA + NOTE],
      ['toCoda', 'dcAlCoda', undefined],
      [false, false, true],
    ],
    [
      'segno',
      [SEGNO + NOTE, NOTE + SEGNO + GRACE + DAL_SEGNO],
      [undefined, 'segno'],
      [true, false],
    ],
  ])('make a %s across a grace note the drawing of its jump where another remains', (...row) => {
    const [, bodies, types, signs] = row

    expect(convert(score(...bodies))).toMatchObject({ types, signs, codes: [] })
  })

  test('keep a coda and its jump after the same grace note together', () => {
    const { types, signs } = convert(
      score(GRACE + CODA + TO_CODA + NOTE, NOTE + DA_CAPO, CODA + NOTE),
    )

    expect(types).toEqual(['toCoda', 'dcAlCoda', undefined])
    expect(signs).toEqual([false, false, true])
  })

  test.each([
    ['before the segno is not met', FINE + GRACE + SEGNO + NOTE, 'segno'],
    ['after the segno is met', SEGNO + GRACE + FINE + NOTE, 'dsAlFine'],
    ['at the segno is met', GRACE + SEGNO + FINE + NOTE, 'dsAlFine'],
  ])('a Fine %s', (_, body, type) => {
    expect(convert(score(body, NOTE + DAL_SEGNO)).types).toEqual([undefined, type])
  })

  test.each([
    ['the Fine', FINE, TO_CODA, 'dcAlFine'],
    ['the to-coda jump', TO_CODA, FINE, 'dcAlCoda'],
  ])('stop a replay at %s where that comes first', (_, first, second, type) => {
    const body = GRACE + first + GRACE + second + NOTE

    expect(convert(score(body, NOTE + DA_CAPO, CODA + NOTE)).types[1]).toBe(type)
  })

  const parts = (...bodies: string[]) =>
    '<score-partwise>' +
    bodies
      .map(
        (body, at) =>
          `<part id="P${String(at + 1)}"><measure number="1">` +
          `<attributes><divisions>4</divisions></attributes>${body}</measure></part>`,
      )
      .join('') +
    '</score-partwise>'

  test.each([
    ['segno', SEGNO],
    ['coda', CODA],
    ['fine', FINE],
    ['jump', DA_CAPO],
  ] as const)('give a %s its place where a part with none restates it', (kind, mark) => {
    for (const bodies of [
      [GRACE + mark + NOTE, mark + NOTE],
      [mark + NOTE, GRACE + mark + NOTE],
    ]) {
      const { mnx, warnings } = convertValid(parts(...bodies))

      expect(mnx.global.measures[0]?.[kind]?.location).toEqual({ fraction: [0, 1], graceIndex: 0 })
      expect(warnings).toEqual([])
    }
  })

  test.each([
    ['segno', SEGNO, 'unrepresentable:cross-part-segno'],
    ['coda', CODA, 'unrepresentable:cross-part-mark'],
    ['fine', FINE, 'unrepresentable:cross-part-mark'],
    ['jump', DA_CAPO, 'unrepresentable:cross-part-mark'],
  ] as const)('are two of a %s where two parts state it on others of them', (kind, mark, code) => {
    const { mnx, warnings } = convertValid(
      parts(GRACE + mark + GRACE + NOTE, GRACE + GRACE + mark + NOTE),
    )

    expect(mnx.global.measures[0]?.[kind]?.location).toEqual({ fraction: [0, 1], graceIndex: 1 })
    expect(warnings.map((warning) => warning.code)).toEqual([code])
  })

  test('give a jump no place from another kind of jump', () => {
    const { mnx } = convertValid(parts(DA_CAPO + NOTE, GRACE + TO_CODA + NOTE))

    expect(mnx.global.measures[0]?.jump).toEqual({ location: { fraction: [0, 1] }, type: 'dc' })
  })

  test('keep a segno on each side of a barline apart where they stand between', () => {
    const before = convert(score(NOTE + SEGNO + GRACE, SEGNO + NOTE))
    const after = convert(score(NOTE + SEGNO, GRACE + SEGNO + NOTE))

    expect(before.signs).toEqual([true, true])
    expect(after.signs).toEqual([true, true])
    expect(after.segnos).toEqual([undefined, 0])
  })

  test('leave a segno on each side of a barline one where they stand outside', () => {
    const { signs, segnos } = convert(score(NOTE + GRACE + SEGNO, SEGNO + GRACE + NOTE))

    expect(signs).toEqual([false, true])
    expect(segnos).toEqual([undefined, undefined])
  })

  test('do not make a coda over the barline the drawing of a jump after them', () => {
    const { signs } = convert(score(NOTE + CODA, CODA + GRACE + TO_CODA + NOTE, NOTE + DA_CAPO))

    expect(signs).toEqual([false, true, false])
  })
})

// A jump is taken once, so a replay runs on past the jump that started it.
// MusicXML states no al Fine on the jump: a Fine ends the piece once a jump
// has been taken, wherever it stands.
describe('a mark after the jump', () => {
  test('makes a D.S. al Fine of a Fine after the jump', () => {
    expect(jumps(SEGNO + NOTE, NOTE + DAL_SEGNO, NOTE + FINE).types).toEqual([
      undefined,
      'dsAlFine',
      undefined,
    ])
  })

  test('makes a D.C. al Fine of a Fine in a later section', () => {
    expect(jumps(NOTE + DA_CAPO, SEGNO + NOTE + FINE, NOTE + DAL_SEGNO).types).toEqual([
      'dcAlFine',
      undefined,
      'dsAlFine',
    ])
  })
})

// A player going back meets the marks in order, and the first one met
// decides the jump.
describe('a Fine and a to-coda jump in one score', () => {
  test('takes the Fine where it comes first', () => {
    const { types } = jumps(SEGNO + NOTE + FINE, NOTE + TO_CODA, NOTE + DAL_SEGNO, CODA + NOTE)

    expect(types).toEqual([undefined, 'toCoda', 'dsAlFine', undefined])
  })

  test('takes the to-coda jump where it comes first', () => {
    const { types } = jumps(SEGNO + NOTE + TO_CODA, NOTE + FINE, NOTE + DAL_SEGNO, CODA + NOTE)

    expect(types).toEqual(['toCoda', undefined, 'dsAlCoda', undefined])
  })

  // Within one measure, the point each is written at decides.
  test('takes whichever comes first in the one measure', () => {
    const fineFirst = jumps(SEGNO + FINE + NOTE + TO_CODA, NOTE + DAL_SEGNO, CODA + NOTE)
    const toCodaFirst = jumps(SEGNO + TO_CODA + NOTE + FINE, NOTE + DAL_SEGNO, CODA + NOTE)

    expect(fineFirst.types).toEqual(['toCoda', 'dsAlFine', undefined])
    expect(toCodaFirst.types).toEqual(['toCoda', 'dsAlCoda', undefined])
  })

  // Written at one point, the Fine ends the performance there.
  test('takes the Fine where both are written at the same point', () => {
    const { types } = jumps(NOTE + FINE + TO_CODA, NOTE + DA_CAPO, CODA + NOTE)

    expect(types).toEqual(['toCoda', 'dcAlFine', undefined])
  })
})

// MNX names no segno, so two at one point are one mark whatever the source
// calls them.
describe('two marks at one point', () => {
  test('takes two segnos at one point with different names as one', () => {
    const namedSegno = (name: string) =>
      `<direction><direction-type><segno/></direction-type><sound segno="${name}"/></direction>`
    const { warnings } = jumps(namedSegno('a') + '\n' + namedSegno('b') + NOTE)

    expect(warnings.map((w) => [w.code, w.attribute])).toEqual([
      ['unrepresentable:attribute', 'segno'],
      ['unrepresentable:attribute', 'segno'],
    ])
  })
})

describe('jumps written to MNX', () => {
  test('writes a D.S. al Coda the spec schema accepts', () => {
    const { mnx, warnings } = convertValid(
      score(SEGNO + NOTE + TO_CODA, NOTE + DAL_SEGNO, CODA + NOTE),
    )

    expect(mnx.global.measures).toEqual([
      expect.objectContaining({
        segno: { location: { fraction: [0, 1] } },
        jump: { location: { fraction: [1, 4] }, type: 'toCoda' },
      }),
      expect.objectContaining({ jump: { location: { fraction: [1, 4] }, type: 'dsAlCoda' } }),
      expect.objectContaining({ coda: { location: { fraction: [0, 1] } } }),
    ])
    expect(warnings).toEqual([])
  })

  test('writes a D.C. al Fine the spec schema accepts', () => {
    const { mnx } = convertValid(score(NOTE + FINE, NOTE + DA_CAPO))

    expect(mnx.global.measures[1]?.jump).toEqual({
      location: { fraction: [1, 4] },
      type: 'dcAlFine',
    })
  })
})

// The cursor stands where the last voice written ends, which can be before the measure ends.
describe('a sign on the right barline of a measure', () => {
  const back = (quarters: number) => `<backup><duration>${String(quarters * 4)}</duration></backup>`
  const right = (inner: string) => `<barline location="right">${inner}</barline>`
  const NOTE_1 = NOTE.replace('<type>', '<voice>1</voice><type>')
  const NOTE_2 = NOTE.replace('<type>', '<voice>2</voice><type>')
  const GRACE = NOTE_1.replace('<note>', '<note><grace/>').replace('<duration>4</duration>', '')
  const GRACE_2 = GRACE.replace('<voice>1', '<voice>2')
  const SHORT_LAST = NOTE_1 + NOTE_1 + back(2) + NOTE_2
  const at = (num: number, den: number, graceIndex?: number) => ({
    fraction: [num, den],
    ...(graceIndex === undefined ? {} : { graceIndex }),
  })
  const parts = (...bodies: string[][]) =>
    '<score-partwise>' +
    bodies
      .map((part, index) => {
        const [, measures] = /(<measure.*)<\/part>/s.exec(score(...part)) as RegExpExecArray
        return `<part id="P${String(index + 1)}">${measures as string}</part>`
      })
      .join('') +
    '</score-partwise>'
  const convert = (...bodies: string[][]) => {
    const { mnx, warnings } = convertValid(parts(...bodies))
    const { measures } = mnx.global
    return {
      types: measures.map(({ jump }) => jump?.type),
      segnos: measures.map(({ segno }) => segno?.location),
      codas: measures.map(({ coda }) => coda?.location),
      jumps: measures.map(({ jump }) => jump?.location),
      fines: measures.map(({ fine }) => fine?.location),
      warnings: warnings.map(({ message }) => message),
    }
  }

  test.each([
    ['after a shorter voice', SHORT_LAST + right('<segno/><coda/>')],
    ['after a <backup>', NOTE_1 + NOTE_1 + back(2) + right('<segno/><coda/>')],
    [
      'after a <backup> of part of the measure',
      NOTE_1 + NOTE_1 + back(1) + right('<segno/><coda/>'),
    ],
    ['before a longer voice', NOTE_1 + right('<segno/><coda/>') + back(1) + NOTE_2 + NOTE_2],
    ['with no location', SHORT_LAST + '<barline><segno/><coda/></barline>'],
  ])('is at the end %s', (_, body) => {
    const { segnos, codas, warnings } = convert([body])

    expect(segnos).toStrictEqual([at(1, 2)])
    expect(codas).toStrictEqual([at(1, 2)])
    expect(warnings).toEqual([])
  })

  test.each([
    ['of a later part', [[NOTE_1 + right('<segno/>')], [NOTE_1 + NOTE_1]]],
    ['of an earlier part', [[NOTE_1 + NOTE_1], [NOTE_1 + right('<segno/>')]]],
    [
      'of the longer of two parts',
      [[NOTE_1 + right('<segno/>')], [SHORT_LAST + right('<segno/>')]],
    ],
  ])('is at the end %s', (_, bodies) => {
    const { segnos, warnings } = convert(...bodies)

    expect(segnos).toStrictEqual([at(1, 2)])
    expect(warnings).toEqual([])
  })

  test.each([
    ['of the voice written first', NOTE_1 + GRACE + back(1) + NOTE_2, at(1, 4, 0)],
    ['of one voice', NOTE_1 + GRACE, at(1, 4, 0)],
    ['of a shorter voice', NOTE_1 + NOTE_1 + back(2) + NOTE_2 + GRACE_2, at(1, 2)],
  ])('is after the grace notes at the end %s', (_, body, location) => {
    expect(convert([body + right('<segno/>')]).segnos).toStrictEqual([location])
  })

  const drawn = (inner: string) =>
    `<direction><direction-type>${inner}</direction-type></direction>`

  test.each([
    ['', NOTE_2, at(1, 2)],
    [', after grace notes', NOTE_2 + GRACE_2, at(1, 2)],
  ])('is one sign with a direction at the end of a shorter voice%s', (_, last, location) => {
    const body = NOTE_1 + NOTE_1 + back(2) + last + drawn('<segno/>') + drawn('<coda/>')
    const { segnos, codas, warnings } = convert([body + right('<segno/><coda/>')])

    expect(segnos).toStrictEqual([location])
    expect(codas).toStrictEqual([location])
    expect(warnings).toEqual([])
  })

  // Each direction stands at the time where the barline is written, but not beside it.
  test.each([
    [
      'before the end of a shorter voice',
      NOTE_1 + NOTE_1 + back(2) + drawn('<segno/>') + NOTE_2,
      at(0, 1),
    ],
    [
      'in a longer voice, where the shorter one ends',
      NOTE_1 + drawn('<segno/>') + NOTE_1 + back(2) + NOTE_2,
      at(1, 4),
    ],
    ['where a <backup> returns to', drawn('<segno/>') + NOTE_1 + back(1), at(0, 1)],
    [
      'where a <forward> starts',
      NOTE_1 + NOTE_1 + back(2) + drawn('<segno/>') + '<forward><duration>4</duration></forward>',
      at(0, 1),
    ],
  ])('is another sign than a direction %s', (_, body, location) => {
    const { segnos, warnings } = convert([body + right('<segno/>')])

    expect(segnos).toStrictEqual([location])
    expect(warnings).toEqual([expect.stringContaining('more than one segno')])
  })

  test('draws no to-coda jump that stands in a longer voice where the shorter one ends', () => {
    const { types, jumps, codas } = convert([
      NOTE_1 + TO_CODA + NOTE_1 + back(2) + NOTE_2 + right('<coda/>'),
      NOTE_1 + DA_CAPO,
    ])

    expect(types).toEqual(['toCoda', 'dcAlCoda'])
    expect(jumps[0]).toStrictEqual(at(1, 4))
    expect(codas).toStrictEqual([at(1, 2), undefined])
  })

  test('is one sign over the barline after a Fine in a longer voice where the shorter one ends', () => {
    const { segnos, fines, warnings } = convert([
      NOTE_1 + '<sound fine="yes"/>' + NOTE_1 + back(2) + NOTE_2 + right('<segno/>'),
      SEGNO + NOTE_1,
      NOTE_1 + DAL_SEGNO,
    ])

    expect(segnos).toStrictEqual([undefined, at(0, 1), undefined])
    expect(fines[0]).toStrictEqual(at(1, 4))
    expect(warnings).toEqual([])
  })

  test.each<[string, ...string[][]]>([
    ['a shorter voice', [SHORT_LAST + DA_CAPO + right('<coda/>')]],
    ['a shorter part', [NOTE_1 + DA_CAPO + right('<coda/>')], [NOTE_1 + NOTE_1]],
  ])('takes a jump beside it to the end after %s', (_, ...bodies) => {
    const { jumps, codas } = convert(...bodies)

    expect(jumps).toStrictEqual([at(1, 2)])
    expect(codas).toStrictEqual([at(1, 2)])
  })

  test.each<[string, ...string[][]]>([
    ['a shorter voice', [SHORT_LAST + right('<coda/>') + '<sound fine="yes"/>']],
    ['a shorter part', [NOTE_1 + right('<coda/>') + '<sound fine="yes"/>'], [NOTE_1 + NOTE_1]],
  ])('takes a Fine beside it to the end after %s', (_, ...bodies) => {
    const { fines, codas } = convert(...bodies)

    expect(fines).toStrictEqual([at(1, 2)])
    expect(codas).toStrictEqual([at(1, 2)])
  })

  test.each([
    ['a right barline that draws no sign', right('<bar-style>light-light</bar-style>')],
    ['a barline inside the measure', '<barline location="middle"><segno/></barline>'],
  ])('leaves a jump beside %s where it is written', (_, barline) => {
    expect(convert([SHORT_LAST + DA_CAPO + barline]).jumps).toStrictEqual([at(1, 4)])
  })

  test('is another sign than one after the grace notes that a left barline stands before', () => {
    const left = '<barline location="left"><segno/></barline>'

    expect(convert([left + GRACE + SEGNO + NOTE_1]).warnings).toEqual([
      expect.stringContaining('more than one segno'),
    ])
  })

  test('does not count the grace notes of a part that ends before the measure does', () => {
    const { segnos } = convert([NOTE_1 + GRACE + right('<segno/>')], [NOTE_1 + NOTE_1])

    expect(segnos).toStrictEqual([at(1, 2)])
  })

  test.each<[string, ...string[][]]>([
    ['a shorter voice', [SHORT_LAST + right('<segno/>'), SEGNO + NOTE_1, NOTE_1 + DAL_SEGNO]],
    [
      'a shorter part',
      [NOTE_1 + right('<segno/>'), SEGNO + NOTE_1, NOTE_1 + DAL_SEGNO],
      [NOTE_1 + NOTE_1, NOTE_1, NOTE_1],
    ],
  ])('is one sign with the one that starts the next measure after %s', (_, ...bodies) => {
    const { types, segnos, warnings } = convert(...bodies)

    expect(types).toEqual([undefined, undefined, 'segno'])
    expect(segnos).toStrictEqual([undefined, at(0, 1), undefined])
    expect(warnings).toEqual([])
  })

  // The jump can be written in the longer voice, or beside the barline after the shorter one.
  test.each([
    ['in the longer voice', NOTE_1 + NOTE_1 + TO_CODA + back(2) + NOTE_2],
    ['after the shorter voice', SHORT_LAST + TO_CODA],
  ])('draws a to-coda jump written %s', (_, body) => {
    const { types, codas, warnings } = convert([
      body + right('<coda/>'),
      NOTE_1 + DA_CAPO,
      CODA + NOTE_1,
    ])

    expect(types).toEqual(['toCoda', 'dcAlCoda', undefined])
    expect(codas).toStrictEqual([undefined, undefined, at(0, 1)])
    expect(warnings).toEqual([])
  })

  test('is the coda a to-coda jump goes to where a grace note is between them', () => {
    const { types, codas } = convert([
      SHORT_LAST + TO_CODA + GRACE_2 + right('<coda/>'),
      NOTE_1 + DA_CAPO,
    ])

    expect(types).toEqual(['toCoda', 'dcAlCoda'])
    expect(codas).toStrictEqual([at(1, 2), undefined])
  })

  test('draws a jump written at the end of a shorter part', () => {
    const { types, codas, warnings } = convert(
      [NOTE_1 + TO_CODA + right('<coda/>'), NOTE_1 + DA_CAPO, CODA + NOTE_1],
      [NOTE_1 + NOTE_1, NOTE_1, NOTE_1],
    )

    expect(types).toEqual(['toCoda', 'dcAlCoda', undefined])
    expect(codas).toStrictEqual([undefined, undefined, at(0, 1)])
    expect(warnings).toEqual([])
  })

  test('draws the jump beside it and not the sign that starts the next measure', () => {
    const { types, segnos, warnings } = convert([
      SHORT_LAST + DAL_SEGNO + right('<segno color="#FF0000"/>'),
      SEGNO + NOTE_1,
    ])

    expect(types).toEqual(['segno', undefined])
    expect(segnos).toStrictEqual([undefined, at(0, 1)])
    expect(warnings).toEqual([])
  })

  test('is the coda after a shorter voice that ends on a D.C., where the score has no other', () => {
    const { types, codas } = convert([NOTE_1 + TO_CODA, SHORT_LAST + DA_CAPO + right('<coda/>')])

    expect(types).toEqual(['toCoda', 'dcAlCoda'])
    expect(codas).toStrictEqual([undefined, at(1, 2)])
  })

  test.each([
    ['a D.C.', DA_CAPO],
    ['a Fine', FINE],
  ])('is not joined with the next measure where %s is written beside the barline', (_, sound) => {
    const { segnos } = convert([SHORT_LAST + sound + right('<segno/>'), SEGNO + NOTE_1])

    expect(segnos).toStrictEqual([at(1, 2), at(0, 1)])
  })

  test('is joined where another part has one before the end, which is reported', () => {
    const { segnos, warnings } = convert(
      [SHORT_LAST + right('<segno/>'), SEGNO + NOTE_1],
      [NOTE_1 + SEGNO + NOTE_1, NOTE_1],
    )

    expect(segnos).toStrictEqual([undefined, at(0, 1)])
    expect(warnings).toEqual([
      'The parts of this score state different segnos on this measure, and MNX states one ' +
        'for the score. The first stated is the one converted.',
    ])
  })

  // Joined over the barline, the sign is no longer at the point its barline was written.
  test('does not draw a jump of the next measure once it is joined', () => {
    const { types, segnos } = convert([
      SHORT_LAST + right('<segno/>'),
      SEGNO + NOTE_1 + DAL_SEGNO + NOTE_1,
    ])

    expect(types).toEqual([undefined, 'segno'])
    expect(segnos).toStrictEqual([undefined, at(0, 1)])
  })
})
