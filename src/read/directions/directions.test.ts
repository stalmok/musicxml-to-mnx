// A <direction> sits between the notes, at wherever the cursor has reached. A
// dynamic goes on the part's measure at that position; a metronome mark goes
// on the score's measure, since tempo is the whole score's. What MNX cannot
// state, like a pedal, is reported.

import { readValid } from '../../../tests/support/read.js'
import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { WarningCollector } from '../shared/collector.js'
import type { Dynamic, GradualDynamic } from '../../model/score.js'

function note(step: string, quarters = 1): string {
  return (
    `<note><pitch><step>${step}</step><octave>4</octave></pitch>` +
    `<duration>${String(quarters * 4)}</duration><type>quarter</type></note>`
  )
}

function direction(body: string): string {
  return `<direction><direction-type>${body}</direction-type></direction>`
}

function inMeasure(body: string): string {
  return (
    '<score-partwise><part id="P1"><measure number="1">' +
    '<attributes><divisions>4</divisions></attributes>' +
    `${body}</measure></part></score-partwise>`
  )
}

function read(source: string) {
  const warnings = new WarningCollector()
  const score = readValid(source, warnings)
  return {
    measure: score.parts[0]?.measures[0],
    global: score.globalMeasures[0],
    warnings: warnings.list(),
  }
}

// A <backup> can carry the cursor before the measure starts, and a <forward>
// bring it back. A direction written out there sits at the measure start,
// which is the earliest place there is.
describe('a direction written before the measure starts', () => {
  test('sits at the measure start', () => {
    const { measure } = read(
      inMeasure(
        '<backup><duration>16</duration></backup>' +
          direction('<dynamics><f/></dynamics>') +
          '<forward><duration>16</duration></forward>' +
          note('C'),
      ),
    )

    expect(measure?.dynamics).toEqual([
      { kind: 'immediate', position: { num: 0, den: 1 }, value: 'f' },
    ])
  })
})

describe('dynamics', () => {
  // Wording that qualifies no mark is drawn as expression text.
  const lone = (text: string, num = 1, den = 4) => ({
    position: { num, den },
    chunks: [text],
    staff: undefined,
    type: 'expression',
  })
  test('places a dynamic on the measure at the cursor', () => {
    const { measure } = read(inMeasure(direction('<dynamics><f/></dynamics>') + note('C')))

    expect(measure?.dynamics).toEqual([
      { kind: 'immediate', position: { num: 0, den: 1 }, value: 'f' },
    ])
  })

  test('places a dynamic partway through the measure', () => {
    const { measure } = read(
      inMeasure(note('C') + direction('<dynamics><p/></dynamics>') + note('D')),
    )

    expect(measure?.dynamics[0]?.position).toEqual({ num: 1, den: 4 })
  })

  test('reads which side of the staff the dynamic is placed', () => {
    const { measure } = read(
      inMeasure(
        '<direction placement="above"><direction-type><dynamics><f/></dynamics>' +
          '</direction-type></direction>' +
          note('C'),
      ),
    )

    expect(measure?.dynamics[0]?.placement).toBe('above')
  })

  // MNX states no side for a segno, a coda or a tempo, which are drawn above
  // the staff. One placed below is drawn on a side the output cannot state.
  test.each([
    ['segno', '<segno/>'],
    ['coda', '<coda/>'],
    ['tempo', '<metronome><beat-unit>quarter</beat-unit><per-minute>60</per-minute></metronome>'],
  ])('reports a %s placed below the staff', (_, mark) => {
    const { warnings } = read(
      inMeasure(
        `<direction placement="below"><direction-type>${mark}</direction-type></direction>` +
          note('C'),
      ),
    )

    expect(warnings).toEqual([
      {
        code: 'unrepresentable:attribute',
        message:
          'This <direction> places a segno, a coda or a tempo below the staff, and MNX ' +
          'states no side for any of them. The mark is converted without its placement.',
        element: 'direction',
        attribute: 'placement',
        context: { part: 'P1', measure: 1, line: 1 },
      },
    ])
  })

  test.each([
    ['segno', '<segno/>'],
    ['coda', '<coda/>'],
    ['tempo', '<metronome><beat-unit>quarter</beat-unit><per-minute>60</per-minute></metronome>'],
  ])('says nothing of a %s placed above the staff', (_, mark) => {
    const { warnings } = read(
      inMeasure(
        `<direction placement="above"><direction-type>${mark}</direction-type></direction>` +
          note('C'),
      ),
    )

    expect(warnings).toEqual([])
  })

  test.each([
    ['a Fine', 'Fine', 'fine="yes"'],
    ['a jump', 'D.C. al Fine', 'dacapo="yes"'],
  ])('reports the words of %s placed below the staff', (_, words, sound) => {
    const placed = (side: string) =>
      read(
        inMeasure(
          note('C') +
            `<direction placement="${side}"><direction-type><words>${words}</words>` +
            `</direction-type><sound ${sound}/></direction>`,
        ),
      ).warnings.filter((w) => w.attribute === 'placement')

    expect(placed('above')).toEqual([])
    expect(placed('below')).toEqual([
      {
        code: 'unrepresentable:attribute',
        message:
          'This <direction> places the words of a jump or a Fine below the staff, and MNX ' +
          'states no side for either. The mark is converted without its placement.',
        element: 'direction',
        attribute: 'placement',
        context: { part: 'P1', measure: 1, line: 1 },
      },
    ])
  })

  test('reports one lost side where a segno and the words of a jump are placed below', () => {
    const { warnings } = read(
      inMeasure(
        '<direction placement="below"><direction-type><segno/></direction-type>' +
          '<direction-type><words>D.C.</words></direction-type><sound dacapo="yes"/></direction>' +
          note('C'),
      ),
    )

    expect(warnings.filter((w) => w.attribute === 'placement')).toHaveLength(1)
  })

  test('says nothing of the side of a Fine that draws no words', () => {
    const { warnings } = read(
      inMeasure(
        note('C') +
          '<direction placement="below"><direction-type><dynamics><p/></dynamics>' +
          '</direction-type><sound fine="yes"/></direction>',
      ),
    )

    expect(warnings.filter((w) => w.attribute === 'placement')).toEqual([])
  })

  const tempo = '<metronome><beat-unit>quarter</beat-unit><per-minute>60</per-minute></metronome>'
  test.each([
    ['segno', 'a dynamic', '<segno/>', '<dynamics><p/></dynamics>'],
    ['segno', 'a hairpin', '<segno/>', '<wedge type="crescendo"/>'],
    ['segno', 'an octave shift', '<segno/>', '<octave-shift type="down" size="8"/>'],
    ['coda', 'a dynamic', '<coda/>', '<dynamics><p/></dynamics>'],
    ['tempo', 'a dynamic', tempo, '<dynamics><p/></dynamics>'],
    ['segno', 'a coda', '<segno/>', '<coda/>'],
    ['segno', 'a tempo', '<segno/>', tempo],
    ['coda', 'a tempo', '<coda/>', tempo],
  ])('reports a %s placed below beside %s', (_, __, first, mark) => {
    const { warnings } = read(
      inMeasure(
        `<direction placement="below"><direction-type>${first}${mark}</direction-type>` +
          '</direction>' +
          note('C'),
      ),
    )

    expect(warnings.filter((w) => w.attribute === 'placement')).toEqual([
      {
        code: 'unrepresentable:attribute',
        message:
          'This <direction> places a segno, a coda or a tempo below the staff, and MNX ' +
          'states no side for any of them. The mark is converted without its placement.',
        element: 'direction',
        attribute: 'placement',
        context: { part: 'P1', measure: 1, line: 1 },
      },
    ])
  })

  test('says nothing of a dynamic placed below on its own', () => {
    const { measure, warnings } = read(
      inMeasure(
        '<direction placement="below"><direction-type><dynamics><p/></dynamics>' +
          '</direction-type></direction>' +
          note('C'),
      ),
    )

    expect(measure?.dynamics[0]?.placement).toBe('below')
    expect(warnings).toEqual([])
  })

  // The warning about the mark covers the side it is drawn on.
  test('reports only the mark where the direction converts nothing', () => {
    const { warnings } = read(
      inMeasure(
        '<direction placement="below"><direction-type><pedal type="start"/>' +
          '</direction-type></direction>' +
          note('C'),
      ),
    )

    expect(warnings.map((w) => [w.element, w.attribute])).toEqual([['pedal', undefined]])
  })

  test('writes the dynamic side onto schema-valid MNX', () => {
    const { mnx } = convertValid(
      inMeasure(
        '<direction placement="below"><direction-type><dynamics><p/></dynamics>' +
          '</direction-type></direction>' +
          note('C'),
      ),
    )

    expect(JSON.stringify(mnx)).toContain('"placement":"below"')
  })

  test.each([
    'pppppp',
    'ppppp',
    'pppp',
    'ppp',
    'pp',
    'p',
    'mp',
    'mf',
    'f',
    'ff',
    'fff',
    'ffff',
    'fffff',
    'ffffff',
  ])('reads %s', (value) => {
    const { measure, warnings } = read(
      inMeasure(direction(`<dynamics><${value}/></dynamics>`) + note('C')),
    )

    expect(measure?.dynamics[0]).toMatchObject({ kind: 'immediate', value })
    expect(warnings).toEqual([])
  })

  test('writes an extreme dynamic the spec schema accepts', () => {
    const { mnx } = convertValid(inMeasure(direction('<dynamics><pppp/></dynamics>') + note('C')))

    expect(mnx.parts[0]?.measures[0]?.dynamics?.[0]).toMatchObject({ value: 'pppp' })
  })

  // Every dynamic element MusicXML names converts, so only an element
  // from outside the format reaches the report.
  // An accent MusicXML has no element for, such as sff, is spelled only as text.
  test.each(['fffffff', 'sff'])(
    'reports the dynamic mark <%s/>, which it does not know',
    (name) => {
      const { measure, warnings } = read(
        inMeasure(direction(`<dynamics><${name}/></dynamics>`) + note('C')),
      )

      expect(measure?.dynamics).toEqual([])
      expect(warnings.map((w) => w.message)).toContain(
        `A dynamic of "${name}" is not converted yet.`,
      )
    },
  )

  // The accent dynamics (sforzando and its family) are spelled out: the value
  // is the level of the attack, and the letters around it go as the accent's
  // prefix and suffix, which is what keeps sf, fz and rfz apart. The combined
  // SMuFL glyph is carried besides, so the mark is drawn as written.
  test.each([
    ['sf', 'f', 's', '', 'dynamicSforzando1'],
    ['sfz', 'f', 's', 'z', 'dynamicSforzato'],
    ['fz', 'f', '', 'z', 'dynamicForzando'],
    ['rf', 'f', 'r', '', 'dynamicRinforzando1'],
    ['rfz', 'f', 'r', 'z', 'dynamicRinforzando2'],
    ['sffz', 'ff', 's', 'z', 'dynamicSforzatoFF'],
  ])('reads the single accent %s as its letters', (mark, value, prefix, suffix, glyph) => {
    const { measure, warnings } = read(
      inMeasure(direction(`<dynamics><${mark}/></dynamics>`) + note('C')),
    )

    expect(measure?.dynamics[0]).toEqual({
      kind: 'accent',
      position: { num: 0, den: 1 },
      value,
      residualValue: undefined,
      accentPrefix: prefix,
      accentSuffix: suffix,
      glyphs: [glyph],
      staff: undefined,
    })
    expect(warnings).toEqual([])
  })

  // pf (poco forte / piano-forte) has no single settled reading of its two
  // letters, and MNX requires an accent to state the level of its attack.
  test('reports pf, and leaves it out', () => {
    const { measure, warnings } = read(
      inMeasure(direction('<dynamics><pf/></dynamics>') + note('C')),
    )

    expect(measure?.dynamics).toEqual([])
    expect(warnings).toMatchObject([
      {
        code: 'unsupported:element',
        element: 'pf',
        message: 'A dynamic of "pf" is not converted yet.',
      },
    ])
  })

  // A two-stage accent states a momentary attack and the level it settles to:
  // fp is a forte attack held at piano. MNX carries the attack as the value
  // and the level it settles to as residualValue.
  test.each([
    ['fp', 'f', 'p', '', '', 'dynamicFortePiano'],
    ['sfp', 'f', 'p', 's', '', 'dynamicSforzandoPiano'],
    ['sfpp', 'f', 'pp', 's', '', 'dynamicSforzandoPianissimo'],
    ['sfzp', 'f', 'p', 's', 'z', 'dynamicSforzatoPiano'],
  ])(
    'reads the two-stage accent %s as attack and residual',
    (mark, attack, residual, prefix, suffix, glyph) => {
      const { measure, warnings } = read(
        inMeasure(direction(`<dynamics><${mark}/></dynamics>`) + note('C')),
      )

      expect(measure?.dynamics[0]).toMatchObject({
        kind: 'accent',
        value: attack,
        residualValue: residual,
        accentPrefix: prefix,
        accentSuffix: suffix,
        glyphs: [glyph],
      })
      expect(warnings).toEqual([])
    },
  )

  // MNX reads an absent accentPrefix as "s" and an absent accentSuffix as
  // "z", so a mark without those letters must say so, and a mark with them
  // may leave them to the defaults.
  test('writes an accent dynamic the spec schema accepts', () => {
    const { mnx } = convertValid(inMeasure(direction('<dynamics><fp/></dynamics>') + note('C')))

    expect(mnx.global.measures[0]).toBeDefined()
    const dynamic = mnx.parts[0]?.measures[0]?.dynamics?.[0]
    expect(dynamic).toEqual({
      position: { fraction: [0, 1] },
      type: 'accent',
      value: 'f',
      residualValue: 'p',
      accentPrefix: '',
      accentSuffix: '',
      glyphs: ['dynamicFortePiano'],
    })
  })

  test('leaves the accent letters MNX defaults unstated', () => {
    const { mnx } = convertValid(inMeasure(direction('<dynamics><sfz/></dynamics>') + note('C')))

    const dynamic = mnx.parts[0]?.measures[0]?.dynamics?.[0]
    expect(dynamic).toEqual({
      position: { fraction: [0, 1] },
      type: 'accent',
      value: 'f',
      glyphs: ['dynamicSforzato'],
    })
  })

  test('states the accent letters that differ from the defaults', () => {
    const { mnx } = convertValid(inMeasure(direction('<dynamics><sf/></dynamics>') + note('C')))

    const dynamic = mnx.parts[0]?.measures[0]?.dynamics?.[0]
    expect(dynamic).toEqual({
      position: { fraction: [0, 1] },
      type: 'accent',
      value: 'f',
      accentSuffix: '',
      glyphs: ['dynamicSforzando1'],
    })
  })

  // <other-dynamics> is the wording a source wraps a mark in: "più f", "p
  // dolce". MNX states that wording as the dynamic's prefix and suffix, so the
  // text goes on the mark it qualifies rather than standing on its own.
  test('reads text before a mark as its prefix', () => {
    const { measure, warnings } = read(
      inMeasure(
        direction('<dynamics><other-dynamics>più </other-dynamics><f/></dynamics>') + note('C'),
      ),
    )

    expect(measure?.dynamics[0]?.prefix).toBe('più')
    expect(measure?.dynamics[0]).toMatchObject({ value: 'f' })
    expect(warnings).toEqual([])
  })

  test('reads text after a mark as its suffix', () => {
    const { measure, warnings } = read(
      inMeasure(
        direction('<dynamics><p/><other-dynamics> dolce</other-dynamics></dynamics>') + note('C'),
      ),
    )

    expect(measure?.dynamics[0]?.suffix).toBe('dolce')
    expect(measure?.dynamics[0]).toMatchObject({ value: 'p' })
    expect(warnings).toEqual([])
  })

  test('reads text qualifying an accent as its prefix', () => {
    const { measure } = read(
      inMeasure(
        direction('<dynamics><other-dynamics>poco </other-dynamics><sf/></dynamics>') + note('C'),
      ),
    )

    expect(measure?.dynamics[0]?.prefix).toBe('poco')
    expect(measure?.dynamics[0]).toMatchObject({ glyphs: ['dynamicSforzando1'] })
  })

  // Text sitting between two marks qualifies the one it comes before: "1st
  // time f, 2nd pp" reads as f, then ", 2nd" opening pp.
  test('reads text between two marks as the second one prefix', () => {
    const { measure } = read(
      inMeasure(
        direction(
          '<dynamics><other-dynamics>1st time </other-dynamics><f/>' +
            '<other-dynamics>, 2nd </other-dynamics><pp/></dynamics>',
        ),
      ),
    )

    expect(measure?.dynamics[0]).toMatchObject({ value: 'f', prefix: '1st time' })
    expect(measure?.dynamics[1]).toMatchObject({ value: 'pp', prefix: ', 2nd' })
    expect(measure?.dynamics[0]?.suffix).toBeUndefined()
  })

  test('joins several texts standing before one mark', () => {
    const { measure } = read(
      inMeasure(
        direction(
          '<dynamics><other-dynamics>sempre </other-dynamics>' +
            '<other-dynamics>più </other-dynamics><p/></dynamics>',
        ),
      ),
    )

    expect(measure?.dynamics[0]?.prefix).toBe('sempre più')
  })

  test('carries the wording of a mark it both opens and closes', () => {
    const { measure } = read(
      inMeasure(
        direction(
          '<dynamics><other-dynamics>meno </other-dynamics><f/>' +
            '<other-dynamics> sempre</other-dynamics></dynamics>',
        ),
      ),
    )

    expect(measure?.dynamics[0]).toMatchObject({ prefix: 'meno', suffix: 'sempre', value: 'f' })
  })

  // Letters that spell a dynamic MNX has no mark for are still drawn, and the
  // level they stand for is lost.
  test.each(['m', 'pf', 'sp', 'szr', 'np'])(
    'writes the dynamic letters "%s" standing alone as text, and reports them',
    (text) => {
      const { measure, warnings } = read(
        inMeasure(
          direction(`<dynamics><other-dynamics>${text}</other-dynamics></dynamics>`) + note('C'),
        ),
      )

      expect(measure?.dynamics).toEqual([])
      expect(measure?.texts).toEqual([lone(text, 0, 1)])
      expect(warnings).toMatchObject([
        {
          code: 'unsupported:element',
          element: 'other-dynamics',
          message:
            `A dynamic of "${text}" is not converted yet. Its letters are written as text, ` +
            'which states no level.',
        },
      ])
    },
  )

  test.each(['', ' '])('writes no text for a dynamic of "%s"', (text) => {
    const { measure, warnings } = read(
      inMeasure(
        direction(`<dynamics><other-dynamics>${text}</other-dynamics></dynamics>`) + note('C'),
      ),
    )

    expect(measure?.dynamics).toEqual([])
    expect(measure?.texts).toEqual([])
    expect(warnings).toEqual([])
  })

  // MusicXML has an element for only some accents, so a source spells the
  // rest as text. Text spelling a mark is read as that mark.
  test.each([
    ['sff', 'ff', undefined, 's', ''],
    ['sfff', 'fff', undefined, 's', ''],
    ['ffz', 'ff', undefined, '', 'z'],
    ['sfffz', 'fff', undefined, 's', 'z'],
    ['fpp', 'f', 'pp', '', ''],
    ['sfmf', 'f', 'mf', 's', ''],
    ['rfp', 'f', 'p', 'r', ''],
    ['ffffz', 'ffff', undefined, '', 'z'],
    ['sfffff', 'fffff', undefined, 's', ''],
    ['rffffffz', 'ffffff', undefined, 'r', 'z'],
    ['fmp', 'f', 'mp', '', ''],
    ['fppp', 'f', 'ppp', '', ''],
    ['fpppp', 'f', 'pppp', '', ''],
    ['fppppp', 'f', 'ppppp', '', ''],
    ['fpppppp', 'f', 'pppppp', '', ''],
    [' sfz ', 'f', undefined, 's', 'z'],
  ])('reads the text "%s" as an accent', (text, attack, residual, prefix, suffix) => {
    const { measure, warnings } = read(
      inMeasure(
        direction(`<dynamics><other-dynamics>${text}</other-dynamics></dynamics>`) + note('C'),
      ),
    )

    expect(measure?.dynamics).toEqual([
      {
        kind: 'accent',
        position: { num: 0, den: 1 },
        value: attack,
        residualValue: residual,
        accentPrefix: prefix,
        accentSuffix: suffix,
        glyphs: [],
      },
    ])
    expect(warnings).toEqual([])
  })

  test.each(['f', 'pp', 'mf', 'n'])('reads the text "%s" as a plain mark', (text) => {
    const { measure, warnings } = read(
      inMeasure(
        direction(`<dynamics><other-dynamics>${text}</other-dynamics></dynamics>`) + note('C'),
      ),
    )

    expect(measure?.dynamics).toEqual([
      { kind: 'immediate', position: { num: 0, den: 1 }, value: text },
    ])
    expect(warnings).toEqual([])
  })

  // MusicXML combines the marks in one <dynamics> to spell one it has no
  // element for, and a source may split the letters of any mark that way.
  test.each([
    ['<other-dynamics>s</other-dynamics><f/>', 'f', undefined, 's', ''],
    ['<ff/><other-dynamics>z</other-dynamics>', 'ff', undefined, '', 'z'],
    ['<sf/><other-dynamics>z</other-dynamics>', 'f', undefined, 's', 'z'],
    ['<sf/><mp/>', 'f', 'mp', 's', ''],
    ['<f/><p/>', 'f', 'p', '', ''],
    ['<other-dynamics> s</other-dynamics><f/>', 'f', undefined, 's', ''],
    [
      '<other-dynamics>s</other-dynamics><other-dynamics>ff</other-dynamics>',
      'ff',
      undefined,
      's',
      '',
    ],
    [
      '<other-dynamics>s</other-dynamics><f/><other-dynamics>z</other-dynamics>',
      'f',
      undefined,
      's',
      'z',
    ],
  ])('reads %s as one accent', (pieces, attack, residual, prefix, suffix) => {
    const { measure, warnings } = read(
      inMeasure(direction(`<dynamics>${pieces}</dynamics>`) + note('C')),
    )

    expect(measure?.dynamics).toEqual([
      {
        kind: 'accent',
        position: { num: 0, den: 1 },
        value: attack,
        residualValue: residual,
        accentPrefix: prefix,
        accentSuffix: suffix,
        glyphs: [],
      },
    ])
    expect(warnings).toEqual([])
  })

  test.each([
    ['<other-dynamics>m</other-dynamics><p/>', 'mp'],
    ['<other-dynamics>m</other-dynamics><other-dynamics>f</other-dynamics>', 'mf'],
    ['<p/><p/>', 'pp'],
  ])('reads %s as one plain mark', (pieces, value) => {
    const { measure, warnings } = read(
      inMeasure(direction(`<dynamics>${pieces}</dynamics>`) + note('C')),
    )

    expect(measure?.dynamics).toEqual([{ kind: 'immediate', position: { num: 0, den: 1 }, value }])
    expect(warnings).toEqual([])
  })

  test('reads wording around a mark split into pieces', () => {
    const { measure, warnings } = read(
      inMeasure(
        direction(
          '<dynamics><other-dynamics>più </other-dynamics><other-dynamics>s</other-dynamics>' +
            '<f/><other-dynamics> sempre</other-dynamics></dynamics>',
        ) + note('C'),
      ),
    )

    expect(measure?.dynamics).toMatchObject([
      { kind: 'accent', value: 'f', accentPrefix: 's', prefix: 'più', suffix: 'sempre' },
    ])
    expect(warnings).toEqual([])
  })

  test('joins the longest run of pieces that spells a mark', () => {
    const { measure } = read(
      inMeasure(
        direction('<dynamics><other-dynamics>s</other-dynamics><f/><p/></dynamics>') + note('C'),
      ),
    )

    expect(measure?.dynamics).toMatchObject([
      { kind: 'accent', value: 'f', accentPrefix: 's', residualValue: 'p' },
    ])
  })

  test('reads a mark after a split mark on its own', () => {
    const { measure } = read(
      inMeasure(
        direction(
          '<dynamics><other-dynamics>s</other-dynamics><f/>' +
            '<other-dynamics>, 2nd </other-dynamics><pp/></dynamics>',
        ) + note('C'),
      ),
    )

    expect(measure?.dynamics).toMatchObject([
      { kind: 'accent', value: 'f', accentPrefix: 's' },
      { kind: 'immediate', value: 'pp', prefix: ', 2nd' },
    ])
  })

  // Letters spelling no mark stay wording, and a piece naming a glyph is the
  // source's own drawing of it.
  test.each([
    ['<other-dynamics>s</other-dynamics><ppp/>', 'ppp', 's'],
    ['<other-dynamics>rin</other-dynamics><f/>', 'f', 'rin'],
    ['<other-dynamics>s </other-dynamics><f/>', 'f', 's'],
  ])('reads %s as wording on the mark', (pieces, value, prefix) => {
    const { measure } = read(inMeasure(direction(`<dynamics>${pieces}</dynamics>`) + note('C')))

    expect(measure?.dynamics).toMatchObject([{ kind: 'immediate', value, prefix }])
  })

  test('joins no pieces across one naming a glyph', () => {
    const { measure } = read(
      inMeasure(
        direction(
          '<dynamics><other-dynamics>s</other-dynamics>' +
            '<other-dynamics smufl="dynamicForte">f</other-dynamics><f/></dynamics>',
        ) + note('C'),
      ),
    )

    expect(measure?.dynamics).toMatchObject([
      { kind: 'immediate', value: 'f', prefix: 's' },
      { kind: 'immediate', value: 'f' },
    ])
  })

  test('leaves a piece naming a glyph out of a split mark', () => {
    const { measure } = read(
      inMeasure(
        direction(
          '<dynamics><other-dynamics smufl="dynamicSforzando">s</other-dynamics><f/></dynamics>',
        ) + note('C'),
      ),
    )

    expect(measure?.dynamics).toMatchObject([{ kind: 'immediate', value: 'f', prefix: 's' }])
  })

  test('reads wording around a mark spelled as text', () => {
    const { measure } = read(
      inMeasure(
        direction(
          '<dynamics><other-dynamics>più </other-dynamics><other-dynamics>sff</other-dynamics>' +
            '<other-dynamics> sempre</other-dynamics></dynamics>',
        ) + note('C'),
      ),
    )

    expect(measure?.dynamics).toMatchObject([{ value: 'ff', prefix: 'più', suffix: 'sempre' }])
  })

  test('carries the glyph named for an accent spelled as text', () => {
    const { measure, warnings } = read(
      inMeasure(
        direction(
          '<dynamics><other-dynamics smufl="dynamicSforzatoFF">sffz</other-dynamics></dynamics>',
        ) + note('C'),
      ),
    )

    expect(measure?.dynamics).toMatchObject([{ value: 'ff', glyphs: ['dynamicSforzatoFF'] }])
    expect(warnings).toEqual([])
  })

  test('carries the glyph named for a plain mark spelled as text', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        direction('<dynamics><other-dynamics smufl="dynamicForte">f</other-dynamics></dynamics>') +
          note('C'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics).toMatchObject([
      { type: 'immediate', value: 'f', glyphs: ['dynamicForte'] },
    ])
    expect(warnings).toEqual([])
  })

  test('writes an accent spelled as text with no glyphs', () => {
    const { mnx } = convertValid(
      inMeasure(direction('<dynamics><other-dynamics>sff</other-dynamics></dynamics>') + note('C')),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics).toEqual([
      { position: { fraction: [0, 1] }, type: 'accent', value: 'ff', accentSuffix: '' },
    ])
  })

  test('writes wording that qualifies no mark as expression text', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        direction('<dynamics><other-dynamics>dolce</other-dynamics></dynamics>') + note('C'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics).toBeUndefined()
    expect(mnx.parts[0]?.measures[0]?.text).toStrictEqual([
      { text: [{ text: 'dolce' }], type: 'expression', position: { fraction: [0, 1] } },
    ])
    expect(warnings).toEqual([])
  })

  test('writes lone wording on the staff and side of its direction', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<attributes><staves>2</staves></attributes>' +
          '<direction placement="below"><direction-type><dynamics>' +
          '<other-dynamics>dolce</other-dynamics></dynamics></direction-type>' +
          '<staff>2</staff></direction>' +
          note('C'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.text).toStrictEqual([
      {
        text: [{ text: 'dolce' }],
        type: 'expression',
        position: { fraction: [0, 1] },
        staff: 2,
        placement: 'below',
      },
    ])
    expect(warnings).toEqual([])
  })

  test('writes lone wording and the words of its direction in document order', () => {
    const { measure } = read(
      inMeasure(
        '<direction><direction-type><words>a</words></direction-type>' +
          '<direction-type><dynamics><other-dynamics>dolce</other-dynamics></dynamics>' +
          '</direction-type><direction-type><rehearsal enclosure="none">B</rehearsal>' +
          '</direction-type></direction>' +
          note('C'),
      ),
    )

    expect(measure?.texts.map((text) => text.chunks)).toStrictEqual([['a'], ['dolce'], ['B']])
  })

  test('writes lone wording two voices restate at one point once', () => {
    const { measure } = read(
      inMeasure(
        direction('<dynamics><other-dynamics>dolce</other-dynamics></dynamics>') +
          direction('<dynamics><other-dynamics>dolce</other-dynamics></dynamics>') +
          note('C'),
      ),
    )

    expect(measure?.texts).toEqual([lone('dolce', 0, 1)])
  })

  // Two voices that each state a text at one point keep their voices.
  const STOP = '<wedge type="stop"/>'
  const DOLCE = '<dynamics><other-dynamics>dolce</other-dynamics></dynamics>'
  test.each([
    ['after', STOP + DOLCE],
    ['before', DOLCE + STOP],
  ])('keeps the voice of wording %s a stop that closes nothing', (_, source) => {
    const words = (voice: number, body: string) =>
      `<direction><direction-type>${body}</direction-type><voice>${String(voice)}</voice></direction>`
    const sung = (voice: number) =>
      note('C').replace('<type>', `<voice>${String(voice)}</voice><type>`)
    const { measure, warnings } = read(
      inMeasure(words(1, '<words>a</words>') + words(2, source) + sung(1)),
    )

    expect(measure?.texts.map(({ chunks, voice }) => [chunks, voice])).toStrictEqual([
      [['a'], '1'],
      [['dolce'], undefined],
    ])
    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner', 'inconsistent:voice'])
  })

  // An edge that writes no number is number 1.
  test.each([
    ['<wedge type="crescendo"/>', '<wedge type="stop" number="1"/>'],
    ['<wedge type="crescendo" number="1"/>', '<wedge type="stop"/>'],
  ])('joins %s to %s', (start, stop) => {
    const { measure, warnings } = read(
      inMeasure(
        `<direction><direction-type>${start}</direction-type></direction>` +
          note('C') +
          `<direction><direction-type>${stop}</direction-type></direction>`,
      ),
    )

    expect(measure?.dynamics[0]).toMatchObject({
      end: { measure: 0, position: { num: 1, den: 4 } },
    })
    expect(warnings).toEqual([])
  })

  // The wording beside a wedge in the same <direction-type> qualifies the
  // hairpin: "cresc." is the crescendo's own wording, and MNX puts a prefix
  // on a gradual group like on any other.
  test('carries wording beside a wedge onto the hairpin', () => {
    const { measure, warnings } = read(
      inMeasure(
        '<direction><direction-type>' +
          '<dynamics><other-dynamics>cresc.</other-dynamics></dynamics>' +
          '<wedge type="crescendo"/>' +
          '</direction-type></direction>' +
          note('C') +
          '<direction><direction-type><wedge type="stop"/></direction-type></direction>',
      ),
    )

    expect(measure?.dynamics).toEqual([
      {
        kind: 'gradual',
        position: { num: 0, den: 1 },
        wedge: 'increasing',
        prefix: 'cresc.',
        end: { measure: 0, position: { num: 1, den: 4 } },
      },
    ])
    expect(warnings).toEqual([])
  })

  test('carries wording after a wedge as the hairpin suffix', () => {
    const { measure, warnings } = read(
      inMeasure(
        '<direction><direction-type>' +
          '<wedge type="crescendo"/>' +
          '<dynamics><other-dynamics> molto</other-dynamics></dynamics>' +
          '</direction-type></direction>' +
          note('C') +
          '<direction><direction-type><wedge type="stop"/></direction-type></direction>',
      ),
    )

    expect(measure?.dynamics[0]).toMatchObject({ wedge: 'increasing' })
    expect(measure?.dynamics[0]?.suffix).toBe('molto')
    expect(warnings).toEqual([])
  })

  // Wording written beside a hairpin's closing edge trails the mark it
  // qualifies: "smorz." at the end of a diminuendo is the hairpin's own
  // wording, so it goes over as the suffix of the hairpin that stops there
  // rather than standing alone.
  test('carries wording before a stop wedge as the hairpin suffix', () => {
    const { measure, warnings } = read(
      inMeasure(
        '<direction><direction-type><wedge type="diminuendo"/></direction-type></direction>' +
          note('C') +
          '<direction><direction-type>' +
          '<dynamics><other-dynamics>smorz.</other-dynamics></dynamics>' +
          '<wedge type="stop"/>' +
          '</direction-type></direction>',
      ),
    )

    expect(measure?.dynamics).toEqual([
      {
        kind: 'gradual',
        position: { num: 0, den: 1 },
        wedge: 'decreasing',
        suffix: 'smorz.',
        end: { measure: 0, position: { num: 1, den: 4 } },
      },
    ])
    expect(warnings).toEqual([])
  })

  test('writes wording and a symbol of one direction in the order of the source', () => {
    const { measure } = read(
      inMeasure(
        '<direction>' +
          '<direction-type><dynamics><other-dynamics>dolce</other-dynamics></dynamics></direction-type>' +
          '<direction-type><symbol>noteQuarterUp</symbol></direction-type>' +
          '</direction>' +
          note('C'),
      ),
    )

    expect(measure?.texts.map(({ chunks }) => chunks)).toEqual([
      ['dolce'],
      [{ glyph: 'noteQuarterUp' }],
    ])
  })

  // The letters of "espress" end as a dynamic is spelled.
  test('reports no dynamic in wording that only ends in the letters of one', () => {
    const { measure, warnings } = read(
      inMeasure(
        direction('<dynamics><other-dynamics>espress</other-dynamics></dynamics>') + note('C'),
      ),
    )

    expect(measure?.texts).toEqual([lone('espress', 0, 1)])
    expect(warnings).toEqual([])
  })

  // The wording waits on the stop until the part is whole, and is written as
  // text once the pairing finds the stop closed nothing.
  test('writes wording at a stop that closes nothing as text, after a <backup>', () => {
    const { measure, warnings } = read(
      inMeasure(
        note('C') +
          direction('<dynamics><f/></dynamics>') +
          note('D') +
          '<backup><duration>8</duration></backup>' +
          '<direction><direction-type>' +
          '<wedge type="stop"/>' +
          '<dynamics><other-dynamics>morendo</other-dynamics></dynamics>' +
          '</direction-type></direction>',
      ),
    )

    expect(measure?.dynamics).toMatchObject([{ position: { num: 1, den: 4 }, value: 'f' }])
    expect(measure?.texts).toEqual([lone('morendo', 0, 1)])
    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner'])
  })

  test('carries wording after a stop wedge as the hairpin suffix', () => {
    const { measure, warnings } = read(
      inMeasure(
        '<direction><direction-type><wedge type="crescendo"/></direction-type></direction>' +
          note('C') +
          '<direction><direction-type>' +
          '<wedge type="stop"/>' +
          '<dynamics><other-dynamics>dolce</other-dynamics></dynamics>' +
          '</direction-type></direction>',
      ),
    )

    expect(measure?.dynamics).toEqual([
      {
        kind: 'gradual',
        position: { num: 0, den: 1 },
        wedge: 'increasing',
        suffix: 'dolce',
        end: { measure: 0, position: { num: 1, den: 4 } },
      },
    ])
    expect(warnings).toEqual([])
  })

  test('writes the closing wording onto schema-valid MNX', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<direction><direction-type><wedge type="diminuendo"/></direction-type></direction>' +
          note('C') +
          '<direction><direction-type>' +
          '<dynamics><other-dynamics>smorz.</other-dynamics></dynamics>' +
          '<wedge type="stop"/>' +
          '</direction-type></direction>',
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics).toHaveLength(1)
    expect(mnx.parts[0]?.measures[0]?.dynamics?.[0]).toMatchObject({
      type: 'gradual',
      suffix: 'smorz.',
    })
    expect(warnings).toEqual([])
  })

  // A stop that matches no start closes nothing, so the wording beside it
  // qualifies no mark.
  test('writes wording beside a stray stop as text', () => {
    const { measure, warnings } = read(
      inMeasure(
        note('C') +
          '<direction><direction-type>' +
          '<dynamics><other-dynamics>dim.</other-dynamics></dynamics>' +
          '<wedge type="stop"/>' +
          '</direction-type></direction>',
      ),
    )

    expect(measure?.dynamics).toEqual([])
    expect(measure?.texts).toEqual([lone('dim.')])
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin stops where none had started, and is not carried over.',
    ])
  })

  // The words are written at a closing edge, so they stay with that edge even
  // where it closes nothing. They are not carried on to the next mark, which
  // the source wrote for itself.
  test('keeps wording at a stray stop off the mark that follows it', () => {
    const { measure, warnings } = read(
      inMeasure(
        note('C') +
          '<direction><direction-type>' +
          '<dynamics><other-dynamics>dim.</other-dynamics></dynamics>' +
          '<wedge type="stop"/>' +
          '<dynamics><p/></dynamics>' +
          '</direction-type></direction>',
      ),
    )

    expect(measure?.dynamics).toEqual([
      { kind: 'immediate', position: { num: 1, den: 4 }, value: 'p' },
    ])
    expect(measure?.texts).toEqual([lone('dim.')])
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin stops where none had started, and is not carried over.',
    ])
  })

  // A source can word both edges of one hairpin. The suffix set where it
  // started stays, and the closing words are a text of their own.
  test('writes closing wording as text when the hairpin already has a suffix', () => {
    const { measure, warnings } = read(
      inMeasure(
        '<direction><direction-type>' +
          '<wedge type="crescendo"/>' +
          '<dynamics><other-dynamics> molto</other-dynamics></dynamics>' +
          '</direction-type></direction>' +
          note('C') +
          '<direction><direction-type>' +
          '<dynamics><other-dynamics>cresc.</other-dynamics></dynamics>' +
          '<wedge type="stop"/>' +
          '</direction-type></direction>',
      ),
    )

    expect(measure?.dynamics).toEqual([
      {
        kind: 'gradual',
        position: { num: 0, den: 1 },
        wedge: 'increasing',
        suffix: 'molto',
        end: { measure: 0, position: { num: 1, den: 4 } },
      },
    ])
    expect(measure?.texts).toEqual([lone('cresc.')])
    expect(warnings).toEqual([])
  })

  test('writes wording after the stop as text when the hairpin already has a suffix', () => {
    const { measure, warnings } = read(
      inMeasure(
        '<direction><direction-type>' +
          '<wedge type="crescendo"/>' +
          '<dynamics><other-dynamics> molto</other-dynamics></dynamics>' +
          '</direction-type></direction>' +
          note('C') +
          '<direction><direction-type>' +
          '<wedge type="stop"/>' +
          '<dynamics><other-dynamics>sempre</other-dynamics></dynamics>' +
          '</direction-type></direction>',
      ),
    )

    expect(measure?.dynamics).toEqual([
      {
        kind: 'gradual',
        position: { num: 0, den: 1 },
        wedge: 'increasing',
        suffix: 'molto',
        end: { measure: 0, position: { num: 1, den: 4 } },
      },
    ])
    expect(measure?.texts).toEqual([lone('sempre')])
    expect(warnings).toEqual([])
  })

  // A source can word both sides of one closing edge. The hairpin takes the
  // first, since one mark carries one suffix, and the second is a text.
  test('writes the second wording at one closing edge as text', () => {
    const { measure, warnings } = read(
      inMeasure(
        '<direction><direction-type><wedge type="crescendo"/></direction-type></direction>' +
          note('C') +
          '<direction><direction-type>' +
          '<dynamics><other-dynamics>dim.</other-dynamics></dynamics>' +
          '<wedge type="stop"/>' +
          '<dynamics><other-dynamics>poco</other-dynamics></dynamics>' +
          '</direction-type></direction>',
      ),
    )

    expect(measure?.dynamics).toEqual([
      {
        kind: 'gradual',
        position: { num: 0, den: 1 },
        wedge: 'increasing',
        suffix: 'dim.',
        end: { measure: 0, position: { num: 1, den: 4 } },
      },
    ])
    expect(measure?.texts).toEqual([lone('poco')])
    expect(warnings).toEqual([])
  })

  // MusicXML allows <dynamics> more than once in one <direction-type>, so
  // the wording and the mark it opens may sit in sibling blocks.
  test('carries wording onto the mark in a sibling dynamics block', () => {
    const { measure, warnings } = read(
      inMeasure(
        '<direction><direction-type>' +
          '<dynamics><other-dynamics>sempre </other-dynamics></dynamics>' +
          '<dynamics><f/></dynamics>' +
          '</direction-type></direction>' +
          note('C'),
      ),
    )

    expect(measure?.dynamics).toEqual([
      { kind: 'immediate', position: { num: 0, den: 1 }, value: 'f', prefix: 'sempre' },
    ])
    expect(warnings).toEqual([])
  })

  // The attributes of a <direction-type> child are swept like any other
  // reader's: a metronome mark drawn in parentheses has no home in MNX's
  // tempo.
  test('reports a parenthesized metronome mark', () => {
    const { warnings } = read(
      inMeasure(
        direction(
          '<metronome parentheses="yes"><beat-unit>quarter</beat-unit>' +
            '<per-minute>120</per-minute></metronome>',
        ) + note('C'),
      ),
    )

    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:attribute'])
    expect(warnings[0]?.message).toBe(
      'The "parentheses" attribute of a <metronome> cannot be expressed in MNX.',
    )
  })

  // The circle of niente is drawn at a hairpin's point. A crescendo's point
  // is where it starts, which MNX states as the hairpin's value. A
  // diminuendo's is where it ends, and MNX states no level a hairpin ends at.
  describe('niente', () => {
    function hairpin(start: string, stop: string): string {
      return inMeasure(direction(`<wedge ${start}/>`) + note('C') + direction(`<wedge ${stop}/>`))
    }

    test('writes a crescendo from niente as starting at n', () => {
      const { mnx, warnings } = convertValid(
        hairpin('type="crescendo" niente="yes"', 'type="stop"'),
      )

      expect(mnx.parts[0]?.measures[0]?.dynamics?.[0]).toMatchObject({
        type: 'gradual',
        wedgeType: 'increasing',
        value: 'n',
      })
      expect(warnings).toEqual([])
    })

    test.each([
      ['on the stop', 'type="diminuendo"', 'type="stop" niente="yes"'],
      ['on the start of a diminuendo', 'type="diminuendo" niente="yes"', 'type="stop"'],
    ])('reports a diminuendo to niente stated %s', (_where, start, stop) => {
      const { mnx, warnings } = convertValid(hairpin(start, stop))

      expect(mnx.parts[0]?.measures[0]?.dynamics?.[0]).toMatchObject({
        type: 'gradual',
        wedgeType: 'decreasing',
      })
      expect(mnx.parts[0]?.measures[0]?.dynamics?.[0]).not.toHaveProperty('value')
      expect(warnings.map((w) => [w.code, w.attribute, w.message])).toEqual([
        [
          'unrepresentable:attribute',
          'niente',
          'The niente circle at the end of a <wedge> cannot be expressed in MNX, ' +
            'which states only the level a hairpin starts from.',
        ],
      ])
    })

    test('reports a diminuendo to niente stated on both ends once', () => {
      const { warnings } = convertValid(
        hairpin('type="diminuendo" niente="yes"', 'type="stop" niente="yes"'),
      )

      expect(warnings.map((w) => [w.code, w.attribute])).toEqual([
        ['unrepresentable:attribute', 'niente'],
      ])
    })

    test.each([
      [
        'closing a crescendo',
        hairpin('type="crescendo"', 'type="stop" niente="yes"'),
        'A <wedge> closing a crescendo',
      ],
      [
        'partway along a hairpin',
        inMeasure(
          direction('<wedge type="crescendo"/>') +
            note('C') +
            direction('<wedge type="continue" niente="yes"/>') +
            note('D') +
            direction('<wedge type="stop"/>'),
        ),
        'A <wedge> partway along a hairpin',
      ],
    ])(
      'reports niente on a <wedge> %s as one MusicXML does not define',
      (_where, source, opening) => {
        const { mnx, warnings } = convertValid(source)

        expect(mnx.parts[0]?.measures[0]?.dynamics?.[0]).not.toHaveProperty('value')
        expect(warnings.map((w) => [w.code, w.attribute, w.message])).toEqual([
          [
            'unresolved:attribute-value',
            'niente',
            `${opening} states niente "yes", which MusicXML defines only where a crescendo ` +
              'starts or a diminuendo stops, so it is not carried over.',
          ],
        ])
      },
    )

    // The hairpin's own warning says it is not carried over, its circle with it.
    test.each([
      [
        'an unclosed diminuendo',
        inMeasure(direction('<wedge type="diminuendo" niente="yes"/>') + note('C')),
      ],
      [
        'a stop with no start',
        inMeasure(note('C') + direction('<wedge type="stop" niente="yes"/>')),
      ],
      [
        'a hairpin of no length',
        inMeasure(
          direction('<wedge type="diminuendo" niente="yes"/>') +
            direction('<wedge type="stop" niente="yes"/>') +
            note('C'),
        ),
      ],
      [
        'a hairpin of an unknown type',
        hairpin('type="bogus" niente="yes"', 'type="stop" niente="yes"'),
      ],
    ])('adds no niente warning to %s', (_what, source) => {
      const { warnings } = convertValid(source)

      expect(warnings).toHaveLength(1)
      expect(warnings[0]?.attribute).not.toBe('niente')
    })

    test('reads niente="no" as a hairpin drawn without the circle', () => {
      const { mnx, warnings } = convertValid(
        hairpin('type="crescendo" niente="no"', 'type="stop" niente="no"'),
      )

      expect(mnx.parts[0]?.measures[0]?.dynamics?.[0]).not.toHaveProperty('value')
      expect(warnings).toEqual([])
    })

    test('reports a niente value MusicXML does not define', () => {
      const { mnx, warnings } = convertValid(
        hairpin('type="crescendo" niente="maybe"', 'type="stop"'),
      )

      expect(mnx.parts[0]?.measures[0]?.dynamics?.[0]).not.toHaveProperty('value')
      expect(warnings.map((w) => [w.code, w.message])).toEqual([
        [
          'unresolved:attribute-value',
          'A <wedge> of niente "maybe" is not one MusicXML defines, ' +
            'so the hairpin is drawn without the circle.',
        ],
      ])
    })
  })

  test('writes the hairpin wording onto schema-valid MNX', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        '<direction><direction-type>' +
          '<dynamics><other-dynamics>dim. </other-dynamics></dynamics>' +
          '<wedge type="diminuendo"/>' +
          '</direction-type></direction>' +
          note('C') +
          '<direction><direction-type><wedge type="stop"/></direction-type></direction>',
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics?.[0]).toMatchObject({
      type: 'gradual',
      prefix: 'dim.',
    })
    expect(warnings).toEqual([])
  })

  // The wording opens the mark that follows it. Where that mark is one the
  // converter passes over, the words go with it rather than sliding onto the
  // next mark along, which the source never stood them in front of.
  test('reports wording qualifying a mark that is not converted', () => {
    const { measure, warnings } = read(
      inMeasure(
        direction('<dynamics><other-dynamics>più </other-dynamics><fffffff/><p/></dynamics>') +
          note('C'),
      ),
    )

    expect(measure?.dynamics[0]).toMatchObject({ value: 'p' })
    expect(measure?.dynamics[0]?.prefix).toBeUndefined()
    expect(warnings.map((w) => w.message)).toEqual([
      'A dynamic wording of "più" is not converted yet, because the "fffffff" it qualifies is not.',
      'A dynamic of "fffffff" is not converted yet.',
    ])
  })

  // An element naming a glyph and holding no text is a mark drawn as that
  // glyph alone, which is notation, not an empty element to pass over. The
  // letters the glyph draws say which mark it is.
  test.each([
    ['dynamicPP', { type: 'immediate', value: 'pp', glyphs: ['dynamicPP'] }],
    ['dynamicMF', { type: 'immediate', value: 'mf', glyphs: ['dynamicMF'] }],
    ['dynamicForte', { type: 'immediate', value: 'f', glyphs: ['dynamicForte'] }],
    ['dynamicNiente', { type: 'immediate', value: 'n', glyphs: ['dynamicNiente'] }],
    ['dynamicSforzatoFF', { type: 'accent', value: 'ff', glyphs: ['dynamicSforzatoFF'] }],
    ['dynamicFortePiano', { type: 'accent', value: 'f', residualValue: 'p' }],
  ])('reads a mark drawn only as the glyph %s', (glyph, written) => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        direction(`<dynamics><other-dynamics smufl="${glyph}"></other-dynamics></dynamics>`) +
          note('C'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics).toMatchObject([written])
    expect(warnings).toEqual([])
  })

  // A source can draw one mark as several glyphs, one per letter.
  test.each([
    [['dynamicForte', 'dynamicForte'], { type: 'immediate', value: 'ff' }],
    [['dynamicMezzo', 'dynamicForte'], { type: 'immediate', value: 'mf' }],
    [['dynamicSforzando', 'dynamicForte', 'dynamicZ'], { type: 'accent', value: 'f' }],
  ])('reads the glyphs %j as one mark', (glyphs, written) => {
    const pieces = glyphs.map((glyph) => `<other-dynamics smufl="${glyph}"/>`).join('')
    const { mnx, warnings } = convertValid(
      inMeasure(direction(`<dynamics>${pieces}</dynamics>`) + note('C')),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics).toMatchObject([{ ...written, glyphs }])
    expect(warnings).toEqual([])
  })

  test('reads glyphs written with layout whitespace as one mark', () => {
    const piece = '<other-dynamics smufl="dynamicForte">\n  </other-dynamics>'
    const { mnx } = convertValid(
      inMeasure(direction(`<dynamics>${piece}${piece}</dynamics>`) + note('C')),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics).toMatchObject([{ value: 'ff' }])
  })

  test('joins no glyph to a piece that also writes its letters', () => {
    const { mnx } = convertValid(
      inMeasure(
        direction(
          '<dynamics><other-dynamics smufl="dynamicForte">f</other-dynamics>' +
            '<other-dynamics smufl="dynamicForte"/></dynamics>',
        ) + note('C'),
      ),
    )

    // Both pieces state f at one point, so the mark is written once.
    expect(mnx.parts[0]?.measures[0]?.dynamics).toMatchObject([{ value: 'f' }])
  })

  test('carries only the glyphs of the pieces a mark takes', () => {
    const pieces = ['dynamicForte', 'dynamicForte', 'dynamicMezzo']
      .map((glyph) => `<other-dynamics smufl="${glyph}"/>`)
      .join('')
    const { mnx } = convertValid(inMeasure(direction(`<dynamics>${pieces}</dynamics>`) + note('C')))

    expect(mnx.parts[0]?.measures[0]?.dynamics).toMatchObject([
      { value: 'ff', glyphs: ['dynamicForte', 'dynamicForte'] },
    ])
  })

  test('carries a glyph that draws no letters the converter knows', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        direction('<dynamics><other-dynamics smufl="dynamicFOwn">f</other-dynamics></dynamics>') +
          note('C'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics).toMatchObject([
      { value: 'f', glyphs: ['dynamicFOwn'] },
    ])
    expect(warnings).toEqual([])
  })

  test('drops a glyph that draws other letters than the text, reporting it', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        direction('<dynamics><other-dynamics smufl="dynamicPiano">ff</other-dynamics></dynamics>') +
          note('C'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics).toStrictEqual([
      { position: { fraction: [0, 1] }, type: 'immediate', value: 'ff' },
    ])
    expect(warnings.map((w) => [w.code, w.attribute])).toEqual([
      ['inconsistent:dynamic-glyph', 'smufl'],
    ])
  })

  test.each([['dynamicMezzo'], ['dynamicCrescendoHairpin'], ['segno']])(
    'reports a mark drawn only as the glyph %s, which draws no mark',
    (glyph) => {
      const { measure, warnings } = read(
        inMeasure(
          direction(`<dynamics><other-dynamics smufl="${glyph}"></other-dynamics></dynamics>`) +
            note('C'),
        ),
      )

      expect(measure?.dynamics).toEqual([])
      expect(warnings.map((w) => [w.code, w.message])).toEqual([
        [
          'unsupported:element',
          `A dynamic drawn only as the glyph "${glyph}" is not converted yet, because the ` +
            'glyph draws no mark the converter reads.',
        ],
      ])
    },
  )

  test('reads which side of the staff an accent is placed', () => {
    const { measure } = read(
      inMeasure(
        '<direction placement="above"><direction-type><dynamics><sfz/></dynamics>' +
          '</direction-type></direction>' +
          note('C'),
      ),
    )

    expect(measure?.dynamics[0]?.placement).toBe('above')
    expect(measure?.dynamics[0]).toMatchObject({ glyphs: ['dynamicSforzato'] })
  })

  test('passes over an empty wording without reporting it', () => {
    const { measure, warnings } = read(
      inMeasure(direction('<dynamics><other-dynamics> </other-dynamics></dynamics>') + note('C')),
    )

    expect(measure?.dynamics).toEqual([])
    expect(warnings).toEqual([])
  })

  // The glyph a source names for its wording is not the group's glyph: that
  // one draws the mark itself, and overwriting it would redraw the dynamic.
  // It is a format limit: the schema has nowhere to state how the words are
  // drawn.
  test('reports the glyph named for a wording', () => {
    const { measure, warnings } = read(
      inMeasure(
        direction(
          '<dynamics><other-dynamics smufl="dynamicSforzando">più </other-dynamics>' +
            '<f/></dynamics>',
        ),
      ),
    )

    expect(measure?.dynamics[0]?.prefix).toBe('più')
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:wording-glyph'])
    expect(warnings.map((w) => w.message)).toContain(
      'The glyph named for the dynamic wording "più" is drawn as text instead, because MNX ' +
        'states a glyph for the dynamic mark, not for its wording.',
    )
  })

  test('writes the wording of a dynamic onto schema-valid MNX', () => {
    const { mnx } = convertValid(
      inMeasure(
        direction(
          '<dynamics><other-dynamics>sempre </other-dynamics><f/>' +
            '<other-dynamics> sub.</other-dynamics></dynamics>',
        ) + note('C'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics?.[0]).toEqual({
      position: { fraction: [0, 1] },
      type: 'immediate',
      value: 'f',
      prefix: 'sempre',
      suffix: 'sub.',
    })
  })
})

// "più f" and "meno p" state a level against the one before: louder or
// softer, and the level it arrives at. MNX states that as a relative dynamic,
// and the words are still drawn before the mark.
describe('a dynamic stated against the one before', () => {
  const dynamicsOf = (pieces: string) =>
    convertValid(inMeasure(direction(`<dynamics>${pieces}</dynamics>`) + note('C')))

  test.each([
    ['<other-dynamics>più </other-dynamics><f/>', 'louder', 'f', 'più'],
    ['<other-dynamics>più </other-dynamics><p/>', 'softer', 'p', 'più'],
    ['<other-dynamics>più </other-dynamics><mf/>', 'louder', 'mf', 'più'],
    ['<other-dynamics>più </other-dynamics><mp/>', 'softer', 'mp', 'più'],
    ['<other-dynamics>meno </other-dynamics><f/>', 'softer', 'f', 'meno'],
    ['<other-dynamics>meno </other-dynamics><pp/>', 'louder', 'pp', 'meno'],
    ['<other-dynamics>Più </other-dynamics><ff/>', 'louder', 'ff', 'Più'],
    ['<other-dynamics>piu </other-dynamics><f/>', 'louder', 'f', 'piu'],
    ['<other-dynamics>piú </other-dynamics><f/>', 'louder', 'f', 'piú'],
    ['<other-dynamics>poco più </other-dynamics><p/>', 'softer', 'p', 'poco più'],
  ])('reads %s as a relative dynamic', (pieces, relativeValue, value, prefix) => {
    const { mnx, warnings } = dynamicsOf(pieces)

    expect(mnx.parts[0]?.measures[0]?.dynamics).toStrictEqual([
      { position: { fraction: [0, 1] }, type: 'relative', relativeValue, value, prefix },
    ])
    expect(warnings).toEqual([])
  })

  test('carries the glyph named for the level', () => {
    const { mnx } = dynamicsOf(
      '<other-dynamics>più </other-dynamics><other-dynamics smufl="dynamicFF">ff</other-dynamics>',
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics).toMatchObject([
      { type: 'relative', value: 'ff', glyphs: ['dynamicFF'] },
    ])
  })

  test.each([
    ['wording that states no change', '<other-dynamics>sempre </other-dynamics><f/>'],
    ['più after the mark', '<f/><other-dynamics> più</other-dynamics>'],
    ['più before niente', '<other-dynamics>più </other-dynamics><n/>'],
    ['più before an accent', '<other-dynamics>più </other-dynamics><sfz/>'],
  ])('keeps a mark with %s as it is', (_, pieces) => {
    const { mnx } = dynamicsOf(pieces)

    expect(mnx.parts[0]?.measures[0]?.dynamics?.[0]?.type).not.toBe('relative')
  })
})

describe('tempo', () => {
  test('places a metronome mark on the score measure', () => {
    const { global } = read(
      inMeasure(
        direction(
          '<metronome><beat-unit>quarter</beat-unit><per-minute>120</per-minute></metronome>',
        ) + note('C'),
      ),
    )

    expect(global?.tempos).toEqual([
      { position: { num: 0, den: 1 }, value: { base: 'quarter', dots: 0 }, bpm: 120 },
    ])
  })

  test('reads a dotted beat unit', () => {
    const { global } = read(
      inMeasure(
        direction(
          '<metronome><beat-unit>quarter</beat-unit><beat-unit-dot/>' +
            '<per-minute>80</per-minute></metronome>',
        ) + note('C'),
      ),
    )

    expect(global?.tempos[0]?.value).toEqual({ base: 'quarter', dots: 1 })
  })

  // A direction type is read through a reader of its own, so a child its
  // reader passed over is reported rather than left out of the report.
  test('reports a metronome child nothing reads', () => {
    const { warnings } = read(
      inMeasure(
        direction(
          '<metronome><beat-unit>quarter</beat-unit><per-minute>60</per-minute>' +
            '<metronome-arrows/></metronome>',
        ) + note('C'),
      ),
    )

    expect(warnings.map((w) => w.message)).toContain('<metronome-arrows> is not converted yet.')
  })

  // The source states "quarter tied to eighth = 60", which is a beat unit MNX
  // has no way to state. Reading the first beat unit alone would put
  // "quarter = 60" in the output, a third away from the tempo the source
  // wrote, so the whole mark is dropped and reported instead.
  test('drops a beat unit tied to a second one, and reports it once', () => {
    const { global, warnings } = read(
      inMeasure(
        direction(
          '<metronome><beat-unit>quarter</beat-unit>' +
            '<beat-unit-tied><beat-unit>eighth</beat-unit></beat-unit-tied>' +
            '<per-minute>60</per-minute></metronome>',
        ) + note('C'),
      ),
    )

    expect(global?.tempos).toEqual([])
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:tempo'])
  })

  // The mark is dropped whole, so its parts go with it. Reporting the dot as
  // well would report one loss twice, the second time as a converter gap.
  test('reports a dropped metronome once, not once for each part of it', () => {
    const { warnings } = read(
      inMeasure(
        direction(
          '<metronome><beat-unit>quarter</beat-unit><beat-unit-dot/>' +
            '<per-minute></per-minute><metronome-arrows/></metronome>',
        ) + note('C'),
      ),
    )

    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:tempo'])
  })

  test('reports a metronome stated as one note value equalling another', () => {
    const { warnings } = read(
      inMeasure(
        direction(
          '<metronome><beat-unit>quarter</beat-unit><beat-unit>eighth</beat-unit></metronome>',
        ) + note('C'),
      ),
    )

    expect(warnings.map((w) => w.code)).toContain('unrepresentable:tempo')
  })

  test('reports a metronome stated as one note equalling another, once', () => {
    const { global, warnings } = read(
      inMeasure(
        direction(
          '<metronome><metronome-note><metronome-type>quarter</metronome-type></metronome-note>' +
            '<metronome-relation>equals</metronome-relation>' +
            '<metronome-note><metronome-type>eighth</metronome-type></metronome-note></metronome>',
        ) + note('C'),
      ),
    )

    expect(global?.tempos).toEqual([])
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:tempo'])
  })

  // Exporters leave <beat-unit> empty where the mark carries no note glyph.
  test.each(['triangle', ''])('reports rather than refuses a beat unit of "%s"', (written) => {
    const { global, warnings } = read(
      inMeasure(
        direction(
          `<metronome><beat-unit>${written}</beat-unit><per-minute>90</per-minute></metronome>`,
        ) + note('C'),
      ),
    )

    expect(global?.tempos).toEqual([])
    expect(warnings.map((w) => w.code)).toEqual(['unresolved:element-value'])
    expect(warnings[0]?.message).toContain('is not a note value')
  })

  // MusicXML's per-minute is a string that can be a descriptive word such as
  // "fast" rather than a number. MNX states a tempo as beats per minute, so
  // there is nothing to carry. The marking is valid, so the file converts.
  test('reports rather than refuses a per-minute given as descriptive text', () => {
    const { global, warnings } = read(
      inMeasure(
        direction(
          '<metronome><beat-unit>quarter</beat-unit><per-minute>fast</per-minute></metronome>',
        ) + note('C'),
      ),
    )

    expect(global?.tempos).toEqual([])
    expect(warnings.map((w) => w.code)).toContain('unrepresentable:tempo')
  })

  // MusicXML's per-minute is a string, and JavaScript reads several of its
  // spellings as numbers that the source never meant: "0x10" is a word, not
  // sixteen beats per minute. Only a plain decimal number is a tempo.
  test.each(['0x10', '0b101', '0o17', '1_000', 'Infinity', '1e3'])(
    'reports a per-minute of %s, which is not written as a decimal number',
    (written) => {
      const { global, warnings } = read(
        inMeasure(
          direction(
            `<metronome><beat-unit>quarter</beat-unit><per-minute>${written}</per-minute></metronome>`,
          ) + note('C'),
        ),
      )

      expect(global?.tempos).toEqual([])
      expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:tempo'])
    },
  )

  // The spellings a source does mean as a number, which stay carried.
  test.each([
    ['80', 80],
    ['+80', 80],
    ['.5', 0.5],
    ['76.5', 76.5],
    ['0.4', 0.4],
  ])('carries a per-minute of %s', (written, expected) => {
    const { global, warnings } = read(
      inMeasure(
        direction(
          `<metronome><beat-unit>quarter</beat-unit><per-minute>${written}</per-minute></metronome>`,
        ) + note('C'),
      ),
    )

    expect(global?.tempos[0]?.bpm).toBe(expected)
    expect(warnings).toEqual([])
  })

  // MNX's bpm is a number above zero, so zero itself has nothing to carry.
  test.each(['0', '-60'])('reports a per-minute of %s, which is not above zero', (written) => {
    const { global, warnings } = read(
      inMeasure(
        direction(
          `<metronome><beat-unit>quarter</beat-unit><per-minute>${written}</per-minute></metronome>`,
        ) + note('C'),
      ),
    )

    expect(global?.tempos).toEqual([])
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:tempo'])
  })

  // An empty <per-minute> prints the beat-unit glyph alone, with the number
  // supplied as adjacent text. It is valid, so the file converts. MNX has no
  // number to carry, so the mark is dropped.
  test('reports rather than refuses a metronome with an empty per-minute', () => {
    const { global, warnings } = read(
      inMeasure(
        direction(
          '<metronome><beat-unit>quarter</beat-unit><per-minute></per-minute></metronome>',
        ) + note('C'),
      ),
    )

    expect(global?.tempos).toEqual([])
    expect(warnings.map((w) => w.code)).toContain('unrepresentable:tempo')
    // Reported as the missing number it is, rather than as a tempo written
    // in a word the converter cannot read.
    expect(warnings[0]?.message).toBe(
      'A <metronome> with no beats-per-minute number cannot be expressed in MNX, ' +
        'which states a tempo as beats per minute.',
    )
  })

  // The mark is dropped whole, so each reason is reported at the <metronome>,
  // whichever child gives it.
  test.each([
    ['an empty per-minute', '<beat-unit>quarter</beat-unit>\n<per-minute></per-minute>'],
    ['a per-minute of zero', '<beat-unit>quarter</beat-unit>\n<per-minute>0</per-minute>'],
    ['a beat unit that is no note value', '\n<beat-unit></beat-unit><per-minute>60</per-minute>'],
  ])('reports a metronome with %s at the metronome', (_what, body) => {
    const { warnings } = read(inMeasure(direction(`<metronome>${body}</metronome>`) + note('C')))

    expect(warnings.map((w) => [w.element, w.context.line])).toEqual([['metronome', 1]])
  })

  // MNX states beats per minute as a number, so a source that writes a
  // fraction of one is carried as it stands.
  test('carries a fractional per-minute as it is written', () => {
    const { global, warnings } = read(
      inMeasure(
        direction(
          '<metronome><beat-unit>half</beat-unit><per-minute>63.5</per-minute></metronome>',
        ) + note('C'),
      ),
    )

    expect(global?.tempos[0]?.bpm).toBe(63.5)
    expect(warnings).toEqual([])
  })

  test('writes a fractional tempo onto schema-valid MNX', () => {
    const { mnx } = convertValid(
      inMeasure(
        direction(
          '<metronome><beat-unit>quarter</beat-unit><per-minute>76.5</per-minute></metronome>',
        ) + note('C'),
      ),
    )

    expect(JSON.stringify(mnx)).toContain('"bpm":76.5')
  })

  test('carries a per-minute below one half', () => {
    const { global, warnings } = read(
      inMeasure(
        direction(
          '<metronome><beat-unit>quarter</beat-unit><per-minute>0.4</per-minute></metronome>',
        ) + note('C'),
      ),
    )

    expect(global?.tempos[0]?.bpm).toBe(0.4)
    expect(warnings).toEqual([])
  })
})

// A segno is the point a D.S. jumps back to. It sits between the notes like a
// tempo, and belongs to the score's measure, not the part it is written in.
describe('segno', () => {
  test('puts a segno on the score measure at where it is written', () => {
    const { global, warnings } = read(inMeasure(note('C') + direction('<segno/>') + note('D')))

    // Written after the first quarter, so a quarter into the measure.
    expect(global?.segno).toEqual({ location: { num: 1, den: 4 }, glyph: undefined })
    expect(warnings).toEqual([])
  })

  test('leaves the segno unset where the measure has none', () => {
    const { global } = read(inMeasure(note('C')))

    expect(global?.segno).toBeUndefined()
  })

  test('keeps the specific glyph the source names', () => {
    const { global } = read(inMeasure(direction('<segno smufl="segnoSerpent1"/>') + note('C')))

    expect(global?.segno).toEqual({ location: { num: 0, den: 1 }, glyph: 'segnoSerpent1' })
  })

  test('keeps the color the source draws the sign in', () => {
    const { global, warnings } = read(inMeasure(direction('<segno color="#FF0000"/>') + note('C')))

    expect(global?.segno?.color).toBe('#FF0000')
    expect(warnings).toEqual([])
  })

  // MusicXML writes an alpha channel first, as #AARRGGBB. An alpha of FF is
  // fully opaque, which is what a color without one already means.
  test('converts a fully opaque alpha as the plain color it is', () => {
    const { global, warnings } = read(
      inMeasure(direction('<segno color="#FFFF0000"/>') + note('C')),
    )

    expect(global?.segno?.color).toBe('#FF0000')
    expect(warnings).toEqual([])
  })

  // MNX states no form for an alpha channel, so a translucent color is
  // converted opaque and the alpha is reported.
  test('reports an alpha channel and converts the color opaque', () => {
    const { global, warnings } = read(
      inMeasure(direction('<segno color="#80FF0000"/>') + note('C')),
    )

    expect(global?.segno?.color).toBe('#FF0000')
    expect(warnings.map((w) => [w.code, w.element, w.attribute])).toEqual([
      ['unrepresentable:color', 'segno', 'color'],
    ])
  })

  test.each(['red', 'x#FF0000', 'x#FFFF0000', '#FFFF00000'])(
    'reports a color of "%s", which is not a MusicXML color, converting none',
    (written) => {
      const { global, warnings } = read(
        inMeasure(direction(`<segno color="${written}"/>`) + note('C')),
      )

      expect(global?.segno?.color).toBeUndefined()
      expect(warnings.map((w) => [w.code, w.element, w.attribute])).toEqual([
        ['unresolved:attribute-value', 'segno', 'color'],
      ])
    },
  )

  // MNX draws one segno per measure, so a second at another point is reported
  // and the first kept.
  test('reports a second segno at a different point in the measure', () => {
    const { global, warnings } = read(
      inMeasure(direction('<segno/>') + note('C') + '\n' + direction('<segno/>') + note('D')),
    )

    expect(global?.segno).toEqual({ location: { num: 0, den: 1 }, glyph: undefined })
    expect(warnings.map((w) => w.element)).toEqual(['segno'])
    expect(warnings[0]?.context.line).toBe(2)
    expect(warnings[0]?.message).toContain('more than one segno')
  })

  // Two written at the same point are the same mark, so nothing is lost and
  // nothing is reported.
  test('says nothing about two segnos written at the same point', () => {
    const { warnings } = read(inMeasure(direction('<segno/>') + direction('<segno/>') + note('C')))

    expect(warnings).toEqual([])
  })

  // Two at the same point drawn differently are two claims about the one sign
  // MNX states, not a restatement, so the second is reported like one at
  // another point.
  test('reports a second segno at the same point drawn in another color', () => {
    const { global, warnings } = read(
      inMeasure(direction('<segno color="#FF0000"/>') + direction('<segno/>') + note('C')),
    )

    expect(global?.segno?.color).toBe('#FF0000')
    expect(warnings.map((w) => w.element)).toEqual(['segno'])
    expect(warnings[0]?.message).toContain('more than one segno')
  })

  test('reports a second segno at the same point drawn as another glyph', () => {
    const { global, warnings } = read(
      inMeasure(direction('<segno smufl="segnoSerpent1"/>') + direction('<segno/>') + note('C')),
    )

    expect(global?.segno?.glyph).toBe('segnoSerpent1')
    expect(warnings.map((w) => w.element)).toEqual(['segno'])
    expect(warnings[0]?.message).toContain('more than one segno')
  })

  test('writes a segno the spec schema accepts', () => {
    const { mnx } = convertValid(inMeasure(direction('<segno/>') + note('C')))

    expect(mnx.global.measures[0]?.segno).toEqual({ location: { fraction: [0, 1] } })
  })

  test('writes a segno with its color the spec schema accepts', () => {
    const { mnx } = convertValid(inMeasure(direction('<segno color="#FF0000"/>') + note('C')))

    expect(mnx.global.measures[0]?.segno).toEqual({
      location: { fraction: [0, 1] },
      color: '#FF0000',
    })
  })
})

// The coda sign belongs to the score's measure, like a segno.
describe('coda', () => {
  test('puts a coda on the score measure where the direction sits', () => {
    const { global, warnings } = read(inMeasure(note('C') + direction('<coda/>')))

    expect(global?.coda).toEqual({ location: { num: 1, den: 4 } })
    expect(warnings).toEqual([])
  })

  test('keeps the glyph and color the source draws it with', () => {
    const { global, warnings } = read(
      inMeasure(direction('<coda smufl="codaSquare" color="#00FF00"/>') + note('C')),
    )

    expect(global?.coda).toEqual({
      location: { num: 0, den: 1 },
      glyph: 'codaSquare',
      color: '#00FF00',
    })
    expect(warnings).toEqual([])
  })

  test('leaves the coda unset where the measure has none', () => {
    const { global } = read(inMeasure(note('C')))

    expect(global?.coda).toBeUndefined()
  })

  test('reports a second coda at a different point in the measure', () => {
    const { global, warnings } = read(
      inMeasure(direction('<coda/>') + note('C') + '\n' + direction('<coda/>')),
    )

    expect(global?.coda).toEqual({ location: { num: 0, den: 1 } })
    expect(warnings.map((w) => [w.code, w.element, w.context.line])).toEqual([
      ['unrepresentable:element', 'coda', 2],
    ])
    expect(warnings[0]?.message).toContain('more than one coda')
  })

  test('reports a second coda drawn differently at the same point', () => {
    const { warnings } = read(inMeasure(direction('<coda/><coda smufl="codaSquare"/>')))

    expect(warnings.map((w) => w.element)).toEqual(['coda'])
  })

  // The name a <sound coda> gives the sign. MNX's coda has no label.
  test('reports the name the source gives the coda as a format limit', () => {
    const { global, warnings } = read(
      inMeasure(
        '<direction><direction-type><coda/></direction-type><sound coda="c1"/></direction>' +
          note('C'),
      ),
    )

    expect(global?.coda).toEqual({ location: { num: 0, den: 1 } })
    expect(warnings).toMatchObject([
      {
        code: 'unrepresentable:attribute',
        message: 'The "coda" of a <sound> cannot be expressed in MNX.',
        element: 'sound',
        attribute: 'coda',
      },
    ])
  })

  test('writes a coda the spec schema accepts', () => {
    const { mnx } = convertValid(
      inMeasure(direction('<coda smufl="codaSquare" color="#00FF00"/>') + note('C')),
    )

    expect(mnx.global.measures[0]?.coda).toEqual({
      location: { fraction: [0, 1] },
      glyph: 'codaSquare',
      color: '#00FF00',
    })
  })
})

// The navigation a <sound> carries. A <sound fine> is where a D.S. or D.C.
// repeat stops; a <sound dalsegno> is the jump back to the segno, a <sound
// dacapo> the jump back to the start and a <sound tocoda> the jump on to the
// coda. All belong to the score's measure, like a segno, at the point the
// <sound> is written.
describe('sound navigation', () => {
  test('puts a fine on the score measure where the <sound fine> sits', () => {
    const { global, warnings } = read(inMeasure(note('C') + '<sound fine="yes"/>'))

    // Written after the first quarter, so a quarter into the measure.
    expect(global?.fine).toEqual({ location: { num: 1, den: 4 } })
    expect(warnings).toEqual([])
  })

  test('reads a <sound fine> written inside a direction', () => {
    const { global, warnings } = read(
      inMeasure(note('C') + '<direction><sound fine="yes"/></direction>'),
    )

    expect(global?.fine).toEqual({ location: { num: 1, den: 4 } })
    expect(warnings).toEqual([])
  })

  describe('the color of a Fine', () => {
    const fine = (words: string, sound = 'fine="yes"') =>
      convertValid(
        inMeasure(
          note('C') +
            `<direction><direction-type>${words}</direction-type><sound ${sound}/></direction>`,
        ),
      )
    const reported = ({ warnings }: ReturnType<typeof fine>) =>
      warnings.map((w) => [w.code, w.element, w.attribute])
    const WORDING = ['unrepresentable:jump-wording', 'words', undefined]
    const LOST = ['unrepresentable:attribute', 'words', 'color']

    test('is the color of the words that draw it, in lower case', () => {
      const converted = fine('<words color="#FF0000">Fi</words><words color="#ff0000">ne</words>')

      expect(converted.mnx.global.measures[0]?.fine).toStrictEqual({
        location: { fraction: [1, 4] },
        color: '#ff0000',
      })
      expect(reported(converted)).toEqual([WORDING])
    })

    test('is read from words with a blank one beside them', () => {
      const converted = fine('<words> </words><words color="#FF0000">Fine</words>')

      expect(converted.mnx.global.measures[0]?.fine?.color).toBe('#ff0000')
      expect(reported(converted)).toEqual([WORDING])
    })

    test.each([
      ['differ', '<words color="#FF0000">Fi</words><words color="#00FF00">ne</words>', 2],
      ['are not all colored', '<words color="#FF0000">Fi</words><words>ne</words>', 1],
    ])('is reported where the words %s', (_, words, count) => {
      const converted = fine(words)

      expect(converted.mnx.global.measures[0]?.fine).toStrictEqual({
        location: { fraction: [1, 4] },
      })
      expect(reported(converted)).toEqual([WORDING, ...Array.from({ length: count }, () => LOST)])
    })

    // MNX states no color on a jump.
    test('is reported where the words draw a jump too', () => {
      const converted = fine('<words color="#FF0000">Fine</words>', 'fine="yes" dacapo="yes"')

      expect(converted.mnx.global.measures[0]?.fine?.color).toBeUndefined()
      expect(reported(converted)).toEqual([WORDING, LOST])
    })

    test('is not disputed by a part that restates the Fine with no color', () => {
      const part = (id: string, color: string) =>
        `<part id="${id}"><measure number="1"><attributes><divisions>4</divisions></attributes>` +
        note('C') +
        `<direction><direction-type><words${color}>Fine</words></direction-type>` +
        '<sound fine="yes"/></direction></measure></part>'
      const { mnx, warnings } = convertValid(
        `<score-partwise>${part('P1', ' color="#FF0000"')}${part('P2', '')}</score-partwise>`,
      )

      expect(mnx.global.measures[0]?.fine?.color).toBe('#ff0000')
      expect(new Set(warnings.map((w) => w.code))).toEqual(
        new Set(['unrepresentable:jump-wording']),
      )
    })

    test('is reported where the score draws one Fine in two colors', () => {
      const colored = (color: string) =>
        `<direction><direction-type><words color="${color}">Fine</words></direction-type>` +
        '<sound fine="yes"/></direction>'
      const { mnx, warnings } = convertValid(
        inMeasure(note('C') + colored('#FF0000') + colored('#00FF00')),
      )

      expect(mnx.global.measures[0]?.fine?.color).toBe('#ff0000')
      expect(warnings.map((w) => w.code)).toEqual([
        'unrepresentable:jump-wording',
        'unrepresentable:jump-wording',
        'unrepresentable:element',
      ])
    })
  })

  test('leaves the fine unset where the measure has none', () => {
    const { global } = read(inMeasure(note('C')))

    expect(global?.fine).toBeUndefined()
  })

  // MusicXML writes the fine as "yes", or as the number of divisions the final
  // note sounds for. The number is playback, and the Fine it marks is the
  // notation, so the mark converts and the number is passed over.
  // Every spelling of a decimal XML allows, since the source picks one.
  test.each(['8', '12', '7.5', '8.', '.5', '.25', '+8'])(
    'puts a fine on the measure for a <sound fine> written as "%s"',
    (duration) => {
      const { global, warnings } = read(inMeasure(note('C') + `<sound fine="${duration}"/>`))

      expect(global?.fine).toEqual({ location: { num: 1, den: 4 } })
      expect(warnings).toEqual([])
    },
  )

  test.each(['8x', 'x8', '-8'])('reports a <sound fine> written as "%s"', (written) => {
    const { global, warnings } = read(inMeasure(note('C') + `<sound fine="${written}"/>`))

    expect(global?.fine).toBeUndefined()
    expect(warnings.map((w) => w.code)).toEqual(['unresolved:attribute-value'])
  })

  // Anything else is a value MusicXML does not define for the attribute.
  // Reading a Fine out of it would mark the piece as ending where the source
  // did not say it does, so it is reported and no Fine is written.
  test('reports a <sound fine> whose value is neither "yes" nor a duration', () => {
    const { global, warnings } = read(inMeasure(note('C') + '<sound fine="no"/>'))

    expect(global?.fine).toBeUndefined()
    expect(warnings).toMatchObject([
      {
        code: 'unresolved:attribute-value',
        message: 'The "fine" of a <sound> is "no", which is neither "yes" nor a duration.',
        element: 'sound',
        attribute: 'fine',
      },
    ])
  })

  test('puts a jump of type segno on the measure for a <sound dalsegno>', () => {
    const { global, warnings } = read(
      inMeasure(direction('<segno/>') + note('C') + '<sound dalsegno="segno"/>'),
    )

    expect(global?.jump).toEqual({ location: { num: 1, den: 4 }, type: 'segno' })
    expect(warnings).toEqual([])
  })

  test('leaves the jump unset where the measure has none', () => {
    const { global } = read(inMeasure(note('C')))

    expect(global?.jump).toBeUndefined()
  })

  // A <sound> is written either on its own or inside a <direction>, which is
  // where an exporter puts it beside the words that draw the instruction. The
  // two go by different paths.
  test('takes the jump from a <sound dalsegno> written inside a <direction>', () => {
    const { global } = read(
      inMeasure(
        direction('<segno/>') +
          note('C') +
          '<direction><direction-type><segno/></direction-type>' +
          '<sound dalsegno="segno"/></direction>',
      ),
    )

    expect(global?.jump).toEqual({ location: { num: 1, den: 4 }, type: 'segno' })
    expect(global?.segno?.location).toEqual({ num: 0, den: 1 })
  })

  // MNX states one fine per measure, so a second at another point is reported
  // and the first kept.
  test('reports a second fine at a different point in the measure', () => {
    const { global, warnings } = read(
      inMeasure('<sound fine="yes"/>' + note('C') + '\n<sound fine="yes"/>'),
    )

    expect(global?.fine).toEqual({ location: { num: 0, den: 1 } })
    expect(warnings.map((w) => [w.element, w.attribute])).toEqual([['sound', 'fine']])
    expect(warnings[0]?.context.line).toBe(2)
    expect(warnings[0]?.message).toContain('more than one fine')
  })

  test('says nothing about two fines written at the same point', () => {
    const { global, warnings } = read(
      inMeasure('<sound fine="yes"/><sound fine="yes"/>' + note('C')),
    )

    expect(global?.fine).toEqual({ location: { num: 0, den: 1 } })
    expect(warnings).toEqual([])
  })

  test('reports a second jump at a different point in the measure', () => {
    const { global, warnings } = read(
      inMeasure(
        '<sound dalsegno="segno"/>' +
          note('C') +
          direction('<segno/>') +
          note('D') +
          '\n<sound dalsegno="segno"/>',
      ),
    )

    expect(global?.jump).toEqual({ location: { num: 0, den: 1 }, type: 'segno' })
    expect(warnings.map((w) => [w.element, w.attribute])).toEqual([['sound', 'dalsegno']])
    expect(warnings[0]?.context.line).toBe(2)
    expect(warnings[0]?.message).toContain('more than one jump')
  })

  // A jump carries other playback the output cannot hold; the jump converts
  // and the rest is still reported.
  test('reports the playback a <sound dalsegno> carries besides the jump', () => {
    const { global, warnings } = read(
      inMeasure(direction('<segno/>') + note('C') + '<sound dalsegno="segno" dynamics="54"/>'),
    )

    expect(global?.jump).toEqual({ location: { num: 1, den: 4 }, type: 'segno' })
    expect(warnings.map((w) => w.message)).toEqual([
      'The "dynamics" of a <sound> cannot be expressed in MNX.',
    ])
  })

  // A <sound dynamics> is a playback velocity, and the schema's perform
  // options hold nothing. The <dynamics> element of the same name does have a
  // home.
  test('reports a <sound dynamics> as a velocity MNX cannot state', () => {
    const { warnings } = read(inMeasure(note('C') + '<sound dynamics="71"/>'))

    expect(warnings).toMatchObject([
      {
        code: 'unrepresentable:attribute',
        message: 'The "dynamics" of a <sound> cannot be expressed in MNX.',
        element: 'sound',
        attribute: 'dynamics',
      },
    ])
  })

  // The rest of the playback the schema has nowhere for: the stereo field and
  // the height above the listener, the three piano pedals, the plucking, and
  // the name a segno is called by.
  test('reports the playback a <sound> carries that MNX cannot state', () => {
    const carried =
      'pan="0" elevation="0" damper-pedal="yes" soft-pedal="no" ' +
      'sostenuto-pedal="no" pizzicato="yes" segno="A"'
    const { warnings } = read(inMeasure(note('C') + `<sound ${carried}/>`))

    expect(warnings.map((w) => w.code)).toEqual(Array<string>(7).fill('unrepresentable:attribute'))
    expect(warnings.map((w) => w.attribute)).toEqual([
      'pan',
      'elevation',
      'damper-pedal',
      'soft-pedal',
      'sostenuto-pedal',
      'pizzicato',
      'segno',
    ])
  })

  // MNX draws every tempo it states, and this one is not drawn.
  test('reports a <sound tempo> as a format limit', () => {
    const { warnings } = read(inMeasure(note('C') + '<sound tempo="100"/>'))

    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:attribute'])
  })

  test('puts a jump of type dc on the measure for a <sound dacapo>', () => {
    const { global, warnings } = read(inMeasure(note('C') + '<sound dacapo="yes"/>'))

    expect(global?.jump).toEqual({ location: { num: 1, den: 4 }, type: 'dc' })
    expect(warnings).toEqual([])
  })

  test('takes the jump from a <sound dacapo> written inside a <direction>', () => {
    const { global, warnings } = read(
      inMeasure(
        note('C') +
          '<direction><direction-type><words>D.C.</words></direction-type>' +
          '<sound dacapo="yes"/></direction>',
      ),
    )

    expect(global?.jump).toEqual({ location: { num: 1, den: 4 }, type: 'dc' })
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:jump-wording'])
  })

  // "no" says there is no jump, which loses nothing.
  test('reads a <sound dacapo="no"> as no jump', () => {
    const { global, warnings } = read(inMeasure(note('C') + '<sound dacapo="no"/>'))

    expect(global?.jump).toBeUndefined()
    expect(warnings).toEqual([])
  })

  // A yes-no value is a token, which XML allows spaces around.
  test('reads a <sound dacapo> written with spaces around "yes"', () => {
    const { global, warnings } = read(inMeasure(note('C') + '<sound dacapo=" yes "/>'))

    expect(global?.jump?.type).toBe('dc')
    expect(warnings).toEqual([])
  })

  // The same jump stated twice at one point is one mark.
  test('says nothing of the same jump stated twice at one point', () => {
    const { global, warnings } = read(
      inMeasure(
        note('C') +
          '<sound dacapo="yes"/>' +
          '<direction><direction-type><words>D.C.</words></direction-type>' +
          '<sound dacapo="yes"/></direction>',
      ),
    )

    expect(global?.jump?.type).toBe('dc')
    expect(warnings.map((w) => w.code)).toEqual(['unrepresentable:jump-wording'])
  })

  test('reports a <sound dacapo> whose value is neither "yes" nor "no"', () => {
    const { global, warnings } = read(inMeasure(note('C') + '<sound dacapo="twice"/>'))

    expect(global?.jump).toBeUndefined()
    expect(warnings).toMatchObject([
      {
        code: 'unresolved:attribute-value',
        message: 'The "dacapo" of a <sound> is "twice", which is neither "yes" nor "no".',
        element: 'sound',
        attribute: 'dacapo',
      },
    ])
  })

  // The attribute names the coda to go on to. MNX's jump has no target: the
  // score's coda is where it goes.
  test('puts a jump of type toCoda on the measure for a <sound tocoda>', () => {
    const { global, warnings } = read(
      inMeasure(direction('<coda/>') + note('C') + '<sound tocoda="coda"/>'),
    )

    expect(global?.jump).toEqual({ location: { num: 1, den: 4 }, type: 'toCoda' })
    expect(warnings).toEqual([])
  })

  // A coda glyph beside the words is how a source draws "To Coda". It is the
  // jump's drawing, not the sign the jump goes to.
  test('reads a coda drawn with a <sound tocoda> as part of the jump', () => {
    const warnings = new WarningCollector()
    const score = readValid(
      '<score-partwise><part id="P1">' +
        '<measure number="1"><attributes><divisions>4</divisions></attributes>' +
        note('C') +
        '<direction><direction-type><words>To</words></direction-type>' +
        '<direction-type><coda/></direction-type><sound tocoda="coda"/></direction>' +
        '</measure>' +
        `<measure number="2">${direction('<coda/>')}${note('C')}</measure>` +
        '</part></score-partwise>',
      warnings,
    )

    expect(score.globalMeasures[0]?.jump?.type).toBe('toCoda')
    expect(score.globalMeasures[0]?.coda).toBeUndefined()
    expect(score.globalMeasures[1]?.coda).toEqual({ location: { num: 0, den: 1 } })
    expect(warnings.list().map((w) => w.code)).toEqual(['unrepresentable:jump-wording'])
  })

  // A coda beside a D.C. reads al Coda only where a to-coda jump has another
  // coda to go to.
  test('keeps a coda drawn in the same direction as a D.C.', () => {
    const { global } = read(
      inMeasure(
        note('C') +
          '<direction><direction-type><coda/></direction-type><sound dacapo="yes"/>' +
          '</direction>',
      ),
    )

    expect(global?.coda).toEqual({ location: { num: 1, den: 4 } })
  })

  // Two different jumps at one point are two marks, where MNX states one.
  test('reports a second jump of another kind at the same point', () => {
    const { global, warnings } = read(
      inMeasure(direction('<coda/>') + note('C') + '<sound tocoda="coda"/>\n<sound dacapo="yes"/>'),
    )

    expect(global?.jump?.type).toBe('toCoda')
    expect(warnings.map((w) => [w.element, w.attribute, w.context.line])).toEqual([
      ['sound', 'dacapo', 2],
    ])
    expect(warnings[0]?.message).toContain('more than one jump')
  })

  test('reports a second jump written on the one <sound>', () => {
    const { global, warnings } = read(inMeasure(note('C') + '<sound dacapo="yes" tocoda="c"/>'))

    expect(global?.jump?.type).toBe('dc')
    expect(warnings.map((w) => [w.element, w.attribute])).toEqual([['sound', 'tocoda']])
  })

  test('writes a dc jump the spec schema accepts', () => {
    const { mnx } = convertValid(inMeasure('<sound dacapo="yes"/>' + note('C')))

    expect(mnx.global.measures[0]?.jump).toEqual({ location: { fraction: [0, 1] }, type: 'dc' })
  })

  // D.S. al Fine can be written as one <sound> carrying both attributes. Each
  // reaches its own home, and the jump becomes "dsAlFine": MusicXML says the
  // al-Fine only through the Fine's presence, not on the dalsegno attribute.
  test('reads a fine and a jump written on the one <sound>', () => {
    const { global, warnings } = read(
      inMeasure(direction('<segno/>') + note('C') + '<sound fine="yes" dalsegno="segno"/>'),
    )

    expect(global?.fine).toEqual({ location: { num: 1, den: 4 } })
    expect(global?.jump).toEqual({
      location: { num: 1, den: 4 },
      type: 'dsAlFine',
    })
    expect(warnings).toEqual([])
  })

  // The al-Fine is the whole score's: a dalsegno jump in one measure and the
  // Fine it returns to in a later measure still make a D.S. al Fine.
  test('upgrades a jump to dsAlFine when a later measure carries a Fine', () => {
    const warnings = new WarningCollector()
    const score = readValid(
      '<score-partwise><part id="P1">' +
        '<measure number="1"><attributes><divisions>4</divisions></attributes>' +
        direction('<segno/>') +
        note('C') +
        '<sound dalsegno="segno"/></measure>' +
        '<measure number="2">' +
        note('C') +
        '<sound fine="yes"/></measure>' +
        '</part></score-partwise>',
      warnings,
    )

    expect(score.globalMeasures[0]?.jump).toEqual({
      location: { num: 1, den: 4 },
      type: 'dsAlFine',
    })
    expect(score.globalMeasures[1]?.fine).toEqual({ location: { num: 1, den: 4 } })
    expect(warnings.list()).toEqual([])
  })

  // Without a Fine anywhere in the score, a dalsegno jump is a plain dal-segno,
  // not a D.S. al Fine.
  test('leaves a jump a plain segno when the score carries no Fine', () => {
    const { global } = read(
      inMeasure(direction('<segno/>') + note('C') + '<sound dalsegno="segno"/>'),
    )

    expect(global?.jump).toEqual({ location: { num: 1, den: 4 }, type: 'segno' })
  })

  // With one segno the name settles nothing, so the Fine stops the jump
  // whatever either is called.
  test('upgrades a jump against the only segno whatever it is named', () => {
    const warnings = new WarningCollector()
    const score = readValid(
      '<score-partwise><part id="P1">' +
        '<measure number="1"><attributes><divisions>4</divisions></attributes>' +
        '<direction><direction-type><segno/></direction-type></direction>' +
        note('C') +
        '</measure>' +
        `<measure number="2">${note('C')}<sound fine="yes"/></measure>` +
        `<measure number="3">${note('C')}<sound dalsegno="whatever"/></measure>` +
        '</part></score-partwise>',
      warnings,
    )

    expect(score.globalMeasures[2]?.jump?.type).toBe('dsAlFine')
  })

  test('writes a fine the spec schema accepts', () => {
    const { mnx } = convertValid(inMeasure('<sound fine="yes"/>' + note('C')))

    expect(mnx.global.measures[0]?.fine).toEqual({ location: { fraction: [0, 1] } })
  })

  test('writes a jump the spec schema accepts', () => {
    const { mnx } = convertValid(
      inMeasure(direction('<segno/>') + note('C') + '<sound dalsegno="segno"/>'),
    )

    expect(mnx.global.measures[0]?.jump).toEqual({ location: { fraction: [1, 4] }, type: 'segno' })
  })

  test('writes a dsAlFine jump the spec schema accepts', () => {
    const { mnx } = convertValid(
      inMeasure(direction('<segno/>') + note('C') + '<sound fine="yes" dalsegno="segno"/>'),
    )

    expect(mnx.global.measures[0]?.jump).toEqual({
      location: { fraction: [1, 4] },
      type: 'dsAlFine',
    })
  })
})

describe('words', () => {
  test('puts a word on the measure at the cursor', () => {
    const { measure, warnings } = read(
      inMeasure(note('C') + direction('<words>dolce</words>') + note('D')),
    )

    expect(measure?.texts).toStrictEqual([
      { position: { num: 1, den: 4 }, chunks: ['dolce'], staff: undefined },
    ])
    expect(warnings).toEqual([])
  })

  test('writes a word as text in the part measure', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(note('C') + direction('<words>dolce</words>') + note('D')),
    )

    expect(mnx.parts[0]?.measures[0]?.text).toStrictEqual([
      { text: [{ text: 'dolce' }], position: { fraction: [1, 4] } },
    ])
    expect(warnings).toEqual([])
  })

  // A source splits text where its font changes. MNX draws the chunks one
  // after another, so the spacing the source wrote between them stays.
  test('keeps the words of one direction as the chunks of one text', () => {
    const { mnx } = convertValid(
      inMeasure(
        direction('<words>Allegro </words><words font-style="italic">ma non troppo</words>') +
          note('C'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.text).toStrictEqual([
      {
        text: [{ text: 'Allegro ' }, { text: 'ma non troppo' }],
        position: { fraction: [0, 1] },
      },
    ])
  })

  // A source writes "Allegro (" and ")" on either side of a metronome mark.
  // One text keeps the words in the order they are drawn.
  test('joins the words of every <direction-type> of a direction into one text', () => {
    const { measure } = read(
      inMeasure(
        '<direction><direction-type><words>Allegro (</words></direction-type>' +
          '<direction-type><metronome><beat-unit>quarter</beat-unit>' +
          '<per-minute>120</per-minute></metronome></direction-type>' +
          '<direction-type><words>)</words></direction-type></direction>' +
          note('C'),
      ),
    )

    expect(measure?.texts.map((text) => text.chunks)).toStrictEqual([['Allegro (', ')']])
  })

  test('makes a text of each direction that holds words', () => {
    const { measure } = read(
      inMeasure(
        direction('<words>dolce</words>') + direction('<words>espressivo</words>') + note('C'),
      ),
    )

    expect(measure?.texts.map((text) => text.chunks)).toStrictEqual([['dolce'], ['espressivo']])
  })

  test('keeps the line breaks a word is written with', () => {
    const { measure } = read(inMeasure(direction('<words>Tempo\nprimo</words>') + note('C')))

    expect(measure?.texts[0]?.chunks).toStrictEqual(['Tempo\nprimo'])
  })

  // Space and line breaks at either end of a text draw nothing, apart from
  // an empty line a renderer can draw under it.
  test.each([
    ['a word', ['\n quasi Tempo I \n'], ['quasi Tempo I']],
    ['the first and last words', [' Allegro (\n', '\n', ')\n'], ['Allegro (\n', '\n', ')']],
    ['blank words at either end', ['\n', 'dolce', ' ', '\n'], ['dolce']],
  ])('trims the space at the ends of %s', (_, written, chunks) => {
    const words = written.map((one) => `<words>${one}</words>`).join('')
    const { measure } = read(inMeasure(direction(words) + note('C')))

    expect(measure?.texts[0]?.chunks).toStrictEqual(chunks)
  })

  test('states the staff and the side the direction names', () => {
    const { mnx } = convertValid(
      inMeasure(
        '<attributes><staves>2</staves></attributes>' +
          '<direction placement="below"><direction-type><words>dolce</words></direction-type>' +
          '<staff>2</staff></direction>' +
          note('C'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.text).toStrictEqual([
      { text: [{ text: 'dolce' }], position: { fraction: [0, 1] }, staff: 2, placement: 'below' },
    ])
  })

  test('places a word where an <offset> moves it', () => {
    const { measure } = read(
      inMeasure(
        note('C') +
          '<direction><direction-type><words>rit.</words></direction-type>' +
          '<offset>2</offset></direction>' +
          note('D'),
      ),
    )

    expect(measure?.texts[0]?.position).toStrictEqual({ num: 3, den: 8 })
  })

  test('converts a word beside the tempo mark it names', () => {
    const { mnx } = convertValid(
      inMeasure(
        '<direction><direction-type><words>Allegro</words></direction-type>' +
          '<direction-type><metronome><beat-unit>quarter</beat-unit>' +
          '<per-minute>120</per-minute></metronome></direction-type></direction>' +
          note('C'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.text?.[0]?.text).toStrictEqual([{ text: 'Allegro' }])
    expect(mnx.global.measures[0]?.tempos).toHaveLength(1)
  })

  // An empty <words> draws nothing, so nothing is lost.
  test.each([
    ['empty', '<words/>'],
    ['blank', '<words> </words>'],
    ['empty, with attributes', '<words color="#FF0000" enclosure="rectangle"></words>'],
    ['blank, with attributes', '<words color="#FF0000"> </words>'],
  ])('writes no text for a word that is %s', (_, words) => {
    const { measure, warnings } = read(inMeasure(direction(words) + note('C')))

    expect(measure?.texts).toStrictEqual([])
    expect(warnings).toEqual([])
  })

  test('keeps a blank word that spaces the words beside it', () => {
    const { measure } = read(
      inMeasure(direction('<words>poco</words><words> </words><words>rit.</words>') + note('C')),
    )

    expect(measure?.texts[0]?.chunks).toStrictEqual(['poco', ' ', 'rit.'])
  })

  test('passes over an empty word between two others', () => {
    const { measure } = read(
      inMeasure(direction('<words>poco</words><words/><words>rit.</words>') + note('C')),
    )

    expect(measure?.texts[0]?.chunks).toStrictEqual(['poco', 'rit.'])
  })

  // These say where the text sits against the point it is written at, and how
  // its lines are spaced, as default-x and the font do.
  test('says nothing of how a word is aligned and spaced', () => {
    const { warnings } = read(
      inMeasure(
        direction(
          '<words justify="left" halign="center" valign="top" letter-spacing="normal" ' +
            'line-height="normal" default-y="20" font-size="12">dolce</words>',
        ) + note('C'),
      ),
    )

    expect(warnings).toEqual([])
  })

  test.each(['color', 'enclosure', 'underline', 'overline', 'line-through', 'rotation', 'dir'])(
    'reports the %s of a word, which MNX text cannot state',
    (name) => {
      const value = { color: '#FF0000', enclosure: 'rectangle', dir: 'rtl' }[name] ?? '1'
      const { measure, warnings } = read(
        inMeasure(direction(`<words ${name}="${value}">dolce</words>`) + note('C')),
      )

      expect(measure?.texts[0]?.chunks).toStrictEqual(['dolce'])
      expect(warnings).toMatchObject([
        { code: 'unrepresentable:attribute', element: 'words', attribute: name },
      ])
    },
  )

  // MNX draws a jump and a Fine from what they are, and states no wording
  // for either, so the words drawing them are not written again as text.
  test.each([
    ['a D.C.', 'D.C. al Fine', '<sound dacapo="yes"/>'],
    ['a Fine', 'Fine', '<sound fine="yes"/>'],
    ['a jump written out', 'Da Capo', '<sound dacapo="yes"/>'],
  ])('reports the words of %s, and writes no text', (_, words, sound) => {
    const { measure, warnings } = read(
      inMeasure(
        note('C') +
          `<direction><direction-type><words>${words}</words></direction-type>${sound}</direction>`,
      ),
    )

    expect(measure?.texts).toStrictEqual([])
    expect(warnings).toMatchObject([
      {
        code: 'unrepresentable:jump-wording',
        element: 'words',
        message:
          `The words "${words}" draw the jump or Fine this direction states. MNX draws ` +
          'those itself and states no wording for them, so the words are not written as text.',
      },
    ])
  })

  test('writes the words of a direction whose <sound> states no jump', () => {
    const { measure, warnings } = read(
      inMeasure(
        '<direction><direction-type><words>Fine</words></direction-type>' +
          '<sound tempo="60"/></direction>' +
          note('C'),
      ),
    )

    expect(measure?.texts.map((text) => text.chunks)).toStrictEqual([['Fine']])
    expect(warnings.map((w) => w.code)).not.toContain('unrepresentable:jump-wording')
  })

  // These values draw the word as plain text, which MNX text is.
  test.each([
    ['enclosure', 'none'],
    ['underline', '0'],
    ['overline', '0'],
    ['line-through', ' 0 '],
    ['rotation', '0'],
    ['rotation', '0.0'],
    ['dir', 'ltr'],
  ])('says nothing of a word whose %s is "%s"', (name, value) => {
    const { measure, warnings } = read(
      inMeasure(direction(`<words ${name}="${value}">dolce</words>`) + note('C')),
    )

    expect(measure?.texts[0]?.chunks).toStrictEqual(['dolce'])
    expect(warnings).toEqual([])
  })

  test('reports the language of a word, which MNX text cannot state', () => {
    const { warnings } = read(inMeasure(direction('<words xml:lang="de">zart</words>') + note('C')))

    expect(warnings).toMatchObject([
      { code: 'unrepresentable:attribute', element: 'words', attribute: 'xml:lang' },
    ])
  })
})

// MusicXML writes a symbol between words by its SMuFL glyph name.
describe('a direction MusicXML has no element for', () => {
  const other = (attributes: string, body = '') =>
    read(
      inMeasure(direction(`<other-direction${attributes}>${body}</other-direction>`) + note('C')),
    )

  test('is a text of the glyph it names', () => {
    const { measure, warnings } = other(' smufl="pictGong"')

    expect(measure?.texts.map((text) => text.chunks)).toStrictEqual([[{ glyph: 'pictGong' }]])
    expect(warnings).toEqual([])
  })

  // The text says what the glyph stands for.
  test('is drawn as its glyph where it holds text too', () => {
    const { measure, warnings } = other(' smufl="pictGong"', 'gong')

    expect(measure?.texts.map((text) => text.chunks)).toStrictEqual([[{ glyph: 'pictGong' }]])
    expect(warnings).toEqual([])
  })

  test('stands after the text written before it', () => {
    const { measure } = read(
      inMeasure(
        `<direction><direction-type><rehearsal>A</rehearsal></direction-type><direction-type>` +
          '<dynamics><other-dynamics>dolce</other-dynamics></dynamics></direction-type>' +
          '<direction-type><other-direction smufl="pictGong"/></direction-type></direction>' +
          note('C'),
      ),
    )

    expect(measure?.texts.map((text) => text.chunks)).toStrictEqual([
      ['A'],
      ['dolce'],
      [{ glyph: 'pictGong' }],
    ])
  })

  test('loses nothing where it states nothing', () => {
    const { measure, warnings } = other('', ' ')

    expect(measure?.texts).toEqual([])
    expect(warnings).toEqual([])
  })

  // MuseScore names "noSym" for a symbol it has no glyph name for.
  test.each([
    ['text alone', '', 'Natural'],
    ['a glyph that is hidden', ' smufl="pictGong" print-object="no"', ''],
    ['a name that is no glyph', ' smufl="noSym"', ''],
    ['a name with a space', ' smufl="a gong"', ''],
  ])('is reported once where it states %s', (_what, attributes, body) => {
    const { measure, warnings } = other(attributes, body)

    expect(measure?.texts).toEqual([])
    expect(warnings.map((w) => [w.element, w.attribute])).toEqual([['other-direction', undefined]])
    expect(warnings[0]?.message).toContain('A <other-direction> direction')
  })
})

describe('symbol', () => {
  test('writes a symbol between words as a glyph of the same text', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        note('C') +
          direction('<words>play </words><symbol>noteQuarterUp</symbol><words> long</words>') +
          note('D'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.text).toStrictEqual([
      {
        text: [{ text: 'play ' }, { type: 'smufl', glyphs: ['noteQuarterUp'] }, { text: ' long' }],
        position: { fraction: [1, 4] },
      },
    ])
    expect(warnings).toEqual([])
  })

  test('writes a symbol with no words as a text of its own', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(direction('<symbol> gClef </symbol>') + note('C')),
    )

    expect(mnx.parts[0]?.measures[0]?.text).toStrictEqual([
      { text: [{ type: 'smufl', glyphs: ['gClef'] }], position: { fraction: [0, 1] } },
    ])
    expect(warnings).toEqual([])
  })

  test.each([
    ['before', '<words> </words><symbol>gClef</symbol><words> a </words>', [' a']],
    ['after', '<words> a </words><symbol>gClef</symbol><words> </words>', ['a ']],
  ])('trims the space at the ends of a text with a symbol %s its words', (at, source, words) => {
    const { measure } = read(inMeasure(direction(source) + note('C')))

    const glyph = { glyph: 'gClef' }
    expect(measure?.texts.map((text) => text.chunks)).toStrictEqual([
      at === 'before' ? [glyph, ...words] : [...words, glyph],
    ])
  })

  test('passes over a symbol that names no glyph', () => {
    const { measure, warnings } = read(
      inMeasure(direction('<symbol color="#FF0000"> </symbol>') + note('C')),
    )

    expect(measure?.texts).toEqual([])
    expect(warnings).toEqual([])
  })

  test('reports a symbol whose text is no glyph name once, and keeps the words', () => {
    const { measure, warnings } = read(
      inMeasure(direction('<words>a</words><symbol color="#FF0000">G clef</symbol>') + note('C')),
    )

    expect(measure?.texts.map((text) => text.chunks)).toStrictEqual([['a']])
    expect(warnings).toMatchObject([
      {
        code: 'unresolved:element-value',
        element: 'symbol',
        message: 'A <symbol> of "G clef" is not one MusicXML defines, and is not converted.',
      },
    ])
  })

  test('does not write a symbol that draws a jump', () => {
    const { measure, warnings } = read(
      inMeasure(
        direction('<coda/>') +
          note('C') +
          '<direction><direction-type><words>To </words><symbol>coda</symbol></direction-type>' +
          '<sound tocoda="coda"/></direction>' +
          note('D'),
      ),
    )

    expect(measure?.texts).toEqual([])
    expect(warnings).toMatchObject([
      {
        code: 'unrepresentable:jump-wording',
        message: expect.stringContaining('The words "To coda" draw the jump or Fine') as string,
      },
    ])
  })

  test.each([
    ['enclosure', 'circle'],
    ['color', '#FF0000'],
    ['underline', '1'],
    ['overline', '1'],
    ['line-through', '1'],
    ['rotation', '90'],
    ['dir', 'rtl'],
  ])('reports the %s of a symbol, which MNX text cannot state', (name, value) => {
    const { measure, warnings } = read(
      inMeasure(direction(`<symbol ${name}="${value}">gClef</symbol>`) + note('C')),
    )

    expect(measure?.texts).toHaveLength(1)
    expect(warnings).toMatchObject([
      { code: 'unrepresentable:attribute', element: 'symbol', attribute: name },
    ])
  })

  test('says nothing of how a symbol is aligned, spaced and drawn plain', () => {
    const { warnings } = read(
      inMeasure(
        direction(
          '<symbol enclosure="none" justify="left" halign="center" valign="top" ' +
            'letter-spacing="normal" line-height="normal" underline="0" default-x="-33" ' +
            'font-size="14">gClef</symbol>',
        ) + note('C'),
      ),
    )

    expect(warnings).toEqual([])
  })
})

// MusicXML draws a rehearsal mark in a square unless it states another
// enclosure. MNX text has no enclosure.
describe('rehearsal', () => {
  test('writes a rehearsal mark as text in the part measure', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(note('C') + direction('<rehearsal enclosure="none">A</rehearsal>') + note('D')),
    )

    expect(mnx.parts[0]?.measures[0]?.text).toStrictEqual([
      { text: [{ text: 'A' }], position: { fraction: [1, 4] } },
    ])
    expect(warnings).toEqual([])
  })

  test('reports the square a rehearsal mark is drawn in when it states no enclosure', () => {
    const { measure, warnings } = read(inMeasure(direction('<rehearsal>B</rehearsal>') + note('C')))

    expect(measure?.texts.map((text) => text.chunks)).toStrictEqual([['B']])
    expect(warnings).toMatchObject([
      {
        code: 'unrepresentable:attribute',
        element: 'rehearsal',
        attribute: undefined,
        message:
          'A <rehearsal> states no enclosure, so it is drawn in a square, and MNX text ' +
          'states no enclosure. The mark is converted without its square.',
      },
    ])
  })

  test.each([
    ['enclosure', 'circle'],
    ['color', '#FF0000'],
    ['underline', '1'],
    ['overline', '1'],
    ['line-through', '1'],
    ['rotation', '90'],
    ['dir', 'rtl'],
    ['xml:lang', 'de'],
  ])('reports the %s of a rehearsal mark, which MNX text cannot state', (name, value) => {
    const enclosure = name === 'enclosure' ? '' : ' enclosure="none"'
    const { measure, warnings } = read(
      inMeasure(direction(`<rehearsal${enclosure} ${name}="${value}">A</rehearsal>`) + note('C')),
    )

    expect(measure?.texts.map((text) => text.chunks)).toStrictEqual([['A']])
    expect(warnings).toMatchObject([
      { code: 'unrepresentable:attribute', element: 'rehearsal', attribute: name },
    ])
  })

  test('says nothing of how a rehearsal mark is aligned, spaced and drawn plain', () => {
    const { warnings } = read(
      inMeasure(
        direction(
          '<rehearsal enclosure="none" justify="left" halign="center" valign="top" ' +
            'letter-spacing="normal" line-height="normal" underline="0" overline="0" ' +
            'line-through="0" rotation="0" dir="ltr" default-x="-33" font-weight="bold" ' +
            'font-size="14">A</rehearsal>',
        ) + note('C'),
      ),
    )

    expect(warnings).toEqual([])
  })

  test.each([
    ['the mark', ['rehearsal', 'words'], [['C'], ['Allegro']]],
    ['the words', ['words', 'rehearsal'], [['Allegro'], ['C']]],
  ])(
    'writes the rehearsal mark and the words of one direction as two texts, %s first',
    (_, order, texts) => {
      const types = order.map((name) =>
        name === 'words'
          ? '<direction-type><words>Allegro</words></direction-type>'
          : '<direction-type><rehearsal enclosure="none">C</rehearsal></direction-type>',
      )
      const { measure } = read(inMeasure(`<direction>${types.join('')}</direction>` + note('C')))

      expect(measure?.texts.map((text) => text.chunks)).toStrictEqual(texts)
    },
  )

  test('keeps the rehearsal marks of one direction as the chunks of one text', () => {
    const { measure } = read(
      inMeasure(
        direction(
          '<rehearsal enclosure="none">A</rehearsal>' +
            '<rehearsal enclosure="none" font-size="10">1</rehearsal>',
        ) + note('C'),
      ),
    )

    expect(measure?.texts.map((text) => text.chunks)).toStrictEqual([['A', '1']])
  })

  test('trims the space at the ends of a rehearsal mark', () => {
    const { measure } = read(
      inMeasure(direction('<rehearsal enclosure="none">\n A \n</rehearsal>') + note('C')),
    )

    expect(measure?.texts[0]?.chunks).toStrictEqual(['A'])
  })

  test('states the staff and the side the direction names', () => {
    const { mnx } = convertValid(
      inMeasure(
        '<attributes><staves>2</staves></attributes>' +
          '<direction placement="above"><direction-type>' +
          '<rehearsal enclosure="none">D</rehearsal></direction-type>' +
          '<staff>2</staff></direction>' +
          note('C'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.text).toStrictEqual([
      { text: [{ text: 'D' }], position: { fraction: [0, 1] }, staff: 2, placement: 'above' },
    ])
  })

  // A rehearsal mark names a place in the score, and is not the wording of a
  // jump the direction states.
  test('writes a rehearsal mark beside a jump as text', () => {
    const { measure, warnings } = read(
      inMeasure(
        note('C') +
          '<direction><direction-type><rehearsal enclosure="none">E</rehearsal>' +
          '</direction-type><sound dacapo="yes"/></direction>',
      ),
    )

    expect(measure?.texts.map((text) => text.chunks)).toStrictEqual([['E']])
    expect(warnings.map((w) => w.code)).not.toContain('unrepresentable:jump-wording')
  })

  // An empty mark draws nothing, so its square is not drawn either.
  test.each([
    ['empty', '<rehearsal/>'],
    ['blank', '<rehearsal> </rehearsal>'],
    ['empty, with attributes', '<rehearsal enclosure="circle" color="#FF0000"></rehearsal>'],
  ])('writes no text for a rehearsal mark that is %s', (_, rehearsal) => {
    const { measure, warnings } = read(inMeasure(direction(rehearsal) + note('C')))

    expect(measure?.texts).toStrictEqual([])
    expect(warnings).toEqual([])
  })
})

describe('directions MNX cannot state', () => {
  test('reports a pedal mark', () => {
    const { warnings } = read(inMeasure(direction('<pedal type="start"/>') + note('C')))

    // MNX has no pedalling of any kind, so this one can never be converted.
    expect(warnings.map((w) => w.code)).toContain('unrepresentable:element')
    expect(warnings.map((w) => w.message)).toContain(
      'A <pedal> direction cannot be expressed in MNX.',
    )
  })

  test('says nothing about a direction it fully converts', () => {
    const { warnings } = read(inMeasure(direction('<dynamics><mf/></dynamics>') + note('C')))

    expect(warnings).toEqual([])
  })
})

// MusicXML names the voice of the note a direction is drawn by. MNX narrows
// a text or a dynamic with a voice to that voice alone, so a mark keeps its
// voice only where two voices each state a mark of the same kind at one
// point.
describe('the voice a direction names', () => {
  function voiced(voice: string, step: string, quarters: number, staff = ''): string {
    return (
      `<note><pitch><step>${step}</step><octave>4</octave></pitch>` +
      `<duration>${String(quarters * 4)}</duration><voice>${voice}</voice>` +
      `<type>${quarters === 4 ? 'whole' : 'half'}</type>` +
      (staff === '' ? '' : `<staff>${staff}</staff>`) +
      '</note>'
    )
  }

  function named(body: string, voice: string): string {
    return `<direction><direction-type>${body}</direction-type><voice>${voice}</voice></direction>`
  }

  // Voice 1 sounds the whole measure, and voice 2 its second half.
  function twoVoices(directions: string, later = ''): string {
    return inMeasure(
      directions +
        voiced('1', 'C', 4) +
        '<backup><duration>8</duration></backup>' +
        later +
        voiced('2', 'E', 2),
    )
  }

  test('writes the voice on the texts and dynamics two voices state at one point', () => {
    const { mnx, warnings } = convertValid(
      twoVoices(
        named('<words>S</words>', '1') +
          named('<words>A</words>', '2') +
          named('<dynamics><p/></dynamics>', '1') +
          named('<dynamics><sfz/></dynamics>', '2'),
      ),
    )

    const measure = mnx.parts[0]?.measures[0]
    expect(measure?.text?.map((text) => text.voice)).toStrictEqual(['1', '2'])
    expect(measure?.dynamics?.map((dynamic) => [dynamic.type, dynamic.voice])).toStrictEqual([
      ['immediate', '1'],
      ['accent', '2'],
    ])
    expect(warnings).toEqual([])
  })

  test('writes the voice on the hairpins two voices start at one point', () => {
    const { mnx } = convertValid(
      twoVoices(
        named('<wedge type="crescendo"/>', '1') +
          named('<wedge type="diminuendo" number="2"/>', '2'),
        named('<wedge type="stop"/>', '1') + named('<wedge type="stop" number="2"/>', '2'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics?.map((dynamic) => dynamic.voice)).toStrictEqual([
      '1',
      '2',
    ])
  })

  describe('on an octave shift', () => {
    const shifts = (...starts: [voice: string, type: string][]) =>
      convertValid(
        twoVoices(
          starts
            .map(([voice, type], at) =>
              named(`<octave-shift type="${type}" number="${String(at + 1)}"/>`, voice),
            )
            .join(''),
          starts
            .map(([voice], at) =>
              named(`<octave-shift type="stop" number="${String(at + 1)}"/>`, voice),
            )
            .join(''),
        ),
      )

    test('is written where two voices each start one at one point', () => {
      const { mnx, warnings } = shifts(['1', 'down'], ['2', 'up'])

      expect(
        mnx.parts[0]?.measures[0]?.ottavas?.map(({ value, voice }) => [value, voice]),
      ).toStrictEqual([
        [1, '1'],
        [-1, '2'],
      ])
      expect(warnings).toEqual([])
    })

    test('keeps each voice with its own stop where two share a number', () => {
      const shift = (type: string, voice: string) => named(`<octave-shift type="${type}"/>`, voice)
      const { mnx } = convertValid(
        inMeasure(
          shift('down', '1') +
            shift('up', '2') +
            voiced('1', 'C', 2) +
            shift('stop', '1') +
            voiced('1', 'C', 2) +
            '<backup><duration>16</duration></backup>' +
            voiced('2', 'E', 4) +
            shift('stop', '2'),
        ),
      )

      expect(mnx.parts[0]?.measures[0]?.ottavas?.map(({ voice, value }) => [voice, value])).toEqual(
        [
          ['1', 1],
          ['2', -1],
        ],
      )
    })

    test.each(['continue', 'sideways'])('is reported once beside a "%s" in that voice', (type) => {
      const { warnings } = convertValid(
        twoVoices(
          named('<octave-shift type="down" number="1"/>', '1') +
            named('<octave-shift type="up" number="2"/>', '3') +
            named(`<octave-shift type="${type}" number="3"/>`, '3'),
          named('<octave-shift type="stop" number="1"/>', '1') +
            named('<octave-shift type="stop" number="2"/>', '3'),
        ),
      )

      expect(warnings.filter((w) => w.code === 'inconsistent:voice')).toHaveLength(1)
    })

    // A lone shift is drawn over the staff, so it moves every note under it.
    test('is not written where one voice starts one', () => {
      const { mnx, warnings } = shifts(['1', 'down'])

      expect(mnx.parts[0]?.measures[0]?.ottavas?.map((ottava) => 'voice' in ottava)).toEqual([
        false,
      ])
      expect(warnings).toEqual([])
    })

    test('is reported where no note of the measure is in it', () => {
      const { mnx, warnings } = shifts(['1', 'down'], ['3', 'up'])

      expect(mnx.parts[0]?.measures[0]?.ottavas?.map(({ voice }) => voice)).toEqual([
        '1',
        undefined,
      ])
      expect(warnings.map((w) => [w.code, w.element])).toEqual([['inconsistent:voice', 'voice']])
    })
  })

  // As in "p <", where the level and the hairpin are one mark.
  test('writes no voice on a level and a hairpin starting at one point', () => {
    const { mnx } = convertValid(
      twoVoices(
        named('<wedge type="crescendo"/>', '1') + named('<dynamics><p/></dynamics>', '2'),
        named('<wedge type="stop"/>', '1'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics?.map((dynamic) => dynamic.voice)).toStrictEqual([
      undefined,
      undefined,
    ])
  })

  test('writes no voice on a mark only one voice states at its point', () => {
    const { mnx, warnings } = convertValid(
      twoVoices(
        named('<words>dolce</words>', '2') +
          named('<dynamics><p/></dynamics>', '1') +
          named('<octave-shift type="down" size="8"/>', '1'),
        named('<dynamics><f/></dynamics>', '2') +
          named('<octave-shift type="stop" size="8"/>', '1'),
      ),
    )

    const measure = mnx.parts[0]?.measures[0]
    expect(measure?.text?.[0]).not.toHaveProperty('voice')
    expect(measure?.dynamics?.filter((dynamic) => 'voice' in dynamic)).toStrictEqual([])
    expect(measure?.ottavas?.[0]).not.toHaveProperty('voice')
    expect(warnings).toEqual([])
  })

  test('writes no voice on a text and a dynamic two voices state at one point', () => {
    const { mnx } = convertValid(
      twoVoices(named('<words>dolce</words>', '1') + named('<dynamics><p/></dynamics>', '2')),
    )

    const measure = mnx.parts[0]?.measures[0]
    expect(measure?.text?.[0]).not.toHaveProperty('voice')
    expect(measure?.dynamics?.[0]).not.toHaveProperty('voice')
  })

  test('writes no voice on the marks two voices state on two staves', () => {
    const { mnx } = convertValid(
      inMeasure(
        '<attributes><staves>2</staves></attributes>' +
          '<direction><direction-type><dynamics><p/></dynamics></direction-type>' +
          '<voice>1</voice><staff>1</staff></direction>' +
          voiced('1', 'C', 4, '1') +
          '<backup><duration>16</duration></backup>' +
          '<direction><direction-type><dynamics><f/></dynamics></direction-type>' +
          '<voice>2</voice><staff>2</staff></direction>' +
          voiced('2', 'E', 4, '2'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics?.map((dynamic) => dynamic.voice)).toStrictEqual([
      undefined,
      undefined,
    ])
  })

  test('states no voice where the direction names none', () => {
    const { mnx } = convertValid(
      twoVoices(direction('<dynamics><p/></dynamics>') + named('<dynamics><f/></dynamics>', '2')),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics?.map((dynamic) => dynamic.voice)).toStrictEqual([
      undefined,
      undefined,
    ])
  })

  test('reports a voice no note of the measure is in, and states none', () => {
    const { mnx, warnings } = convertValid(
      twoVoices(named('<dynamics><p/></dynamics>', '1') + named('<dynamics><f/></dynamics>', '3')),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics?.map((dynamic) => dynamic.voice)).toStrictEqual([
      '1',
      undefined,
    ])
    expect(warnings).toMatchObject([
      {
        code: 'inconsistent:voice',
        element: 'voice',
        message:
          'This direction names voice 3, which no note of the measure is in. Its marks ' +
          'are converted for every voice.',
      },
    ])
  })

  test('reports a voice no note is in on a text', () => {
    const { warnings } = convertValid(
      twoVoices(named('<words>S</words>', '1') + named('<words>A</words>', '3')),
    )

    expect(warnings).toMatchObject([{ code: 'inconsistent:voice', element: 'voice' }])
  })

  // A note naming no voice beside notes that do is reported on its own.
  test('reports a voice no note is in where only some notes name a voice', () => {
    const { warnings } = convertValid(
      inMeasure(
        named('<dynamics><p/></dynamics>', '1') +
          named('<dynamics><f/></dynamics>', '3') +
          voiced('1', 'C', 4) +
          '<backup><duration>16</duration></backup>' +
          note('E', 4).replace('quarter', 'whole'),
      ),
    )

    expect(warnings.map((w) => w.code)).toStrictEqual(['inconsistent:voice', 'missing:voice'])
  })

  test('says nothing of a voice on a direction that states no mark', () => {
    const { warnings } = convertValid(twoVoices(named('<words/>', '3')))

    expect(warnings).toEqual([])
  })

  test.each([
    ['converts nothing', '<pedal type="start"/>', ['unrepresentable:element']],
    ['only stops a hairpin', '<wedge type="stop"/>', ['unclosed:spanner']],
  ])(
    'reports only the direction whose marks name the voice, beside one that %s',
    (_, body, reported) => {
      const { warnings } = convertValid(
        twoVoices(
          named(body, '3') +
            named('<dynamics><f/></dynamics>', '3') +
            named('<dynamics><p/></dynamics>', '1'),
        ),
      )

      expect(warnings.map((w) => w.code)).toStrictEqual([...reported, 'inconsistent:voice'])
    },
  )

  test('reports the voice in document order', () => {
    const { warnings } = convertValid(
      twoVoices(
        named('<dynamics><f/></dynamics>', '3') + named('<dynamics><p/></dynamics>', '1'),
        direction('<pedal type="start"/>'),
      ),
    )

    expect(warnings.map((w) => w.code)).toStrictEqual([
      'inconsistent:voice',
      'unrepresentable:element',
    ])
  })

  // MusicXML leaves the voice of a note out where it has only one.
  test('states no voice, and says nothing, where the notes name none', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        named('<dynamics><p/></dynamics>', '1') +
          named('<dynamics><f/></dynamics>', '2') +
          note('C', 4).replace('quarter', 'whole'),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics?.map((dynamic) => dynamic.voice)).toStrictEqual([
      undefined,
      undefined,
    ])
    expect(warnings).toEqual([])
  })

  // A voice sounding two lines names the second after itself, such as "1.2".
  // That is the converter's name, not the source's.
  test('reports a voice no note names that the converter would build', () => {
    const { mnx, warnings } = convertValid(
      inMeasure(
        named('<dynamics><p/></dynamics>', '1') +
          named('<dynamics><f/></dynamics>', '1.2') +
          voiced('1', 'C', 4) +
          '<backup><duration>16</duration></backup>' +
          voiced('1', 'E', 4),
      ),
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics?.map((dynamic) => dynamic.voice)).toStrictEqual([
      '1',
      undefined,
    ])
    expect(warnings.filter((w) => w.element === 'voice')).toMatchObject([
      { code: 'inconsistent:voice' },
    ])
  })

  // The voice is checked in the measure the hairpin starts in, which is
  // where MNX states it.
  test('reports the voice of a hairpin that no note of its first measure is in', () => {
    const { mnx, warnings } = convertValid(
      '<score-partwise><part id="P1">' +
        '<measure number="1"><attributes><divisions>4</divisions></attributes>' +
        named('<wedge type="crescendo"/>', '2') +
        named('<wedge type="diminuendo" number="2"/>', '1') +
        voiced('1', 'C', 4) +
        '</measure><measure number="2">' +
        voiced('2', 'D', 4) +
        named('<wedge type="stop"/>', '2') +
        named('<wedge type="stop" number="2"/>', '1') +
        '</measure></part></score-partwise>',
    )

    expect(mnx.parts[0]?.measures[0]?.dynamics?.map((dynamic) => dynamic.voice)).toStrictEqual([
      undefined,
      '1',
    ])
    expect(warnings.map((w) => [w.code, w.context.measure])).toStrictEqual([
      ['inconsistent:voice', 1],
    ])
  })
})

// A dynamic sits under a particular hand of a piano part, and MNX states the
// staff on the mark itself. A tempo is the whole score's, so it has no use
// for one.
describe('which staff a direction belongs under', () => {
  const twoStaves = '<attributes><divisions>4</divisions><staves>2</staves></attributes>'
  const noteOn = (staff: string) =>
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
    `<type>quarter</type><staff>${staff}</staff></note>`

  function dynamicsOf(body: string) {
    const warnings = new WarningCollector()
    const score = readValid(
      `<score-partwise><part id="P1"><measure number="1">${body}</measure></part></score-partwise>`,
      warnings,
    )
    return { dynamics: score.parts[0]?.measures[0]?.dynamics ?? [], warnings: warnings.list() }
  }

  test('carries the staff a dynamic names', () => {
    const { dynamics, warnings } = dynamicsOf(
      twoStaves +
        noteOn('1') +
        '<direction><direction-type><dynamics><p/></dynamics></direction-type>' +
        '<staff>2</staff></direction>',
    )

    expect(dynamics.map((d) => d.staff)).toEqual([2])
    expect(warnings).toEqual([])
  })

  test('leaves it unset where the part has only one staff to name', () => {
    const { dynamics } = dynamicsOf(
      '<attributes><divisions>4</divisions></attributes>' +
        '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
        '<type>quarter</type></note>' +
        '<direction><direction-type><dynamics><p/></dynamics></direction-type>' +
        '<staff>1</staff></direction>',
    )

    expect(dynamics.map((d) => d.staff)).toEqual([undefined])
  })

  test('leaves it unset where the part states that it has one staff', () => {
    const { dynamics } = dynamicsOf(
      '<attributes><divisions>4</divisions><staves>1</staves></attributes>' +
        noteOn('1') +
        '<direction><direction-type><dynamics><p/></dynamics></direction-type>' +
        '<staff>1</staff></direction>',
    )

    expect(dynamics.map((d) => d.staff)).toEqual([undefined])
  })

  // MNX reads a mark naming no staff as every staff's, and counts the staves
  // once for the whole part.
  describe('in a part with one staff in one measure and two in another', () => {
    const marks = (staff: string) =>
      `<direction><direction-type><words>dolce</words></direction-type>${staff}</direction>` +
      `<direction><direction-type><dynamics><p/></dynamics></direction-type>${staff}</direction>`
    const oneStaff = '<attributes><divisions>4</divisions><staves>1</staves></attributes>'

    function stavesNamed(...bodies: readonly string[]) {
      const { mnx } = convertValid(
        '<score-partwise><part id="P1">' +
          bodies.map((body, i) => `<measure number="${String(i + 1)}">${body}</measure>`).join('') +
          '</part></score-partwise>',
      )
      return mnx.parts[0]?.measures.map((measure) => [
        measure.text?.[0]?.staff,
        measure.dynamics?.[0]?.staff,
      ])
    }

    test.each([
      ['naming it', '<staff>1</staff>'],
      ['naming none', ''],
    ])('states the first staff before a second is added, %s', (_, staff) => {
      expect(
        stavesNamed(oneStaff + marks(staff) + noteOn('1'), twoStaves + noteOn('1')),
      ).toStrictEqual([
        [1, 1],
        [undefined, undefined],
      ])
    })

    test('states the first staff after the second is dropped', () => {
      expect(
        stavesNamed(twoStaves + noteOn('1'), oneStaff + marks('') + noteOn('1')),
      ).toStrictEqual([
        [undefined, undefined],
        [1, 1],
      ])
    })

    test('states none where the part has two staves and the direction names neither', () => {
      expect(
        stavesNamed(twoStaves + marks('') + noteOn('1'), oneStaff + noteOn('1')),
      ).toStrictEqual([
        [undefined, undefined],
        [undefined, undefined],
      ])
    })
  })

  test('rejects a staff the part does not have', () => {
    expect(() =>
      dynamicsOf(
        twoStaves +
          noteOn('1') +
          '<direction><direction-type><dynamics><p/></dynamics></direction-type>' +
          '<staff>3</staff></direction>',
      ),
    ).toThrow('outside the range 1 to 2')
  })
})

// A direction sits where the cursor has reached, and <offset> shifts it from
// there, in divisions. It is routinely negative: a mark written after the
// note it belongs under is pulled back on to it.
describe('an offset moving a direction', () => {
  function at(body: string) {
    const warnings = new WarningCollector()
    const score = readValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        `<attributes><divisions>4</divisions></attributes>${body}</measure></part></score-partwise>`,
      warnings,
    )
    return {
      positions: (score.parts[0]?.measures[0]?.dynamics ?? []).map((d) => d.position),
      warnings: warnings.list(),
    }
  }

  const quarter =
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
    '<type>quarter</type></note>'
  const dynamic = (body: string) =>
    `<direction><direction-type><dynamics><p/></dynamics></direction-type>${body}</direction>`

  test('moves the mark forward by that many divisions', () => {
    const { positions, warnings } = at(quarter + dynamic('<offset>2</offset>'))

    // One quarter in, plus two of four divisions, is three eighths.
    expect(positions).toEqual([{ num: 3, den: 8 }])
    expect(warnings).toEqual([])
  })

  test('pulls the mark back where the offset is negative', () => {
    const { positions, warnings } = at(quarter + quarter + dynamic('<offset>-4</offset>'))

    expect(positions).toEqual([{ num: 1, den: 4 }])
    expect(warnings).toEqual([])
  })

  // The score has no measure before this one.
  test('leaves the mark where it was where the offset reaches before the score', () => {
    const { positions, warnings } = at(quarter + dynamic('<offset>-8</offset>'))

    expect(positions).toEqual([{ num: 1, den: 4 }])
    expect(warnings.map((w) => w.element)).toEqual(['offset'])
    expect(warnings[0]?.message).toContain('before the start of the score')
  })

  // An offset is counted in divisions. Where a file never says how many make
  // a quarter note, the customary one per quarter is assumed and reported.
  test('assumes one division per quarter for an offset before any <divisions>', () => {
    const warnings = new WarningCollector()
    readValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        `${dynamic('<offset>2</offset>')}</measure></part></score-partwise>`,
      warnings,
    )

    expect(warnings.list().map((w) => w.code)).toContain('missing:divisions')
  })

  // MusicXML types an offset as a decimal.
  test.each([
    ['2.0', { num: 3, den: 8 }],
    ['2.5', { num: 13, den: 32 }],
    ['-.5', { num: 7, den: 32 }],
  ])('moves the mark by an offset of %s exactly', (written, position) => {
    const { positions, warnings } = at(quarter + dynamic(`<offset>${written}</offset>`))

    expect(positions).toEqual([position])
    expect(warnings).toEqual([])
  })

  test('counts an offset in a decimal <divisions>', () => {
    const warnings = new WarningCollector()
    const score = readValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        '<attributes><divisions>2.5</divisions></attributes>' +
        '<note><pitch><step>C</step><octave>4</octave></pitch><duration>2.5</duration>' +
        `<type>quarter</type></note>${dynamic('<offset>1.25</offset>')}` +
        '</measure></part></score-partwise>',
      warnings,
    )

    expect(score.parts[0]?.measures[0]?.dynamics.map((d) => d.position)).toEqual([
      { num: 3, den: 8 },
    ])
    expect(warnings.list()).toEqual([])
  })

  // "1e1" is not how MusicXML writes a decimal, which is the source's problem.
  // Twenty digits pass the number's pattern but cannot be read back exactly,
  // which is this converter's.
  test.each([
    ['1e1', 'unresolved:element-value', 'is not a number of divisions'],
    ['99999999999999999999', 'unsupported:element', 'cannot be read exactly'],
  ])('leaves the mark where it was where the offset is "%s"', (written, code, reason) => {
    const { positions, warnings } = at(quarter + dynamic(`<offset>${written}</offset>`))

    expect(positions).toEqual([{ num: 1, den: 4 }])
    expect(warnings.map((w) => [w.element, w.code])).toEqual([['offset', code]])
    expect(warnings[0]?.message).toContain(reason)
  })

  // The other end of the bar is only knowable once a time signature is in
  // force. Without one, an offset running forward is applied whatever it
  // says, because there is nothing to say it has left the measure.
  function inTime(body: string) {
    const warnings = new WarningCollector()
    const score = readValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        '<attributes><divisions>4</divisions>' +
        '<time><beats>2</beats><beat-type>4</beat-type></time></attributes>' +
        `${body}</measure></part></score-partwise>`,
      warnings,
    )
    return {
      positions: (score.parts[0]?.measures[0]?.dynamics ?? []).map((d) => d.position),
      warnings: warnings.list(),
    }
  }

  // The start of the measure is inside it, not before it. The guard is
  // tested there as well as below it.
  test('applies an offset that reaches exactly the start of the bar', () => {
    const { positions, warnings } = inTime(quarter + dynamic('<offset>-4</offset>'))

    expect(positions).toEqual([{ num: 0, den: 1 }])
    expect(warnings).toEqual([])
  })

  test('applies an offset that stays inside the bar', () => {
    const { positions, warnings } = inTime(quarter + dynamic('<offset>2</offset>'))

    expect(positions).toEqual([{ num: 3, den: 8 }])
    expect(warnings).toEqual([])
  })

  // The barline itself is the last position in the measure, not past it.
  test('applies an offset that reaches exactly the end of the bar', () => {
    const { positions, warnings } = inTime(quarter + dynamic('<offset>4</offset>'))

    expect(positions).toEqual([{ num: 1, den: 2 }])
    expect(warnings).toEqual([])
  })

  test('leaves the mark where it was where the offset carries it past the last bar', () => {
    const { positions, warnings } = inTime(quarter + dynamic('<offset>8</offset>'))

    expect(positions).toEqual([{ num: 1, den: 4 }])
    expect(warnings.map((w) => w.element)).toEqual(['offset'])
    expect(warnings[0]?.message).toContain('past the end of the score')
  })

  // A time signature stated partway through the measure is the next
  // measure's, so the bar still ends where the one it opened with says.
  test('measures the bar by the time signature it opens with', () => {
    const later = '<attributes><time><beats>3</beats><beat-type>4</beat-type></time></attributes>'
    const { positions, warnings } = inTime(quarter + later + dynamic('<offset>8</offset>'))

    expect(positions).toEqual([{ num: 1, den: 4 }])
    expect(warnings.map((w) => w.code)).toEqual([
      'unrepresentable:mid-measure-time',
      'unrepresentable:element',
    ])
  })

  // Before any time signature there is no end to have passed, so the same
  // offset is applied rather than refused.
  test('applies an offset past two beats where no time signature is in force', () => {
    const { positions, warnings } = at(quarter + dynamic('<offset>8</offset>'))

    expect(positions).toEqual([{ num: 3, den: 4 }])
    expect(warnings).toEqual([])
  })
})

// <sound> is a playback element. A tempo it states is playback, not notation:
// MNX's tempo object is always drawn, so writing one from a <sound> would draw
// a metronome mark the source does not show. A <metronome> beside it is the
// drawn mark, and the <sound tempo> only echoes it for playback.
describe('the tempo a <sound> states', () => {
  function tempos(body: string) {
    const warnings = new WarningCollector()
    const score = readValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        `<attributes><divisions>4</divisions></attributes>${body}</measure></part></score-partwise>`,
      warnings,
    )
    return { tempos: score.globalMeasures[0]?.tempos ?? [], warnings: warnings.list() }
  }

  const quarter =
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
    '<type>quarter</type></note>'

  const soundTempoDropped = 'The "tempo" of a <sound> cannot be expressed in MNX.'

  test('drops a bare one rather than drawing a metronome the source never showed', () => {
    const { tempos: found, warnings } = tempos(
      '<direction><sound tempo="120"/></direction>' + quarter,
    )

    expect(found).toEqual([])
    expect(warnings.map((w) => w.message)).toContain(soundTempoDropped)
    // The report is written once the part is whole, so the measure it names
    // comes from the walk rather than from the element.
    expect(warnings.find((one) => one.message === soundTempoDropped)?.context.measure).toBe(1)
  })

  test('drops one written straight into the measure', () => {
    const { tempos: found, warnings } = tempos(`<sound tempo="88"/>${quarter}`)

    expect(found).toEqual([])
    expect(warnings.map((w) => w.message)).toContain(soundTempoDropped)
  })

  // The two say the same thing, and the metronome is the one that is drawn.
  test('passes over one that only restates a <metronome> beside it', () => {
    const { tempos: found, warnings } = tempos(
      '<direction><direction-type><metronome><beat-unit>half</beat-unit>' +
        '<per-minute>60</per-minute></metronome></direction-type>' +
        '<sound tempo="120"/></direction>' +
        quarter,
    )

    expect(found).toEqual([
      { position: { num: 0, den: 1 }, value: { base: 'half', dots: 0 }, bpm: 60 },
    ])
    expect(warnings.map((w) => w.message)).not.toContain(soundTempoDropped)
  })

  // The same mark written twice: the direction draws it, the <sound> beside it
  // repeats it for playback.
  test('passes over one at the same point as a tempo a <direction> already gave', () => {
    const { tempos: found, warnings } = tempos(
      '<direction><direction-type><metronome><beat-unit>quarter</beat-unit>' +
        '<per-minute>120</per-minute></metronome></direction-type></direction>' +
        '<sound tempo="120"/>' +
        quarter,
    )

    expect(found.map((t) => t.bpm)).toEqual([120])
    expect(warnings.map((w) => w.message)).not.toContain(soundTempoDropped)
  })

  test('drops one that falls later in the measure than a drawn metronome', () => {
    const { tempos: found, warnings } = tempos(
      '<direction><direction-type><metronome><beat-unit>quarter</beat-unit>' +
        '<per-minute>120</per-minute></metronome></direction-type></direction>' +
        quarter +
        '<sound tempo="90"/>',
    )

    expect(found.map((t) => t.bpm)).toEqual([120])
    expect(warnings.map((w) => w.message)).toContain(soundTempoDropped)
  })

  // The decision on the tempo waits until every part is read. Both warnings are
  // about one element, so the tempo comes after the other playback.
  test('reports the other playback it carries besides a dropped tempo', () => {
    const { tempos: found, warnings } = tempos(
      '<direction><sound tempo="100" dynamics="71"/></direction>' + quarter,
    )

    expect(found).toEqual([])
    expect(warnings.map((w) => w.message)).toEqual([
      'The "dynamics" of a <sound> cannot be expressed in MNX.',
      soundTempoDropped,
    ])
  })

  // Deciding it needs the whole score, and the losses read after it must not
  // therefore come before it in the report.
  test('reports one before the losses read after it', () => {
    const { warnings } = tempos(
      '<direction><sound tempo="100"/></direction>' + quarter + '<sound dynamics="71"/>',
    )

    expect(warnings.map((w) => w.message)).toEqual([
      soundTempoDropped,
      'The "dynamics" of a <sound> cannot be expressed in MNX.',
    ])
  })

  // Two statements at one point, not one written twice: the mark draws 120
  // and the <sound> plays 90. Passing the second over would drop a playback
  // tempo the source states.
  test('reports one stating a tempo the mark beside it does not', () => {
    const { warnings } = tempos(
      '<direction><direction-type><metronome><beat-unit>quarter</beat-unit>' +
        '<per-minute>120</per-minute></metronome></direction-type></direction>' +
        '<sound tempo="90"/>' +
        quarter,
    )

    expect(warnings.map((w) => w.message)).toEqual([soundTempoDropped])
  })

  // MusicXML counts a <sound tempo> in quarter notes whatever the mark's
  // beat, so a dotted quarter at 72 and a tempo of 108 are one statement.
  test('passes over one counting a dotted beat in quarter notes', () => {
    const { warnings } = tempos(
      '<direction><direction-type><metronome><beat-unit>quarter</beat-unit>' +
        '<beat-unit-dot/><per-minute>72</per-minute></metronome></direction-type>' +
        '<sound tempo="108"/></direction>' +
        quarter,
    )

    expect(warnings).toEqual([])
  })

  // An editor writes the echo of a quarter at 70 as 70.0002, and of a half at
  // 33.333 rounded to two decimals.
  test.each([
    ['70.0002', 'quarter', '70'],
    ['69.9998', 'quarter', '70'],
    ['66.67', 'half', '33.333'],
  ])('passes over %s as an echo of a %s at %s', (written, beat, perMinute) => {
    const { warnings } = tempos(
      `<direction><direction-type><metronome><beat-unit>${beat}</beat-unit>` +
        `<per-minute>${perMinute}</per-minute></metronome></direction-type>` +
        `<sound tempo="${written}"/></direction>` +
        quarter,
    )

    expect(warnings).toEqual([])
  })

  test.each(['70.02', '69.98'])('reports a tempo of %s beside a mark of 70', (written) => {
    const { warnings } = tempos(
      '<direction><direction-type><metronome><beat-unit>quarter</beat-unit>' +
        '<per-minute>70</per-minute></metronome></direction-type>' +
        `<sound tempo="${written}"/></direction>` +
        quarter,
    )

    expect(warnings.map((w) => w.message)).toEqual([soundTempoDropped])
  })

  test('reports one whose number is not a tempo at all', () => {
    const { warnings } = tempos(
      '<direction><direction-type><metronome><beat-unit>quarter</beat-unit>' +
        '<per-minute>120</per-minute></metronome></direction-type>' +
        '<sound tempo="fast"/></direction>' +
        quarter,
    )

    expect(warnings.map((w) => w.message)).toEqual([soundTempoDropped])
  })

  test('passes over an echo written with spaces around its number', () => {
    const { warnings } = tempos(
      '<direction><direction-type><metronome><beat-unit>quarter</beat-unit>' +
        '<per-minute>120</per-minute></metronome></direction-type>' +
        '<sound tempo=" 120 "/></direction>' +
        quarter,
    )

    expect(warnings).toEqual([])
  })

  // Number() reads each of these as 120, which would pass it over as an echo.
  test.each(['0x78', '1.2e2'])('reports a tempo of "%s" beside a mark of 120', (written) => {
    const { warnings } = tempos(
      '<direction><direction-type><metronome><beat-unit>quarter</beat-unit>' +
        '<per-minute>120</per-minute></metronome></direction-type>' +
        `<sound tempo="${written}"/></direction>` +
        quarter,
    )

    expect(warnings.map((w) => w.message)).toEqual([soundTempoDropped])
  })

  // A mark is the score's, drawn once, and every part carries the playback
  // echo of it.
  test('passes over one echoing a mark another part draws', () => {
    const warnings = new WarningCollector()
    const measure = (body: string) =>
      `<measure number="1"><attributes><divisions>4</divisions></attributes>${body}</measure>`
    readValid(
      '<score-partwise><part-list><score-part id="P1"/><score-part id="P2"/></part-list>' +
        `<part id="P1">${measure(
          '<direction><direction-type><metronome><beat-unit>quarter</beat-unit>' +
            '<per-minute>63</per-minute></metronome></direction-type>' +
            '<sound tempo="63"/></direction>' +
            quarter,
        )}</part>` +
        `<part id="P2">${measure('<sound tempo="63"/>' + quarter)}</part>` +
        '</score-partwise>',
      warnings,
    )

    expect(warnings.list()).toEqual([])
  })

  // A source is free to write the playback echo before the mark it echoes.
  test('passes over one written before the <metronome> it echoes', () => {
    const { tempos: found, warnings } = tempos(
      '<direction><sound tempo="120"/></direction>' +
        '<direction><direction-type><metronome><beat-unit>half</beat-unit>' +
        '<per-minute>60</per-minute></metronome></direction-type></direction>' +
        quarter,
    )

    expect(found).toEqual([
      { position: { num: 0, den: 1 }, value: { base: 'half', dots: 0 }, bpm: 60 },
    ])
    expect(warnings).toEqual([])
  })

  // Written straight into the measure rather than inside a <direction>, which
  // reaches the reader by another path.
  test('passes over a bare one written before the <metronome> it echoes', () => {
    const { tempos: found, warnings } = tempos(
      '<sound tempo="120"/>' +
        '<direction><direction-type><metronome><beat-unit>half</beat-unit>' +
        '<per-minute>60</per-minute></metronome></direction-type></direction>' +
        quarter,
    )

    expect(found).toHaveLength(1)
    expect(warnings).toEqual([])
  })

  // The mark is drawn a beat later, so the two are not the same statement and
  // the echo has nothing to echo.
  test('reports one whose <metronome> is at another point in the measure', () => {
    const { warnings } = tempos(
      '<sound tempo="120"/>' +
        quarter +
        '<direction><direction-type><metronome><beat-unit>half</beat-unit>' +
        '<per-minute>60</per-minute></metronome></direction-type></direction>' +
        quarter,
    )

    expect(warnings.map((w) => w.message)).toEqual([soundTempoDropped])
  })
})

// A hairpin grows or fades from here to somewhere later, often several
// measures away. MusicXML marks both ends and numbers them so they can be
// matched, as it does a slur. MNX states the pair once, on the end where it
// begins, pointing at the measure where it stops.
describe('hairpins', () => {
  /** The hairpins of a measure, failing on any other mark. */
  const hairpins = (marks: readonly Dynamic[] | undefined): GradualDynamic[] =>
    (marks ?? []).map((mark) => {
      if (mark.kind !== 'gradual') throw new Error(`Expected a hairpin, found ${mark.kind}.`)
      return mark
    })

  const NOTE =
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>' +
    '<type>quarter</type></note>'

  const wedge = (type: string, number = '1') =>
    `<direction><direction-type><wedge type="${type}" number="${number}"/></direction-type></direction>`

  function readMeasures(...bodies: string[]) {
    const warnings = new WarningCollector()
    const measures = bodies
      .map(
        (body, index) =>
          `<measure number="${String(index + 1)}">` +
          (index === 0 ? '<attributes><divisions>4</divisions></attributes>' : '') +
          `${body}</measure>`,
      )
      .join('')
    const score = readValid(
      `<score-partwise><part id="P1">${measures}</part></score-partwise>`,
      warnings,
    )
    return {
      dynamics: (score.parts[0]?.measures ?? []).map((m) => m.dynamics),
      texts: (score.parts[0]?.measures ?? []).map((m) => m.texts),
      warnings: warnings.list(),
    }
  }

  test('states a crescendo as a wedge opening out, with where it stops', () => {
    const { dynamics, warnings } = readMeasures(wedge('crescendo') + NOTE, NOTE + wedge('stop'))

    expect(dynamics[0]?.[0]).toEqual({
      kind: 'gradual',
      position: { num: 0, den: 1 },
      wedge: 'increasing',
      end: { measure: 1, position: { num: 1, den: 4 } },
      staff: undefined,
    })
    expect(dynamics[1]).toEqual([])
    expect(warnings).toEqual([])
  })

  test('states a diminuendo as a wedge closing', () => {
    const { dynamics } = readMeasures(wedge('diminuendo') + NOTE + wedge('stop'))

    expect(hairpins(dynamics[0])[0]?.wedge).toBe('decreasing')
    expect(hairpins(dynamics[0])[0]?.end).toEqual({ measure: 0, position: { num: 1, den: 4 } })
  })

  // Several may be open at once, so each number holds a stack and a stop
  // closes the most recently opened, as a slur does.
  test('matches each hairpin to the stop that carries its number', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('crescendo', '1') + wedge('diminuendo', '2') + NOTE,
      NOTE + wedge('stop', '2') + wedge('stop', '1'),
    )

    expect(hairpins(dynamics[0]).map((d) => d.wedge)).toEqual(['increasing', 'decreasing'])
    expect(warnings).toEqual([])
  })

  // A hairpin goes into the measure only once it closes, so it has to find
  // its place among the marks read after it. The f is pulled back before the
  // third hairpin, but written after it.
  test('keeps the hairpins among the other marks in the order of the source', () => {
    const mark = (value: string, offset = '') =>
      `<direction><direction-type><dynamics><${value}/></dynamics></direction-type>${offset}</direction>`
    const { dynamics, warnings } = readMeasures(
      '<direction><direction-type><dynamics><p/></dynamics>' +
        '<wedge type="crescendo" number="1"/></direction-type></direction>' +
        wedge('diminuendo', '2') +
        wedge('diminuendo', '4') +
        NOTE +
        mark('mf') +
        wedge('crescendo', '3') +
        mark('f', '<offset>-4</offset>') +
        wedge('stop', '1') +
        NOTE +
        wedge('stop', '2') +
        wedge('stop', '3'),
      mark('p') + wedge('crescendo', '5') + mark('f') + NOTE + wedge('stop', '5'),
    )

    const marks = dynamics.map((measure) =>
      measure.map((d) =>
        d.kind === 'gradual'
          ? `${d.wedge} to ${String(d.end.measure)}:${String(d.end.position.num)}/${String(d.end.position.den)}`
          : d.value,
      ),
    )
    expect(marks).toEqual([
      ['p', 'increasing to 0:1/4', 'decreasing to 0:1/2', 'mf', 'increasing to 0:1/2', 'f'],
      ['p', 'increasing to 1:1/4', 'f'],
    ])
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin starts where nothing ends it, and is not carried over.',
    ])
  })

  // Both hands hold a hairpin numbered 1 at once, as an exporter that numbers
  // each hand from 1 writes. Paired on the number alone, each would join the
  // other hand's stop.
  const staffWedge = (type: string, staff: string) =>
    `<direction><direction-type><wedge type="${type}" number="1"/></direction-type>` +
    `<staff>${staff}</staff></direction>`

  const bothHands = [1, 2]
    .map(
      (staff) =>
        (staff === 2 ? '<backup><duration>16</duration></backup>' : '') +
        '<note><pitch><step>C</step><octave>4</octave></pitch><duration>16</duration>' +
        `<type>whole</type><voice>${String(staff)}</voice><staff>${String(staff)}</staff></note>`,
    )
    .join('')

  function readTwoStaves(...bodies: string[]) {
    const warnings = new WarningCollector()
    const measures = bodies
      .map(
        (body, index) =>
          `<measure number="${String(index + 1)}">` +
          (index === 0
            ? '<attributes><divisions>4</divisions><staves>2</staves></attributes>'
            : '') +
          `${body}${bothHands}</measure>`,
      )
      .join('')
    const score = readValid(
      `<score-partwise><part id="P1">${measures}</part></score-partwise>`,
      warnings,
    )
    return {
      dynamics: (score.parts[0]?.measures ?? []).map((m) => m.dynamics),
      warnings: warnings.list(),
    }
  }

  // The second stop on staff 1 restates the first. The diminuendo beside it
  // has a stop of its own ahead, and staff 2's crescendo is closed by staff
  // 2's stop.
  test('leaves another staff its hairpin where a stop is restated beside the next start', () => {
    const forward = '<forward><duration>4</duration></forward>'
    const { dynamics, warnings } = readTwoStaves(
      staffWedge('crescendo', '1') + staffWedge('crescendo', '2'),
      staffWedge('stop', '1') +
        staffWedge('diminuendo', '1') +
        staffWedge('stop', '1') +
        forward +
        staffWedge('stop', '2') +
        forward +
        staffWedge('stop', '1') +
        '<backup><duration>8</duration></backup>',
    )

    expect(
      dynamics.map((measure) => hairpins(measure).map((d) => [d.wedge, d.staff, d.end])),
    ).toEqual([
      [
        ['increasing', 1, { measure: 1, position: { num: 0, den: 1 } }],
        ['increasing', 2, { measure: 1, position: { num: 1, den: 4 } }],
      ],
      [['decreasing', 1, { measure: 1, position: { num: 1, den: 2 } }]],
    ])
    expect(hairpins(dynamics.flat()).some((d) => d.staffEnd !== undefined)).toBe(false)
    expect(warnings).toEqual([])
  })

  // Staff 2's diminuendo has no stop of its own, so the second stop on staff
  // 1 is its stop, even beside the next hairpin's start.
  test('ends a hairpin on another staff with a second stop beside the next start', () => {
    const { dynamics, warnings } = readTwoStaves(
      staffWedge('crescendo', '1') + staffWedge('diminuendo', '2'),
      staffWedge('stop', '1') +
        staffWedge('diminuendo', '1') +
        staffWedge('stop', '1') +
        '<forward><duration>8</duration></forward>' +
        staffWedge('stop', '1') +
        '<backup><duration>8</duration></backup>',
    )

    expect(
      dynamics.map((measure) => hairpins(measure).map((d) => [d.wedge, d.staff, d.staffEnd])),
    ).toEqual([
      [
        ['increasing', 1, undefined],
        ['decreasing', 2, 1],
      ],
      [['decreasing', 1, undefined]],
    ])
    expect(warnings).toEqual([])
  })

  // Staff 2's diminuendo has no stop of its own, so the second stop on staff
  // 1 is its stop, not a restated one.
  test('ends a hairpin on another staff with a second stop at one point', () => {
    const { dynamics, warnings } = readTwoStaves(
      staffWedge('crescendo', '1') + staffWedge('diminuendo', '2'),
      staffWedge('stop', '1') + staffWedge('stop', '1'),
    )

    expect(hairpins(dynamics[0]).map((d) => [d.wedge, d.staff, d.staffEnd])).toEqual([
      ['increasing', 1, undefined],
      ['decreasing', 2, 1],
    ])
    expect(warnings).toEqual([])
  })

  // Staff 2's diminuendo has no stop of its own next on its staff, so staff
  // 1's stop ends it: the next end there opens another hairpin, belongs to
  // another number, or is on staff 1.
  const forward = (duration: number) =>
    `<forward><duration>${String(duration)}</duration></forward>`
  const numberTwo = (type: string) =>
    `<direction><direction-type><wedge type="${type}" number="2"/></direction-type>` +
    '<staff>2</staff></direction>'
  test.each([
    ['a start', staffWedge('crescendo', '2') + forward(4) + staffWedge('stop', '2'), 8],
    ['another number', numberTwo('stop'), 4],
    ['staff 1', staffWedge('stop', '1'), 4],
  ])('ends a hairpin on another staff where its next end there is %s', (_what, after, length) => {
    const { dynamics } = readTwoStaves(
      staffWedge('diminuendo', '2') + numberTwo('crescendo'),
      staffWedge('stop', '1') +
        forward(4) +
        after +
        `<backup><duration>${String(length)}</duration></backup>`,
    )

    expect(hairpins(dynamics[0])[0]).toMatchObject({
      wedge: 'decreasing',
      staff: 2,
      staffEnd: 1,
      end: { measure: 1, position: { num: 0, den: 1 } },
    })
  })

  test('pairs a hairpin with the stop on its own staff', () => {
    const { dynamics, warnings } = readTwoStaves(
      staffWedge('crescendo', '1'),
      staffWedge('diminuendo', '2'),
      staffWedge('stop', '1'),
      staffWedge('stop', '2'),
    )

    expect(dynamics[0]?.[0]).toMatchObject({ wedge: 'increasing', staff: 1, end: { measure: 2 } })
    expect(dynamics[1]?.[0]).toMatchObject({ wedge: 'decreasing', staff: 2, end: { measure: 3 } })
    expect(dynamics.flat().map((d) => d.kind === 'gradual' && d.staffEnd)).toEqual([
      undefined,
      undefined,
    ])
    expect(warnings).toEqual([])
  })

  // MNX draws such a hairpin diagonally, from the staff it starts on to the
  // one it stops on.
  test('ends a hairpin on the staff its stop names', () => {
    const { dynamics, warnings } = readTwoStaves(
      staffWedge('crescendo', '1'),
      staffWedge('stop', '2'),
    )

    expect(dynamics[0]?.[0]).toMatchObject({ staff: 1, staffEnd: 2, end: { measure: 1 } })
    expect(warnings).toEqual([])
  })

  // An exporter writes a hairpin that starts and stops at one point with its
  // stop first. Left as an orphan, the stop frees the start to take a later
  // stop of its number, here the other hand's, two measures on.
  test('pairs a stop written at the barline with a start of its number just after', () => {
    const atBarline = (wedge: string) =>
      `<forward><duration>16</duration></forward>${wedge}<backup><duration>16</duration></backup>`
    const atHalf = (wedge: string) =>
      `<forward><duration>8</duration></forward>${wedge}<backup><duration>8</duration></backup>`
    const { dynamics, warnings } = readTwoStaves(
      atBarline(staffWedge('stop', '1')),
      staffWedge('crescendo', '1') + atHalf(staffWedge('crescendo', '1')),
      staffWedge('stop', '1'),
      staffWedge('stop', '2'),
    )

    expect(dynamics.flat()).toEqual([
      expect.objectContaining({
        position: { num: 1, den: 2 },
        staff: 1,
        end: { measure: 2, position: { num: 0, den: 1 } },
      }),
    ])
    expect(dynamics[1]?.[0]).not.toHaveProperty('staffEnd')
    expect(warnings.map((w) => [w.code, w.context.measure, w.message])).toEqual([
      [
        'unclosed:spanner',
        2,
        'A hairpin stops at the point where it starts, and is not carried over.',
      ],
      ['unclosed:spanner', 4, 'A hairpin stops where none had started, and is not carried over.'],
    ])
  })

  // The stop has no hairpin open on its own staff, so it could close the
  // other hand's. The start written beside it is the one it belongs to.
  test('pairs a stop with a start beside it before reaching to another staff', () => {
    const at = (divisions: number, wedge: string) =>
      `<forward><duration>${String(divisions)}</duration></forward>${wedge}` +
      `<backup><duration>${String(divisions)}</duration></backup>`
    const { dynamics, warnings } = readTwoStaves(
      staffWedge('crescendo', '1') +
        at(8, staffWedge('stop', '2') + staffWedge('crescendo', '2')) +
        at(12, staffWedge('stop', '1')),
    )

    expect(dynamics.flat()).toEqual([
      expect.objectContaining({ staff: 1, end: { measure: 0, position: { num: 3, den: 4 } } }),
    ])
    expect(dynamics[0]?.[0]).not.toHaveProperty('staffEnd')
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin stops at the point where it starts, and is not carried over.',
    ])
  })

  // The second stop restates the first. The diminuendo beside it has no stop
  // of its own before the next start of its number, so the second stop is its
  // stop, written first.
  test('pairs a restated stop with a start beside it that nothing else closes', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('crescendo') + NOTE + NOTE + wedge('stop') + wedge('stop') + wedge('diminuendo') + NOTE,
      wedge('crescendo') + NOTE + wedge('stop'),
      NOTE + wedge('stop'),
    )

    expect(hairpins(dynamics[0]).map((d) => [d.wedge, d.end])).toEqual([
      ['increasing', { measure: 0, position: { num: 1, den: 2 } }],
    ])
    expect(hairpins(dynamics[1]).map((d) => [d.wedge, d.end])).toEqual([
      ['increasing', { measure: 1, position: { num: 1, den: 4 } }],
    ])
    expect(warnings.map((w) => [w.context.measure, w.message])).toEqual([
      [1, 'A hairpin stops at the point where it starts, and is not carried over.'],
      [3, 'A hairpin stops where none had started, and is not carried over.'],
    ])
  })

  // Each is a stop and a start at two different instants, or of two numbers,
  // so the start is a hairpin of its own and the stop closes nothing.
  test.each([
    ['of another number', [NOTE + wedge('stop', '2') + wedge('crescendo') + NOTE + wedge('stop')]],
    [
      'later in the measure',
      [NOTE + wedge('stop') + NOTE + wedge('crescendo') + NOTE + wedge('stop')],
    ],
    [
      'after a stop short of the barline',
      [NOTE + wedge('stop') + NOTE, wedge('crescendo') + NOTE + wedge('stop')],
    ],
    [
      'past the first beat after the barline',
      [NOTE + wedge('stop'), NOTE + wedge('crescendo') + NOTE + wedge('stop')],
    ],
    [
      'a measure after the next',
      [NOTE + wedge('stop'), NOTE, wedge('crescendo') + NOTE + wedge('stop')],
    ],
  ])('keeps a start %s apart from a stop that closes nothing', (_where, bodies) => {
    const { dynamics, warnings } = readMeasures(...bodies)

    expect(dynamics.flat()).toEqual([expect.objectContaining({ wedge: 'increasing' })])
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin stops where none had started, and is not carried over.',
    ])
  })

  test('names the wording that goes with a hairpin of no length', () => {
    const { dynamics, warnings } = readMeasures(
      NOTE +
        wedge('stop') +
        '<direction><direction-type>' +
        '<dynamics><other-dynamics>cresc.</other-dynamics></dynamics>' +
        '<wedge type="crescendo" number="1"/>' +
        '</direction-type></direction>' +
        NOTE,
    )

    expect(dynamics.flat()).toEqual([])
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin stops at the point where it starts, and is not carried over, ' +
        'nor its wording "cresc.".',
    ])
  })

  // Stopping one hairpin and starting the next at one point is the usual way
  // to write a crescendo turning into a diminuendo.
  test('opens a hairpin where a stop closes the one before it', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('crescendo') + NOTE + wedge('stop') + wedge('diminuendo') + NOTE + wedge('stop'),
    )

    expect(hairpins(dynamics[0]).map((d) => d.wedge)).toEqual(['increasing', 'decreasing'])
    expect(warnings).toEqual([])
  })

  // A hairpin naming no staff can be the one a stop on staff 1 closes, so the
  // stop closes it rather than taking the start written beside it.
  test.each([
    ['the start', '', '1'],
    ['the stop and the next start', '1', ''],
  ])(
    'closes a hairpin where %s names no staff, before the start beside the stop',
    (_what, first, then) => {
      const named = (type: string, staff: string) =>
        staff === '' ? wedge(type) : staffWedge(type, staff)
      const { dynamics, warnings } = readTwoStaves(
        named('crescendo', first),
        named('stop', then) + named('diminuendo', then),
        named('stop', then),
      )

      expect(dynamics.flat().map((d) => d.kind === 'gradual' && [d.wedge, d.end.measure])).toEqual([
        ['increasing', 1],
        ['decreasing', 2],
      ])
      expect(warnings).toEqual([])
    },
  )

  // In a measure the notes leave short of its time signature, the barline is
  // where the signature puts it, past the last note.
  test('takes the barline from the time signature where the notes stop short of it', () => {
    const { dynamics, warnings } = readMeasures(
      '<attributes><time><beats>2</beats><beat-type>4</beat-type></time></attributes>' +
        NOTE +
        wedge('stop'),
      wedge('crescendo') + NOTE + wedge('stop'),
    )

    expect(dynamics.flat()).toEqual([expect.objectContaining({ wedge: 'increasing' })])
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin stops where none had started, and is not carried over.',
    ])
  })

  // The other hand's stop is no stop of this hairpin.
  test('leaves a stop on another staff an orphan where a hairpin starts', () => {
    const { dynamics, warnings } = readTwoStaves(
      staffWedge('stop', '2') + staffWedge('crescendo', '1'),
      staffWedge('stop', '1'),
    )

    expect(dynamics[0]?.[0]).toMatchObject({ staff: 1, end: { measure: 1 } })
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin stops where none had started, and is not carried over.',
    ])
  })

  // A hairpin naming no staff applies to every staff of the part.
  test('ends a hairpin naming no staff on none', () => {
    const { dynamics, warnings } = readTwoStaves(
      '<direction><direction-type><wedge type="crescendo"/></direction-type></direction>',
      staffWedge('stop', '2'),
    )

    expect(dynamics[0]?.[0]).toMatchObject({ staff: undefined, end: { measure: 1 } })
    expect(dynamics[0]?.[0]).not.toHaveProperty('staffEnd')
    expect(warnings).toEqual([])
  })

  // A hairpin the reader dropped still takes its place in the pairing, so the
  // stop the source wrote for it is consumed with it. It has to take that
  // place on its own staff: otherwise the other hand's stop closes on it, and
  // the hairpin that hand opened ends at the wrong stop.
  test('pairs a stop with the dropped start on its own staff', () => {
    const { dynamics, warnings } = readTwoStaves(
      staffWedge('sideways', '1') + staffWedge('crescendo', '2'),
      staffWedge('stop', '1'),
      staffWedge('stop', '2'),
    )

    expect(dynamics[0]?.[0]).toMatchObject({ wedge: 'increasing', staff: 2, end: { measure: 2 } })
    expect(warnings.map((w) => w.code)).toEqual(['unresolved:attribute-value'])
  })

  // A stop closes the most recently opened hairpin of its number, and which
  // one that is cannot be known while the measure is still being read: a
  // <backup> puts the second voice's start after the first voice's stop in the
  // document, and before it in the music. So the wording written at a closing
  // edge has to wait for the pairing too, or it qualifies the wrong hairpin.
  test('carries closing wording onto the hairpin the stop really closes', () => {
    const voiced = (step: string, voice: number) =>
      `<note><pitch><step>${step}</step><octave>4</octave></pitch>` +
      `<duration>4</duration><voice>${String(voice)}</voice><type>quarter</type></note>`
    const { dynamics, warnings } = readMeasures(
      wedge('crescendo') +
        voiced('C', 1).repeat(2) +
        '<direction><direction-type>' +
        '<dynamics><other-dynamics>smorz.</other-dynamics></dynamics>' +
        '<wedge type="stop" number="1"/>' +
        '</direction-type></direction>' +
        voiced('C', 1).repeat(2) +
        '<backup><duration>16</duration></backup>' +
        voiced('E', 2) +
        wedge('diminuendo') +
        voiced('E', 2).repeat(2) +
        wedge('stop') +
        voiced('E', 2),
    )

    expect(
      hairpins(dynamics[0]).map((d) => ({ wedge: d.wedge, suffix: d.suffix, end: d.end })),
    ).toEqual([
      { wedge: 'increasing', suffix: undefined, end: { measure: 0, position: { num: 3, den: 4 } } },
      { wedge: 'decreasing', suffix: 'smorz.', end: { measure: 0, position: { num: 1, den: 2 } } },
    ])
    expect(warnings).toEqual([])
  })

  const half = (voice: number) =>
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>8</duration>' +
    `<voice>${String(voice)}</voice><type>half</type></note>`
  const BACK_TO_START = '<backup><duration>16</duration></backup>'

  describe('hairpins of one number in two voices', () => {
    const rest = (voice: number, quarters: number) =>
      `<note><rest/><duration>${String(quarters * 4)}</duration>` +
      `<voice>${String(voice)}</voice></note>`
    // Voice 0 stands for a direction that names no voice.
    const inVoice = (type: string, voice: number, side = '') =>
      `<direction${side && ` placement="${side}"`}><direction-type>` +
      `<wedge type="${type}" number="1"/></direction-type>` +
      `${voice === 0 ? '' : `<voice>${String(voice)}</voice>`}</direction>`
    const ends = (body: string) => {
      const { dynamics, warnings } = readMeasures(body)
      return {
        ends: hairpins(dynamics[0]).map((d) => [d.wedge, d.end.position]),
        sides: hairpins(dynamics[0]).map((d) => d.placement),
        lost: warnings.map((w) => w.message),
      }
    }

    test('each end at the stop of their own voice', () => {
      expect(
        ends(
          inVoice('crescendo', 1) +
            rest(1, 2) +
            inVoice('stop', 1) +
            rest(1, 2) +
            BACK_TO_START +
            inVoice('diminuendo', 2) +
            rest(2, 3) +
            inVoice('stop', 2) +
            rest(2, 1),
        ),
      ).toMatchObject({
        ends: [
          ['increasing', { num: 1, den: 2 }],
          ['decreasing', { num: 3, den: 4 }],
        ],
        lost: [],
      })
    })

    // The start left open is not stretched to a stop the newer hairpin needs.
    test.each([
      ['is never stopped', [inVoice('crescendo', 1) + rest(1, 4)]],
      [
        'is stopped once for the two voices that start it',
        [inVoice('crescendo', 1) + inVoice('crescendo', 2) + rest(1, 4) + inVoice('stop', 1)],
      ],
    ])('stop the newer one where the older one %s', (_, before) => {
      const { dynamics } = readMeasures(
        ...before,
        rest(1, 4),
        inVoice('diminuendo', before[0]!.includes('stop') ? 1 : 2) + rest(1, 4),
        rest(1, 4) + inVoice('stop', before[0]!.includes('stop') ? 2 : 1),
      )

      expect(hairpins(dynamics[2])).toMatchObject([{ wedge: 'decreasing', end: { measure: 3 } }])
    })

    // Neither stop ahead can close the newer hairpin, so it needs this one.
    test.each([
      ['number', '2', 1],
      ['staff', '1', 2],
    ])('stop the newer one where the next stop of its voice has another %s', (_, number, staff) => {
      const placed = (
        type: string,
        voice: number,
        more: { number?: string; staff?: number } = {},
      ) =>
        `<direction><direction-type><wedge type="${type}" number="${more.number ?? '1'}"/>` +
        `</direction-type><voice>${String(voice)}</voice>` +
        `<staff>${String(more.staff ?? 1)}</staff></direction>`
      const { dynamics } = readMeasures(
        '<attributes><staves>2</staves></attributes>' + placed('crescendo', 1) + rest(1, 4),
        placed('diminuendo', 2) + rest(1, 4),
        rest(1, 4) + placed('stop', 1),
        rest(1, 4) + placed('stop', 2, { number, staff }),
      )

      expect(hairpins(dynamics[1])).toMatchObject([{ wedge: 'decreasing', end: { measure: 2 } }])
    })

    test('each take the side a point partway along states in their own voice', () => {
      expect(
        ends(
          inVoice('crescendo', 1) +
            rest(1, 1) +
            inVoice('continue', 1, 'above') +
            rest(1, 1) +
            inVoice('stop', 1) +
            rest(1, 2) +
            BACK_TO_START +
            inVoice('diminuendo', 2) +
            rest(2, 1) +
            inVoice('continue', 2, 'below') +
            rest(2, 2) +
            inVoice('stop', 2) +
            rest(2, 1),
        ),
      ).toMatchObject({ sides: ['above', 'below'], lost: [] })
    })

    // Neither stop is in the voice of a start, so each closes the last to start.
    test.each([
      ['in another voice', 3],
      ['with no voice', 0],
    ])('end at a stop %s in the order they start', (_, voice) => {
      expect(
        ends(
          inVoice('crescendo', 0) +
            rest(1, 1) +
            inVoice('diminuendo', 2) +
            rest(1, 1) +
            inVoice('stop', voice) +
            rest(1, 1) +
            inVoice('stop', voice) +
            rest(1, 1),
        ),
      ).toMatchObject({
        ends: [
          ['increasing', { num: 3, den: 4 }],
          ['decreasing', { num: 1, den: 2 }],
        ],
        lost: [],
      })
    })
  })

  test('ends a hairpin at a stop in another voice', () => {
    const inVoice = (type: string, voice: number) =>
      `<direction><direction-type><wedge type="${type}"/></direction-type>` +
      `<voice>${String(voice)}</voice></direction>`
    const { dynamics, warnings } = readMeasures(
      inVoice('crescendo', 1) + half(1) + half(1) + BACK_TO_START + half(2) + inVoice('stop', 2),
    )

    expect(hairpins(dynamics[0]).map((d) => d.end.position)).toEqual([{ num: 1, den: 2 }])
    expect(warnings).toEqual([])
  })

  test('writes a hairpin restated in each voice once', () => {
    const inVoice = (voice: number) =>
      wedge('crescendo') + half(voice) + wedge('stop') + half(voice)
    const { dynamics, warnings } = readMeasures(inVoice(1) + BACK_TO_START + inVoice(2))

    expect(dynamics[0]).toEqual([
      expect.objectContaining({
        wedge: 'increasing',
        end: { measure: 0, position: { num: 1, den: 2 } },
      }),
    ])
    expect(warnings).toEqual([])
  })

  // Written in the document before the restated stop, the diminuendo is no
  // hairpin of no length that the stop opens.
  test('leaves the next hairpin its start where another voice restates a stop', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('crescendo') +
        half(1) +
        wedge('stop') +
        wedge('diminuendo') +
        half(1) +
        wedge('stop') +
        BACK_TO_START +
        half(2) +
        wedge('stop') +
        half(2),
    )

    expect(hairpins(dynamics[0]).map((d) => [d.wedge, d.end])).toEqual([
      ['increasing', { measure: 0, position: { num: 1, den: 2 } }],
      ['decreasing', { measure: 0, position: { num: 1, den: 1 } }],
    ])
    expect(warnings).toEqual([])
  })

  // Only a restated stop leaves the start beside it to a stop of its own.
  test('pairs a stop that restates nothing with the start beside it', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('stop') + wedge('crescendo') + half(1) + wedge('stop') + half(1),
    )

    expect(hairpins(dynamics[0])).toEqual([])
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin stops at the point where it starts, and is not carried over.',
      'A hairpin stops where none had started, and is not carried over.',
    ])
  })

  test('pairs a restated stop with a start written before both stops that nothing else closes', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('crescendo') + half(1) + wedge('diminuendo') + wedge('stop') + wedge('stop') + half(1),
    )

    expect(hairpins(dynamics[0]).map((d) => [d.wedge, d.end])).toEqual([
      ['increasing', { measure: 0, position: { num: 1, den: 2 } }],
    ])
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin stops at the point where it starts, and is not carried over.',
    ])
  })

  test('leaves the next hairpin its start where another voice restates a stop before it', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('crescendo') +
        half(1) +
        wedge('stop') +
        half(1) +
        BACK_TO_START +
        half(2) +
        wedge('stop') +
        wedge('diminuendo') +
        half(2) +
        wedge('stop'),
    )

    expect(hairpins(dynamics[0]).map((d) => [d.wedge, d.end])).toEqual([
      ['increasing', { measure: 0, position: { num: 1, den: 2 } }],
      ['decreasing', { measure: 0, position: { num: 1, den: 1 } }],
    ])
    expect(warnings).toEqual([])
  })

  test('leaves the next hairpin its start where the voice restating a stop is written first', () => {
    const { dynamics, warnings } = readMeasures(
      half(2) +
        wedge('stop') +
        half(2) +
        BACK_TO_START +
        wedge('crescendo') +
        half(1) +
        wedge('stop') +
        wedge('diminuendo') +
        half(1) +
        wedge('stop'),
    )

    expect(hairpins(dynamics[0]).map((d) => [d.wedge, d.end])).toEqual([
      ['increasing', { measure: 0, position: { num: 1, den: 2 } }],
      ['decreasing', { measure: 0, position: { num: 1, den: 1 } }],
    ])
    expect(warnings).toEqual([])
  })

  test('leaves the next measure its hairpin where another voice restates a stop at the barline', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('crescendo') +
        half(1) +
        half(1) +
        wedge('stop') +
        BACK_TO_START +
        half(2) +
        half(2) +
        wedge('stop'),
      wedge('diminuendo') + half(1) + wedge('stop') + half(1),
    )

    expect(dynamics.map((measure) => hairpins(measure).map((d) => d.wedge))).toEqual([
      ['increasing'],
      ['decreasing'],
    ])
    expect(warnings).toEqual([])
  })

  test('reports no restated stop that states the niente of the stop it restates', () => {
    const niente =
      '<direction><direction-type><wedge type="stop" number="1" niente="yes"/></direction-type></direction>'
    const { dynamics, warnings } = readMeasures(
      wedge('diminuendo') + half(1) + niente + half(1) + BACK_TO_START + half(2) + niente + half(2),
    )

    expect(hairpins(dynamics[0]).map((d) => d.wedge)).toEqual(['decreasing'])
    expect(warnings.map((w) => [w.code, w.attribute])).toEqual([
      ['unrepresentable:attribute', 'niente'],
    ])
  })

  // The stop of hairpin 2 between the diminuendo and the next start of its
  // number closes no hairpin of the diminuendo's number.
  test('pairs a restated stop with a start beside it that only another number closes', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('crescendo') +
        wedge('crescendo', '2') +
        NOTE +
        NOTE +
        wedge('stop') +
        wedge('stop') +
        wedge('diminuendo') +
        NOTE +
        wedge('stop', '2') +
        NOTE,
      wedge('crescendo') + NOTE + wedge('stop'),
    )

    expect(hairpins(dynamics[0]).map((d) => [d.wedge, d.end])).toEqual([
      ['increasing', { measure: 0, position: { num: 1, den: 2 } }],
      ['increasing', { measure: 0, position: { num: 3, den: 4 } }],
    ])
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin stops at the point where it starts, and is not carried over.',
    ])
  })

  // The niente the restated stop states is no part of the stop it restates.
  test('reports a restated stop that states niente the first does not', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('diminuendo') +
        half(1) +
        wedge('stop') +
        half(1) +
        BACK_TO_START +
        half(2) +
        '<direction><direction-type><wedge type="stop" number="1" niente="yes"/></direction-type></direction>' +
        half(2),
    )

    expect(hairpins(dynamics[0]).map((d) => d.wedge)).toEqual(['decreasing'])
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin stops where none had started, and is not carried over.',
    ])
  })

  const stopWith = (words: string) =>
    '<direction><direction-type><wedge type="stop" number="1"/>' +
    `<dynamics><other-dynamics>${words}</other-dynamics></dynamics></direction-type></direction>`

  test('reports no wording a restated stop shares with the stop it restates', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('crescendo') +
        half(1) +
        stopWith('poco') +
        half(1) +
        BACK_TO_START +
        half(2) +
        stopWith('poco') +
        half(2),
    )

    expect(hairpins(dynamics[0]).map((d) => d.suffix)).toEqual(['poco'])
    expect(warnings).toEqual([])
  })

  test('writes wording a restated stop does not share with the stop it restates as text', () => {
    const { dynamics, texts, warnings } = readMeasures(
      wedge('crescendo') +
        half(1) +
        stopWith('poco') +
        half(1) +
        BACK_TO_START +
        half(2) +
        stopWith('smorz.') +
        half(2),
    )

    expect(hairpins(dynamics[0]).map((d) => d.suffix)).toEqual(['poco'])
    expect(texts[0]?.map(({ chunks }) => chunks)).toEqual([['smorz.']])
    expect(warnings).toEqual([])
  })

  test('writes the wording of a restated stop that states niente the first does not as text', () => {
    const nienteWith = (words: string) =>
      '<direction><direction-type><wedge type="stop" number="1" niente="yes"/>' +
      `<dynamics><other-dynamics>${words}</other-dynamics></dynamics></direction-type></direction>`
    const { texts, warnings } = readMeasures(
      wedge('diminuendo') +
        half(1) +
        stopWith('poco') +
        half(1) +
        BACK_TO_START +
        half(2) +
        nienteWith('poco') +
        half(2),
    )

    expect(texts[0]?.map(({ chunks }) => chunks)).toEqual([['poco']])
    expect(warnings.map((w) => w.code)).toEqual(['unclosed:spanner'])
  })

  test('reports a stop of another number, or at another point, than the one that closes', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('crescendo') +
        half(1) +
        wedge('stop', '2') +
        wedge('stop') +
        half(1) +
        BACK_TO_START +
        half(2) +
        wedge('stop', '3') +
        half(2) +
        wedge('stop'),
    )

    expect(dynamics[0]).toEqual([expect.objectContaining({ wedge: 'increasing' })])
    expect(warnings.map((w) => w.message)).toEqual(
      Array<string>(3).fill('A hairpin stops where none had started, and is not carried over.'),
    )
  })

  test('reports a stop on another staff beside the stop that closes a hairpin', () => {
    const { dynamics, warnings } = readTwoStaves(
      staffWedge('crescendo', '1'),
      staffWedge('stop', '1') + staffWedge('stop', '2'),
    )

    expect(dynamics[0]).toEqual([
      expect.objectContaining({ staff: 1, end: { measure: 1, position: { num: 0, den: 1 } } }),
    ])
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin stops where none had started, and is not carried over.',
    ])
  })

  // MNX requires a gradual dynamic to state where it ends.
  test('drops a hairpin nothing closes, and reports it', () => {
    const { dynamics, warnings } = readMeasures(wedge('crescendo') + NOTE)

    expect(dynamics[0]).toEqual([])
    expect(warnings.map((w) => [w.code, w.element])).toEqual([['unclosed:spanner', 'wedge']])
    expect(warnings[0]?.message).toBe(
      'A hairpin starts where nothing ends it, and is not carried over.',
    )
  })

  test('names the wording that goes with a hairpin nothing closes', () => {
    const { dynamics, warnings } = readMeasures(
      '<direction><direction-type>' +
        '<dynamics><other-dynamics>cresc.</other-dynamics></dynamics>' +
        '<wedge type="crescendo" number="1"/>' +
        '<dynamics><other-dynamics>poco a poco</other-dynamics></dynamics>' +
        '</direction-type></direction>' +
        NOTE,
    )

    expect(dynamics[0]).toEqual([])
    expect(warnings.map((w) => w.message)).toEqual([
      'A hairpin starts where nothing ends it, and is not carried over, nor its wording ' +
        '"cresc." and "poco a poco".',
    ])
  })

  test('drops only the hairpin nothing closes, and keeps the marks around it', () => {
    const { dynamics } = readMeasures(
      wedge('crescendo') +
        NOTE +
        wedge('stop') +
        '<direction><direction-type><dynamics><f/></dynamics></direction-type></direction>' +
        wedge('diminuendo') +
        NOTE,
    )

    expect(dynamics[0]).toHaveLength(2)
    expect(dynamics[0]).toMatchObject([{ wedge: 'increasing' }, { value: 'f' }])
  })

  test('reports a stop where no hairpin had started', () => {
    const { dynamics, warnings } = readMeasures(NOTE + wedge('stop'))

    expect(dynamics[0]).toEqual([])
    expect(warnings.map((w) => w.element)).toEqual(['wedge'])
    expect(warnings[0]?.message).toContain('none had started')
  })

  const placedWedge =
    '<direction placement="below"><direction-type><wedge type="crescendo" number="1"/>' +
    '</direction-type></direction>'

  test('reads the side a hairpin is drawn on', () => {
    const { dynamics } = readMeasures(placedWedge + NOTE + wedge('stop'))

    expect(dynamics[0]?.[0]?.placement).toBe('below')
  })

  const placedStop = (side: string) =>
    `<direction placement="${side}"><direction-type><wedge type="stop" number="1"/>` +
    '</direction-type></direction>'

  // MNX states one side for the whole hairpin.
  test('reports a stop on another side than its hairpin starts on', () => {
    const { dynamics, warnings } = readMeasures(placedWedge + NOTE, NOTE + placedStop('above'))

    expect(dynamics[0]?.[0]?.placement).toBe('below')
    expect(warnings).toEqual([
      {
        code: 'unrepresentable:attribute',
        message:
          'A hairpin stops on another side of the staff than it starts on, and MNX states ' +
          'one side for the whole of it. The first stated is the one converted.',
        element: 'direction',
        attribute: 'placement',
        context: { part: 'P1', measure: 2, line: 1 },
      },
    ])
  })

  test('says nothing of a stop on the side its hairpin starts on', () => {
    const { warnings } = readMeasures(placedWedge + NOTE + placedStop('below'))

    expect(warnings).toEqual([])
  })

  test('takes the side of a hairpin from its stop where its start states none', () => {
    const { dynamics, warnings } = readMeasures(wedge('crescendo') + NOTE + placedStop('above'))

    expect(dynamics[0]?.[0]?.placement).toBe('above')
    expect(warnings).toEqual([])
  })

  describe('the side of a hairpin that stops on another staff', () => {
    // Staff 0 stands for a direction that names no staff.
    const onStaff = (staff: number, type: string, side: string) =>
      `<direction${side && ` placement="${side}"`}><direction-type>` +
      `<wedge type="${type}" number="1"/></direction-type>` +
      `${staff === 0 ? '' : `<staff>${String(staff)}</staff>`}</direction>`
    const between = (from: [number, string], to: [number, string]) =>
      readMeasures(
        '<attributes><staves>3</staves></attributes>' +
          onStaff(from[0], 'crescendo', from[1]) +
          NOTE +
          onStaff(to[0], 'stop', to[1]),
      )

    // The space between two staves is below the upper one and above the lower one.
    test.each<[[number, string], [number, string], string]>([
      [[1, ''], [2, 'above'], 'below'],
      [[2, ''], [1, 'below'], 'above'],
      [[1, 'below'], [2, 'above'], 'below'],
      [[2, 'above'], [1, 'below'], 'above'],
      [[2, ''], [2, 'above'], 'above'],
      [[2, ''], [0, 'above'], 'above'],
      [[0, ''], [2, 'above'], 'above'],
    ])('from %j to %j is %s', (from, to, side) => {
      const { dynamics, warnings } = between(from, to)

      expect(dynamics[0]?.[0]?.placement).toBe(side)
      expect(warnings).toEqual([])
    })

    test.each<[[number, string], [number, string], string | undefined]>([
      [[1, ''], [2, 'below'], undefined],
      [[2, ''], [1, 'above'], undefined],
      [[1, ''], [3, 'above'], undefined],
      [[1, 'below'], [2, 'below'], 'below'],
      [[1, 'above'], [2, 'above'], 'above'],
    ])('from %j to %j is reported', (from, to, side) => {
      const { dynamics, warnings } = between(from, to)

      expect(dynamics[0]?.[0]?.placement).toBe(side)
      expect(warnings.map((w) => [w.code, w.attribute])).toEqual([
        ['unrepresentable:attribute', 'placement'],
      ])
      expect(warnings[0]?.message.includes('converted without its side')).toBe(side === undefined)
    })
  })

  test('takes the side of a hairpin from a stop written again', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('crescendo') + NOTE + wedge('stop') + placedStop('above'),
    )

    expect(dynamics[0]?.[0]?.placement).toBe('above')
    expect(warnings).toEqual([])
  })

  test('reports a stop written again on another side', () => {
    const { dynamics, warnings } = readMeasures(
      placedWedge + NOTE + wedge('stop') + placedStop('above'),
    )

    expect(dynamics[0]?.[0]?.placement).toBe('below')
    expect(warnings.map((w) => [w.code, w.attribute])).toEqual([
      ['unrepresentable:attribute', 'placement'],
    ])
  })

  test('writes the side a hairpin is drawn on onto schema-valid MNX', () => {
    const { mnx } = convertValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        '<attributes><divisions>4</divisions></attributes>' +
        placedWedge +
        NOTE +
        wedge('stop') +
        '</measure></part></score-partwise>',
    )

    expect(JSON.stringify(mnx)).toContain('"placement":"below"')
  })

  // "continue" marks a point partway along one, which MNX has no need of,
  // since it states only where a hairpin begins and ends.
  test('says nothing about a point partway along one', () => {
    const { warnings } = readMeasures(
      wedge('crescendo') + NOTE,
      wedge('continue') + NOTE + wedge('stop'),
    )

    expect(warnings).toEqual([])
  })

  describe('the side of a point partway along one', () => {
    const at = (type: string, side = '', more = '', number = '1') =>
      `<direction${side && ` placement="${side}"`}><direction-type>` +
      `<wedge type="${type}" number="${number}"/></direction-type>${more}</direction>`
    const STAVES = '<attributes><staves>2</staves></attributes>'
    const staff = (number: number) => `<staff>${String(number)}</staff>`
    const sides = (...bodies: string[]) => {
      const { dynamics, warnings } = readMeasures(...bodies)
      return {
        sides: hairpins(dynamics.flat()).map(({ placement }) => placement),
        lost: warnings.map((w) => [w.code, w.element, w.attribute, w.context.measure]),
        messages: warnings.map((w) => w.message),
      }
    }

    test('is the side of a hairpin whose ends state none', () => {
      expect(
        sides(at('crescendo') + NOTE, at('continue', 'above') + NOTE + at('stop')),
      ).toMatchObject({ sides: ['above'], lost: [] })
    })

    test('is not reported where the ends state it too', () => {
      expect(
        sides(at('crescendo', 'above') + NOTE + at('continue', 'above') + NOTE + at('stop')),
      ).toMatchObject({ sides: ['above'], lost: [] })
    })

    test('is reported where the hairpin starts on another side', () => {
      expect(
        sides(at('crescendo', 'below') + NOTE, at('continue', 'above') + NOTE + at('stop')),
      ).toEqual({
        sides: ['below'],
        lost: [['unrepresentable:attribute', 'direction', 'placement', 2]],
        messages: [
          'A hairpin continues on another side of the staff than it starts on, and MNX ' +
            'states one side for the whole of it. The first stated is the one converted.',
        ],
      })
    })

    test('comes before the side of the stop and of a later point', () => {
      expect(
        sides(
          at('crescendo') +
            NOTE +
            at('continue', 'above') +
            NOTE +
            at('continue', 'below') +
            NOTE +
            at('stop', 'below'),
        ),
      ).toMatchObject({
        sides: ['above'],
        lost: [
          ['unrepresentable:attribute', 'direction', 'placement', 1],
          ['unrepresentable:attribute', 'direction', 'placement', 1],
        ],
      })
    })

    test('comes before a later one that a <backup> writes first', () => {
      const { sides: found } = sides(
        at('crescendo') +
          NOTE +
          NOTE +
          at('continue', 'below') +
          '<backup><duration>4</duration></backup>' +
          at('continue', 'above') +
          NOTE +
          NOTE +
          at('stop'),
      )

      expect(found).toEqual(['above'])
    })

    test('is read from the staff it names', () => {
      const source = (side: string) =>
        STAVES +
        at('crescendo', '', staff(1)) +
        NOTE +
        at('continue', side, staff(2)) +
        NOTE +
        at('stop', '', staff(1))

      expect(sides(source('above'))).toMatchObject({ sides: ['below'], lost: [] })
      expect(sides(source('below'))).toEqual({
        sides: [undefined],
        lost: [['unrepresentable:attribute', 'direction', 'placement', 1]],
        messages: [
          'A hairpin continues on another staff than it starts on, and states a side there. MNX ' +
            'states the side on the staff it starts on, so this one is not carried over.',
        ],
      })
    })

    test('goes to the hairpin of its own staff', () => {
      expect(
        sides(
          STAVES +
            at('crescendo', '', staff(1)) +
            at('crescendo', '', staff(2)) +
            NOTE +
            at('continue', 'below', staff(1)) +
            NOTE +
            at('stop', '', staff(1)) +
            at('stop', '', staff(2)),
        ),
      ).toMatchObject({ sides: ['below', undefined], lost: [] })
    })

    test('goes to the hairpin of its own number', () => {
      expect(
        sides(
          at('crescendo') +
            at('diminuendo', '', '', '2') +
            NOTE +
            at('continue', 'below') +
            NOTE +
            at('stop') +
            at('stop', '', '', '2'),
        ),
      ).toMatchObject({ sides: ['below', undefined], lost: [] })
    })

    test('goes to the last hairpin to start, where two of its number are open', () => {
      expect(
        sides(
          at('crescendo') +
            NOTE +
            at('diminuendo') +
            NOTE +
            at('continue', 'below') +
            NOTE +
            at('stop') +
            at('stop'),
        ),
      ).toMatchObject({ sides: [undefined, 'below'], lost: [] })
    })

    test('goes to the hairpin written before it at one point', () => {
      const turn = (between: string, after: string) =>
        at('crescendo') + NOTE + at('stop') + between + at('diminuendo') + after + NOTE + at('stop')

      expect(sides(turn(at('continue', 'below'), ''))).toMatchObject({
        sides: ['below', undefined],
        lost: [],
      })
      expect(sides(turn('', at('continue', 'below')))).toMatchObject({
        sides: [undefined, 'below'],
        lost: [],
      })
    })

    test('is on a hairpin that each of two voices writes, which is written once', () => {
      const inVoice = (voice: number) =>
        at('crescendo') +
        half(voice) +
        at('continue', 'above') +
        half(voice) +
        at('stop') +
        (voice === 1 ? BACK_TO_START : '')

      expect(sides(inVoice(1) + inVoice(2))).toMatchObject({ sides: ['above'], lost: [] })
    })

    test('goes with a hairpin that is not carried over', () => {
      expect(sides(at('crescendo') + NOTE + at('continue', 'above') + NOTE)).toMatchObject({
        sides: [],
        lost: [['unclosed:spanner', 'wedge', undefined, 1]],
      })
      expect(sides(at('swell') + NOTE + at('continue', 'above') + NOTE + at('stop'))).toMatchObject(
        { sides: [], lost: [['unresolved:attribute-value', 'wedge', 'type', 1]] },
      )
    })

    test.each([
      ['before one starts', at('continue', 'above') + NOTE + at('crescendo') + NOTE + at('stop')],
      ['after one stops', at('crescendo') + NOTE + at('stop') + NOTE + at('continue', 'above')],
    ])('is reported %s', (_, body) => {
      expect(sides(body)).toEqual({
        sides: [undefined],
        lost: [['unclosed:spanner', 'direction', 'placement', 1]],
        messages: [
          'A hairpin continues where none had started, and the side it states there is not ' +
            'carried over.',
        ],
      })
    })

    test.each([
      ['of no length', at('crescendo') + at('stop')],
      ['of a type MusicXML does not define', at('swell') + NOTE + at('stop')],
    ])('is reported after the stop of a hairpin %s', (_, dropped) => {
      const { lost } = sides(dropped + NOTE + at('continue', 'above') + NOTE)

      expect(lost).toHaveLength(2)
      expect(lost[1]).toEqual(['unclosed:spanner', 'direction', 'placement', 1])
    })

    test.each([
      ['the stop of another staff', at('swell', '', staff(1)) + NOTE + at('stop', '', staff(2))],
      [
        'a hairpin that stops on another staff',
        at('swell', '', staff(1)) +
          NOTE +
          at('crescendo', '', staff(1)) +
          NOTE +
          at('stop', '', staff(2)),
      ],
      [
        'the start, where a stop is before it',
        at('crescendo', '', staff(1)) + NOTE + at('stop', '', staff(1)) + at('swell', '', staff(1)),
      ],
    ])('goes with a hairpin that is not carried over past %s', (_, body) => {
      const { lost } = sides(STAVES + body + NOTE + at('continue', 'above', staff(1)) + NOTE)

      expect(lost).not.toContainEqual(['unclosed:spanner', 'direction', 'placement', 1])
    })
  })

  // MusicXML's wedge is a crescendo, a diminuendo, a stop or a continue.
  test('reports a wedge of a type MusicXML does not define', () => {
    const { warnings } = readMeasures(wedge('wibble') + NOTE)

    expect(warnings.map((w) => [w.element, w.code, w.attribute, w.message])).toEqual([
      [
        'wedge',
        'unresolved:attribute-value',
        'type',
        'A <wedge> of type "wibble" is not one MusicXML defines, ' +
          'so the whole hairpin is not carried over.',
      ],
    ])
  })

  // The source did start the hairpin, and the reader dropped it. Its stop is
  // not an orphan, so there is one warning per lost hairpin, at the dropped
  // start.
  // A stop itself is never of unknown type: its type is the word "stop", so an
  // unknown type can only open a span.
  test('warns once for a dropped wedge, not again at its stop', () => {
    const { dynamics, warnings } = readMeasures(wedge('wibble') + NOTE + wedge('stop'))

    expect(dynamics[0]).toEqual([])
    expect(warnings.map((w) => w.element)).toEqual(['wedge'])
    expect(warnings[0]?.message).toContain('not carried over')
  })

  // A dropped start consumes its own stop, the way pairing works everywhere
  // here: a stop closes the most recently opened start of its number. The
  // healthy hairpin around it keeps its own stop.
  test('a dropped wedge consumes its own stop, leaving a healthy hairpin intact', () => {
    const body =
      wedge('crescendo') + NOTE + wedge('wibble') + NOTE + wedge('stop') + NOTE + wedge('stop')
    const { dynamics, warnings } = readMeasures(body)

    expect(hairpins(dynamics[0]).map((d) => [d.wedge, d.end])).toEqual([
      ['increasing', { measure: 0, position: { num: 3, den: 4 } }],
    ])
    expect(warnings.map((w) => w.element)).toEqual(['wedge'])

    convertValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        `<attributes><divisions>4</divisions></attributes>${body}</measure></part></score-partwise>`,
    )
  })

  // MusicXML's document order is not time order: a measure holding two voices
  // is written as one pass per voice with a <backup> between them, so a stop
  // belonging to the first voice is written before a start belonging to the
  // second. Pairing in document order would join two unrelated ends.
  test('pairs the ends the music has together, not the ones written together', () => {
    const voiceOne =
      '<note><voice>1</voice><pitch><step>C</step><octave>4</octave></pitch>' +
      '<duration>4</duration><type>quarter</type></note>'
    const { dynamics, warnings } = readMeasures(
      // Voice 1 fills the measure and its hairpin stops at the halfway point.
      voiceOne +
        voiceOne +
        wedge('stop') +
        '<backup><duration>8</duration></backup>' +
        // Voice 2, written afterwards, opens that hairpin at the start.
        wedge('crescendo') +
        `<note><voice>2</voice><pitch><step>E</step><octave>4</octave></pitch>` +
        `<duration>8</duration><type>half</type></note>`,
    )

    expect(hairpins(dynamics[0]).map((d) => [d.wedge, d.position, d.end])).toEqual([
      ['increasing', { num: 0, den: 1 }, { measure: 0, position: { num: 1, den: 2 } }],
    ])
    expect(warnings).toEqual([])
  })

  // The shape that would make an octave shift run backwards: start and stop
  // both arrive through a forward, past the only event. A hairpin ends where
  // its stop is written, not at the last event before it, so this pair still
  // runs forwards and is kept.
  test('keeps a hairpin whose ends arrive through a forward past the only event', () => {
    const forward = (by: number) => `<forward><duration>${String(by)}</duration></forward>`
    const body = NOTE + forward(8) + wedge('crescendo') + forward(2) + wedge('stop')
    const { dynamics, warnings } = readMeasures(body)

    expect(dynamics[0]?.[0]?.position).toEqual({ num: 3, den: 4 })
    expect(hairpins(dynamics[0])[0]?.end).toEqual({ measure: 0, position: { num: 7, den: 8 } })
    expect(warnings).toEqual([])

    convertValid(
      '<score-partwise><part id="P1"><measure number="1">' +
        `<attributes><divisions>4</divisions></attributes>${body}</measure></part></score-partwise>`,
    )
  })

  test('closes a hairpin that ends exactly where the next one begins', () => {
    const { dynamics, warnings } = readMeasures(
      wedge('crescendo') + NOTE + wedge('stop') + wedge('diminuendo') + NOTE + wedge('stop'),
    )

    expect(hairpins(dynamics[0]).map((d) => d.wedge)).toEqual(['increasing', 'decreasing'])
    expect(hairpins(dynamics[0])[0]?.end).toEqual({ measure: 0, position: { num: 1, den: 4 } })
    expect(hairpins(dynamics[0])[1]?.end).toEqual({ measure: 0, position: { num: 1, den: 2 } })
    expect(warnings).toEqual([])
  })

  test('reports a wedge that states no type at all', () => {
    const { warnings } = readMeasures(
      '<direction><direction-type><wedge number="1"/></direction-type></direction>' + NOTE,
    )

    expect(warnings.map((w) => [w.element, w.code, w.message])).toEqual([
      [
        'wedge',
        'missing:attribute',
        'A <wedge> states no type, so the whole hairpin is not carried over.',
      ],
    ])
  })

  test('keeps the staff a hairpin belongs under', () => {
    const { dynamics } = readMeasures(
      '<attributes><staves>2</staves></attributes>' +
        '<direction><direction-type><wedge type="crescendo"/></direction-type>' +
        '<staff>2</staff></direction>' +
        NOTE +
        wedge('stop'),
    )

    expect(dynamics[0]?.[0]?.staff).toBe(2)
  })

  // Grace notes take none of the measure's time, so a stop written after them
  // stands where they do. MNX reads a place with no grace index as before all
  // of them, and counts back from the note they ornament: that note is 0 and
  // the rightmost grace note is 1. A hairpin drawn over grace notes must say
  // so, or they fall outside it.
  describe('ending where grace notes sit', () => {
    const GRACE =
      '<note><grace/><pitch><step>D</step><octave>5</octave></pitch><type>eighth</type></note>'

    test('ends on the last grace note where the stop is written after them', () => {
      const { dynamics, warnings } = readMeasures(
        wedge('crescendo') + NOTE + GRACE + GRACE + wedge('stop') + NOTE,
      )

      expect(hairpins(dynamics[0])[0]?.end).toEqual({
        measure: 0,
        position: { num: 1, den: 4 },
        graceIndex: 1,
      })
      expect(warnings).toEqual([])
    })

    // The stop stands between two grace notes, so the hairpin is drawn over
    // the first and stops before the second. Counting back from the note they
    // ornament makes the first 2.
    test('ends on the grace note the stop was written after, not the last of the group', () => {
      const { dynamics, warnings } = readMeasures(
        wedge('crescendo') + NOTE + GRACE + wedge('stop') + GRACE + NOTE,
      )

      expect(hairpins(dynamics[0])[0]?.end).toEqual({
        measure: 0,
        position: { num: 1, den: 4 },
        graceIndex: 2,
      })
      expect(warnings).toEqual([])
    })

    // The voice of the stop has no grace notes, so where the source writes those of
    // another voice does not move the end.
    test('says nothing where only another voice has grace notes, written before it', () => {
      const voiced = (step: string, voice: string) =>
        `<note><voice>${voice}</voice><pitch><step>${step}</step><octave>4</octave></pitch>` +
        '<duration>4</duration><type>quarter</type></note>'
      const { dynamics, warnings } = readMeasures(
        wedge('crescendo') +
          voiced('C', '1') +
          GRACE.replace('<pitch>', '<voice>1</voice><pitch>') +
          '<backup><duration>4</duration></backup>' +
          voiced('G', '2') +
          wedge('stop'),
      )

      expect(hairpins(dynamics[0])[0]?.end).toEqual({ measure: 0, position: { num: 1, den: 4 } })
      expect(warnings).toEqual([])
    })

    test('says nothing where the stop is written before them', () => {
      const { dynamics, warnings } = readMeasures(
        wedge('crescendo') + NOTE + wedge('stop') + GRACE + NOTE,
      )

      expect(hairpins(dynamics[0])[0]?.end).toEqual({ measure: 0, position: { num: 1, den: 4 } })
      expect(warnings).toEqual([])
    })

    // An <offset> moves the stop away from the cursor, so the grace notes
    // standing at the cursor are no longer where the hairpin ends.
    test('says nothing where an offset moves the stop off the grace notes', () => {
      const { dynamics, warnings } = readMeasures(
        wedge('crescendo') +
          NOTE +
          GRACE +
          '<direction><direction-type><wedge type="stop" number="1"/></direction-type>' +
          '<offset>4</offset></direction>' +
          NOTE,
      )

      expect(hairpins(dynamics[0])[0]?.end).toEqual({ measure: 0, position: { num: 1, den: 2 } })
      expect(warnings).toEqual([])
    })

    test('counts the grace notes before the part gains its second staff', () => {
      const { dynamics, warnings } = readMeasures(
        wedge('crescendo') + NOTE + GRACE + wedge('stop'),
        '<attributes><staves>2</staves></attributes>' +
          NOTE.replace('<pitch>', '<staff>1</staff><pitch>'),
      )

      expect(hairpins(dynamics[0])[0]).toMatchObject({
        staff: 1,
        end: { measure: 0, position: { num: 1, den: 4 }, graceIndex: 1 },
      })
      expect(warnings).toEqual([])
    })

    // The stop names the other staff, so the grace notes are not under it.
    test('says nothing where the grace notes are on another staff', () => {
      const { dynamics, warnings } = readMeasures(
        '<attributes><staves>2</staves></attributes>' +
          '<direction><direction-type><wedge type="crescendo" number="1"/></direction-type>' +
          '<staff>2</staff></direction>' +
          NOTE.replace('<pitch>', '<staff>2</staff><pitch>') +
          GRACE.replace('<pitch>', '<staff>1</staff><pitch>') +
          '<direction><direction-type><wedge type="stop" number="1"/></direction-type>' +
          '<staff>2</staff></direction>',
      )

      expect(hairpins(dynamics[0])[0]?.end).toEqual({ measure: 0, position: { num: 1, den: 4 } })
      expect(warnings).toEqual([])
    })

    test('writes the grace index onto schema-valid MNX', () => {
      const { mnx, warnings } = convertValid(
        inMeasure(wedge('crescendo') + NOTE + GRACE + wedge('stop') + NOTE),
      )

      expect(mnx.parts[0]?.measures[0]?.dynamics?.[0]).toMatchObject({
        end: { measure: 'm1', position: { fraction: [1, 4], graceIndex: 1 } },
      })
      expect(warnings).toEqual([])
    })
  })
})

describe('a mark the source states twice', () => {
  const half = (voice: number) =>
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>8</duration>' +
    `<voice>${String(voice)}</voice><type>half</type></note>`
  const inEachVoice = (marks: string) =>
    inMeasure(
      marks +
        half(1) +
        half(1) +
        '<backup><duration>16</duration></backup>' +
        marks +
        half(2) +
        half(2),
    )

  test('writes a level restated in each voice once', () => {
    const { measure, warnings } = read(inEachVoice(direction('<dynamics><p/></dynamics>')))

    expect(measure?.dynamics).toEqual([expect.objectContaining({ kind: 'immediate', value: 'p' })])
    expect(warnings).toEqual([])
  })

  test('writes a text written twice at one point once', () => {
    const { measure } = read(inMeasure(direction('<words>dolce</words>').repeat(2) + note('C', 4)))

    expect(measure?.texts.map((text) => text.chunks)).toEqual([['dolce']])
  })

  // Each differs from the first in one thing it states.
  test.each([
    ['level', direction('<dynamics><mf/></dynamics>')],
    [
      'side',
      '<direction placement="below"><direction-type><dynamics><p/></dynamics></direction-type></direction>',
    ],
  ])('keeps a mark beside one of another %s', (_what, other) => {
    const { measure } = read(
      inMeasure(direction('<dynamics><p/></dynamics>') + other + note('C', 4)),
    )

    expect(measure?.dynamics).toHaveLength(2)
  })

  test('keeps a mark beside one on another staff', () => {
    const onStaff = (staff: number) =>
      `<direction><direction-type><dynamics><p/></dynamics></direction-type><staff>${String(staff)}</staff></direction>`
    const { measure } = read(
      '<score-partwise><part id="P1"><measure number="1">' +
        '<attributes><divisions>4</divisions><staves>2</staves></attributes>' +
        onStaff(1) +
        onStaff(2) +
        note('C', 4) +
        '</measure></part></score-partwise>',
    )

    expect(measure?.dynamics.map((dynamic) => dynamic.staff)).toEqual([1, 2])
  })

  test('keeps a mark at another point', () => {
    const p = direction('<dynamics><p/></dynamics>')
    const { measure } = read(inMeasure(p + note('C', 2) + p + note('C', 2)))

    expect(measure?.dynamics).toHaveLength(2)
  })

  // Each voice states its own mark, so each is written for its voice.
  test('keeps a level each voice names as its own', () => {
    const named = (voice: number) =>
      `<direction><direction-type><dynamics><p/></dynamics></direction-type><voice>${String(voice)}</voice></direction>`
    const { measure } = read(
      inMeasure(
        named(1) +
          half(1) +
          half(1) +
          '<backup><duration>16</duration></backup>' +
          named(2) +
          half(2) +
          half(2),
      ),
    )

    expect(measure?.dynamics.map((dynamic) => dynamic.voice)).toEqual(['1', '2'])
  })
})
