// MusicXML writes where a note is played on a string instrument as the
// <string> and <fret> in its <technical>, and how the strings are tuned in the
// <staff-details> of a staff. MNX states both.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'

function note(technical: string, step = 'C'): string {
  return (
    `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>1</duration>` +
    `<type>quarter</type>${technical && `<notations><technical>${technical}</technical></notations>`}` +
    '</note>'
  )
}

function tuned(line: number, step: string, octave: number, alter = ''): string {
  return (
    `<staff-tuning line="${String(line)}"><tuning-step>${step}</tuning-step>` +
    `${alter && `<tuning-alter>${alter}</tuning-alter>`}` +
    `<tuning-octave>${String(octave)}</tuning-octave></staff-tuning>`
  )
}

const BASS = [tuned(1, 'E', 2), tuned(2, 'A', 2), tuned(3, 'D', 3), tuned(4, 'G', 3)]

function details(body: string, attributes = ''): string {
  return `<staff-details${attributes}>${body}</staff-details>`
}

function convert(...measures: string[]) {
  const { mnx, warnings } = convertValid(
    '<score-partwise><part id="P1">' +
      measures
        .map(
          (body, index) =>
            `<measure number="${String(index + 1)}">` +
            `${index === 0 ? '<attributes><divisions>1</divisions></attributes>' : ''}${body}</measure>`,
        )
        .join('') +
      '</part></score-partwise>',
  )
  const written = mnx.parts[0]?.measures ?? []
  return {
    mnx,
    configs: written.map((measure) => measure.stringConfigs),
    notes: written.flatMap((measure) =>
      measure.sequences.flatMap(({ content }) =>
        content.flatMap((item) => ('notes' in item ? (item.notes ?? []) : [])),
      ),
    ),
    losses: warnings.map(({ code, element, attribute }) =>
      [code, element, attribute].filter((one) => one !== undefined).join(' '),
    ),
    messages: warnings.map(({ message }) => message),
  }
}

const attributes = (body: string) => `<attributes>${body}</attributes>`

describe('a string and a fret on a note', () => {
  test('are written as its tablature', () => {
    const { notes, losses } = convert(note('<string>3</string><fret>5</fret>') + note(''))

    expect(notes[0]?.tab).toStrictEqual({ string: 3, fret: 5 })
    expect(notes[1]).not.toHaveProperty('tab')
    expect(losses).toEqual([])
  })

  test('are written for each note of a chord', () => {
    const { notes, losses } = convert(
      note('<fret>0</fret><string>2</string>') +
        note('<string>1</string><fret>3</fret>', 'G').replace('<note>', '<note><chord/>'),
    )

    expect(notes.map(({ tab }) => tab)).toStrictEqual([
      { string: 2, fret: 0 },
      { string: 1, fret: 3 },
    ])
    expect(losses).toEqual([])
  })

  test('are read from separate <technical> blocks', () => {
    const { notes } = convert(note('<string>3</string></technical><technical><fret>5</fret>'))

    expect(notes[0]?.tab).toStrictEqual({ string: 3, fret: 5 })
  })

  // MNX reads a missing fret from the string, the pitch and the tuning.
  test('are written without the fret where the source states none', () => {
    const { notes, losses } = convert(note('<string>3</string>'))

    expect(notes[0]?.tab).toStrictEqual({ string: 3 })
    expect(losses).toEqual([])
  })

  test('are reported where the source states no string', () => {
    const { notes, losses, messages } = convert(note('<fret>5</fret>'))

    expect(notes[0]).not.toHaveProperty('tab')
    expect(losses).toEqual(['unrepresentable:element fret'])
    expect(messages).toEqual([
      'A <fret> with no <string> cannot be expressed in MNX, which counts frets on a string.',
    ])
  })

  test.each([
    ['<string>0</string>', 'string', undefined],
    ['<string>top</string>', 'string', undefined],
    ['<string>2</string><fret>-1</fret>', 'fret', { string: 2 }],
    ['<string>2</string><fret>x</fret>', 'fret', { string: 2 }],
  ])('are reported where %s is no count', (technical, element, tab) => {
    const { notes, losses } = convert(note(technical))

    expect(notes[0]?.tab).toStrictEqual(tab)
    expect(losses).toEqual([`unresolved:element-value ${element}`])
  })

  test.each([
    ['<fret color="#FF0000">5</fret>', 'unrepresentable:element fret'],
    ['<string placement="above">x</string>', 'unresolved:element-value string'],
    ['<string>2</string><fret color="#FF0000">x</fret>', 'unresolved:element-value fret'],
    ['<string>x</string><fret color="#FF0000">1</fret>', 'unresolved:element-value string'],
  ])('are reported once with their attributes where %s is not converted', (technical, loss) => {
    expect(convert(note(technical)).losses).toEqual([loss])
  })

  test('are written once where the source states them twice', () => {
    const { notes, losses, messages } = convert(
      note('<string>3</string><fret>5</fret><string>3</string><string>4</string><fret>0</fret>'),
    )

    expect(notes[0]?.tab).toStrictEqual({ string: 3, fret: 5 })
    expect(losses).toEqual(['unrepresentable:marking string', 'unrepresentable:marking fret'])
    expect(messages[0]).toBe(
      'A note states more than one <string>, and MNX states one. The first is the one converted.',
    )
  })

  test('lose the side and the color they are drawn with', () => {
    const { losses } = convert(
      note('<string placement="above" color="#FF0000">3</string><fret color="#FF0000">5</fret>'),
    )

    expect(losses.sort()).toEqual([
      'unrepresentable:attribute fret color',
      'unrepresentable:attribute string color',
      'unrepresentable:attribute string placement',
    ])
  })
})

describe('a string tuning', () => {
  // MusicXML counts the lines from the bottom, and MNX the strings from the top.
  test('is written from the top string down', () => {
    const { configs, losses } = convert(
      attributes(details([tuned(2, 'B', 2, '-1'), tuned(1, 'E', 2), tuned(3, 'D', 3)].join(''))) +
        note(''),
    )

    expect(configs[0]).toStrictEqual([
      {
        config: {
          strings: [
            { pitch: { step: 'D', octave: 3 } },
            { pitch: { step: 'B', octave: 2, alter: -1 } },
            { pitch: { step: 'E', octave: 2 } },
          ],
        },
      },
    ])
    expect(losses).toEqual([])
  })

  test('is written where it changes partway through a measure, and not where it is restated', () => {
    const drop = [tuned(1, 'D', 2), ...BASS.slice(1)]
    const { configs, losses } = convert(
      attributes(details(BASS.join(''))) + note(''),
      attributes(details(BASS.join(''))) + note('') + attributes(details(drop.join(''))) + note(''),
    )

    expect(configs[0]).toHaveLength(1)
    expect(configs[1]).toMatchObject([
      {
        position: { fraction: [1, 4] },
        config: { strings: [{}, {}, {}, { pitch: { step: 'D', octave: 2 } }] },
      },
    ])
    expect(losses).toEqual([])
  })

  // A source writes a tuning as the player reads it, as it does a note. MNX
  // states what sounds.
  test.each(['before', 'after'])(
    'is written at the pitch it sounds where a <transpose> stands %s it',
    (where) => {
      const tuning = details(BASS.join(''))
      const transpose =
        '<transpose><diatonic>0</diatonic><chromatic>0</chromatic>' +
        '<octave-change>-1</octave-change></transpose>'
      const { configs, losses } = convert(
        attributes(where === 'before' ? transpose + tuning : tuning + transpose) + note(''),
      )

      expect(configs[0]?.[0]?.config.strings.map(({ pitch }) => pitch.octave)).toEqual([2, 2, 1, 1])
      expect(losses).toEqual([])
    },
  )

  test('does not settle the transposition its part is written out in', () => {
    const transpose = (octaves: number) =>
      attributes(
        '<transpose><diatonic>0</diatonic><chromatic>0</chromatic>' +
          `<octave-change>${String(octaves)}</octave-change></transpose>`,
      )
    const { losses } = convert(attributes(details(BASS.join(''))) + transpose(-1) + note(''))

    expect(losses).toEqual([])
  })

  test('moves with the notes where the transposition changes after it', () => {
    const lowered = attributes(
      '<transpose><diatonic>0</diatonic><chromatic>0</chromatic>' +
        '<octave-change>-1</octave-change></transpose>',
    )
    const { mnx, losses } = convert(
      attributes(details(BASS.join(''))) + note(''),
      note('') + note(''),
      lowered + note(''),
      note(''),
    )

    const lowest = mnx.parts.map(({ measures }) =>
      measures.map(({ stringConfigs }) =>
        stringConfigs?.map(({ config }) => config.strings.at(-1)?.pitch.octave),
      ),
    )
    expect(lowest).toEqual([
      [[2], undefined, [1], undefined],
      [[2], undefined, [1], undefined],
    ])
    expect(losses).toEqual([])
  })

  const DOWN_AN_OCTAVE =
    '<transpose><diatonic>0</diatonic><chromatic>0</chromatic>' +
    '<octave-change>-1</octave-change></transpose>'
  const LOW_B = [tuned(1, 'B', 1), tuned(2, 'E', 2), tuned(3, 'A', 2), tuned(4, 'D', 3)]
  const lowest = (configs: ReturnType<typeof convert>['configs']) =>
    configs.map((each) =>
      each?.map(({ config }) => {
        const pitch = config.strings.at(-1)?.pitch
        return `${pitch?.step ?? ''}${String(pitch?.octave)}`
      }),
    )

  test('sounds as the notes before a change of transposition in its measure', () => {
    const { configs } = convert(
      attributes(details(BASS.join(''))) +
        note('') +
        attributes(DOWN_AN_OCTAVE) +
        note('') +
        attributes('<transpose><diatonic>0</diatonic><chromatic>0</chromatic></transpose>'),
    )

    expect(lowest(configs)).toEqual([['E2', 'E1']])
  })

  test('is the new one where the source tunes the strings and changes the transposition', () => {
    const { configs, losses } = convert(
      attributes(details(BASS.join(''))) + note(''),
      attributes(DOWN_AN_OCTAVE + details(LOW_B.join(''))) + note(''),
    )

    expect(lowest(configs)).toEqual([['E2'], ['B0']])
    expect(losses).toEqual([])
  })

  test('stands in the measure that states it after its last note', () => {
    const { configs } = convert(note('') + attributes(details(BASS.join(''))), note(''))

    expect(lowest(configs)).toEqual([['E2'], undefined])
  })

  test('is written in the order of the music where a voice goes back', () => {
    const { configs } = convert(
      note('') +
        note('') +
        attributes(details(BASS.join(''))) +
        '<backup><duration>1</duration></backup>' +
        attributes(details(LOW_B.join(''))) +
        note(''),
    )

    expect(lowest(configs)).toEqual([['B1', 'E2']])
  })

  test('sounds as the notes at its place in time where a voice goes back', () => {
    const { configs } = convert(
      note('') +
        attributes(DOWN_AN_OCTAVE) +
        note('') +
        '<backup><duration>2</duration></backup>' +
        attributes(details(BASS.join(''))) +
        note('').replace('<type>', '<voice>2</voice><type>'),
    )

    expect(lowest(configs)).toEqual([['E2', 'E1']])
  })

  test('sounds as the note after it where the transposition changes back before that note', () => {
    const concert = '<transpose><diatonic>0</diatonic><chromatic>0</chromatic></transpose>'
    const { configs } = convert(
      note('') +
        attributes(DOWN_AN_OCTAVE + details(BASS.join(''))) +
        '<forward><duration>1</duration></forward>' +
        attributes(concert) +
        note(''),
    )

    expect(lowest(configs)).toEqual([['E1', 'E2']])
  })

  test.each([
    ['first', 2, 1],
    ['last', 1, 2],
  ])('moves at the first note in time after a change, written %s', (_, first, second) => {
    const at = (beat: number, voice: number) =>
      `<forward><duration>${String(beat)}</duration></forward>` +
      note('').replace('<type>', `<voice>${String(voice)}</voice><type>`) +
      `<backup><duration>${String(beat + 1)}</duration></backup>`
    const { mnx } = convert(
      attributes(details(BASS.join(''))) + note(''),
      attributes(DOWN_AN_OCTAVE) + at(first, 1) + at(second, 2),
    )

    expect(mnx.parts[0]?.measures[1]?.stringConfigs?.map(({ position }) => position)).toEqual([
      { fraction: [1, 4] },
    ])
  })

  test('changes where a string is added below or altered', () => {
    const { configs } = convert(
      attributes(details(tuned(1, 'A', 2) + tuned(2, 'D', 3))) + note(''),
      attributes(details(tuned(1, 'E', 2) + tuned(2, 'A', 2) + tuned(3, 'D', 3))) + note(''),
      attributes(details(tuned(1, 'E', 2, '-1') + tuned(2, 'A', 2) + tuned(3, 'D', 3))) + note(''),
    )

    expect(configs.map((each) => each?.length)).toEqual([1, 1, 1])
  })

  test('is written where it tunes each line of its staff', () => {
    const { configs, losses } = convert(
      attributes(details(`<staff-lines>4</staff-lines>${BASS.join('')}`)) + note(''),
    )

    expect(lowest(configs)).toEqual([['E2']])
    expect(losses).toEqual([])
  })

  test('takes a string from octave 0 to octave 9', () => {
    const { configs, losses } = convert(
      attributes(details(tuned(1, 'C', 0) + tuned(2, 'C', 9))) + note(''),
    )

    expect(lowest(configs)).toEqual([['C0']])
    expect(losses).toEqual([])
  })

  test('is reported where only the staff tuned second is tuned again', () => {
    const { losses } = convert(
      attributes(
        '<staves>2</staves>' +
          details(BASS.join(''), ' number="1"') +
          details(BASS.join(''), ' number="2"'),
      ) + note(''),
      attributes(details(LOW_B.join(''), ' number="2"')) + note(''),
    )

    expect(losses).toEqual(['unrepresentable:string-config staff-tuning'])
  })

  test('reports a staff tuned apart once where the transposition changes after it', () => {
    const { losses } = convert(
      attributes(
        '<staves>2</staves>' +
          details(BASS.join(''), ' number="1"') +
          details(tuned(1, 'E', 2), ' number="2"'),
      ) + note(''),
      attributes('<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>') +
        note(''),
    )

    expect(losses).toEqual(['unrepresentable:string-config staff-tuning'])
  })

  test('is written for the part where one of its two staves is tuned', () => {
    const { configs, losses } = convert(
      attributes('<staves>2</staves>' + details(BASS.join(''), ' number="2"')) + note(''),
    )

    expect(configs[0]?.[0]?.config.strings).toHaveLength(4)
    expect(configs[0]?.[0]).not.toHaveProperty('staff')
    expect(losses).toEqual([])
  })

  test('is written once where two staves share it', () => {
    const { configs, losses } = convert(
      attributes(
        '<staves>2</staves>' +
          details(BASS.join(''), ' number="1"') +
          details(BASS.join(''), ' number="2"'),
      ) + note(''),
    )

    expect(configs[0]).toHaveLength(1)
    expect(losses).toEqual([])
  })

  test('is reported on a staff tuned apart from the one tuned first', () => {
    const { configs, losses, messages } = convert(
      attributes(
        '<staves>2</staves>' +
          details(BASS.join(''), ' number="1"') +
          details(tuned(1, 'E', 2), ' number="2"'),
      ) + note(''),
    )

    expect(configs[0]?.map(({ config }) => config.strings.length)).toEqual([4])
    expect(losses).toEqual(['unrepresentable:string-config staff-tuning'])
    expect(messages).toEqual([
      'Staff 2 is tuned otherwise than staff 1, and MNX states one tuning for the part. The ' +
        'tuning of staff 1 is the one converted.',
    ])
  })

  test('is the last of two written at one point, and the first is reported', () => {
    const { configs, losses, messages } = convert(
      attributes(details(BASS.join(''))) + attributes(details(tuned(1, 'E', 2))) + note(''),
    )

    expect(configs[0]?.map(({ config }) => config.strings.length)).toEqual([1])
    expect(losses).toEqual(['unrepresentable:string-config staff-tuning'])
    expect(messages).toEqual([
      'Two string tunings are written at the same point, and MNX states one there. The last is ' +
        'the one converted.',
    ])
  })

  test('is reported on a staff the part does not have', () => {
    const { configs, losses } = convert(
      attributes(details(BASS.join(''), ' number="3"')) + note(''),
    )

    expect(configs[0]).toBeUndefined()
    expect(losses).toEqual(['inconsistent:staff staff-tuning'])
  })

  test.each([
    ['leaves out a line below another', '', [tuned(1, 'E', 2), tuned(3, 'D', 3)]],
    ['tunes one line twice', '', [tuned(1, 'E', 2), tuned(1, 'D', 2)]],
    ['tunes fewer strings than its staff has lines', '<staff-lines>6</staff-lines>', BASS],
  ])('is reported whole where it %s', (_, lines, tunings) => {
    const { configs, losses, messages } = convert(
      attributes(details(lines + tunings.join(''))) + note(''),
    )

    expect(configs[0]).toBeUndefined()
    expect(losses).toEqual(['inconsistent:staff-tuning staff-tuning'])
    expect(messages).toEqual([
      'The <staff-tuning>s of a staff do not tune each of its lines once, so which string each ' +
        'one tunes cannot be read. The tuning is not converted.',
    ])
  })

  // The count holds until the source states another.
  test('is held to the lines its staff was given in an earlier measure', () => {
    const { configs, losses } = convert(
      attributes(details('<staff-lines>6</staff-lines>')) + note(''),
      attributes(details(tuned(1, 'D', 2))) + note(''),
    )

    expect(configs).toEqual([undefined, undefined])
    expect(losses).toEqual(['inconsistent:staff-tuning staff-tuning'])
  })

  test('is written where it tunes more strings than its staff has lines', () => {
    const { configs, losses } = convert(
      attributes(details(`<staff-lines>3</staff-lines>${BASS.join('')}`)) + note(''),
    )

    expect(configs[0]?.[0]?.config.strings).toHaveLength(4)
    expect(losses).toEqual([])
  })

  test.each([
    ['a step', tuned(2, 'H', 2), 'unresolved:element-value tuning-step'],
    ['an octave', tuned(2, 'A', 12), 'unresolved:element-value tuning-octave'],
    ['an octave from 0', tuned(2, 'A', -1), 'unresolved:element-value tuning-octave'],
    ['an alteration', tuned(2, 'A', 2, 'flat'), 'unresolved:element-value tuning-alter'],
    ['a line', tuned(0, 'A', 2), 'unresolved:attribute-value staff-tuning line'],
    ['any line', tuned(2, 'A', 2).replace(' line="2"', ''), 'missing:attribute staff-tuning'],
    [
      'any step',
      '<staff-tuning line="2"><tuning-octave>2</tuning-octave></staff-tuning>',
      'inconsistent:staff-tuning staff-tuning',
    ],
  ])('is reported whole where a string does not state %s that can be read', (_, second, loss) => {
    const { configs, losses } = convert(attributes(details(tuned(1, 'E', 2) + second)) + note(''))

    expect(configs[0]).toBeUndefined()
    expect(losses).toEqual([loss])
  })

  test('takes the nearest whole alteration of a string tuned to a microtone', () => {
    const { configs, losses } = convert(
      attributes(details(tuned(1, 'E', 2, '-1.5') + tuned(2, 'A', 2, '0.5'))) + note(''),
    )

    expect(configs[0]?.[0]?.config.strings.map(({ pitch }) => pitch)).toStrictEqual([
      { step: 'A', octave: 2 },
      { step: 'E', octave: 2, alter: -1 },
    ])
    expect(losses).toEqual([
      'unrepresentable:microtone tuning-alter',
      'unrepresentable:microtone tuning-alter',
    ])
  })
})

describe('string tunings of two staves', () => {
  test('are reported where one is changed with the transposition', () => {
    const lower = [tuned(1, 'D', 2), ...BASS.slice(1)].join('')
    const { losses } = convert(
      attributes(
        `<staves>2</staves>${details(BASS.join(''))}${details(BASS.join(''), ' number="2"')}`,
      ) + note(''),
      attributes(
        `${details(lower, ' number="2"')}<transpose><diatonic>0</diatonic>` +
          '<chromatic>0</chromatic><octave-change>-1</octave-change></transpose>',
      ) + note(''),
    )

    expect(losses).toEqual(['unrepresentable:string-config staff-tuning'])
  })
})

describe('a scordatura', () => {
  const accord = (string: number | string, step: string, octave: number) =>
    `<accord string="${String(string)}"><tuning-step>${step}</tuning-step>` +
    `<tuning-octave>${String(octave)}</tuning-octave></accord>`
  const scordatura = (body: string, after = '') =>
    `<direction><direction-type><scordatura>${body}</scordatura></direction-type>${after}</direction>`
  const VIOLIN = [accord(4, 'A', 3), accord(3, 'E', 4), accord(2, 'A', 4), accord(1, 'E', 5)]
  const spelled = (configs: ReturnType<typeof convert>['configs']) =>
    configs.map((each) =>
      each?.map(({ config }) =>
        config.strings.map(({ pitch }) => `${pitch.step}${String(pitch.octave)}`).join(' '),
      ),
    )
  const inVoice = (voice: number, written: string) =>
    written.replaceAll('<type>', `<voice>${String(voice)}</voice><type>`)
  const NOT_CONVERTED = ['inconsistent:staff-tuning scordatura']
  const INCOMPLETE = ['unrepresentable:string-config scordatura']

  test('is the tuning of the part from its point in the measure', () => {
    const { configs, losses } = convert(note('') + scordatura(VIOLIN.join('')) + note(''))

    expect(spelled(configs)).toEqual([['E5 A4 E4 A3']])
    expect(configs[0]?.[0]?.position).toEqual({ fraction: [1, 4] })
    expect(losses).toEqual([])
  })

  test('retunes only the strings it names where the staff is tuned already', () => {
    const { configs, losses } = convert(
      attributes(details(BASS.join(''))) + note(''),
      scordatura(accord(4, 'D', 2)) + note(''),
      scordatura(accord(1, 'F', 3)) + note(''),
    )

    expect(spelled(configs)).toEqual([['G3 D3 A2 E2'], ['G3 D3 A2 D2'], ['F3 D3 A2 D2']])
    expect(losses).toEqual([])
  })

  test('retunes an instrument of two strings', () => {
    const { configs, losses } = convert(
      attributes(details(tuned(1, 'D', 4) + tuned(2, 'A', 4))) + note(''),
      scordatura(accord(2, 'C', 4)) + note(''),
    )

    expect(spelled(configs)).toEqual([['A4 D4'], ['A4 C4']])
    expect(losses).toEqual([])
  })

  test('is not converted where one of its strings is past those of the staff', () => {
    const { configs, losses } = convert(
      attributes(details(BASS.join(''))) + note(''),
      scordatura(accord(1, 'F', 3) + accord(5, 'B', 1)) + note(''),
    )

    expect(spelled(configs)).toEqual([['G3 D3 A2 E2'], undefined])
    expect(losses).toEqual(NOT_CONVERTED)
  })

  test('is for the staff the first whole tuning is on, where it names none', () => {
    const { configs, losses } = convert(
      attributes('<staves>2</staves>') + scordatura(VIOLIN.join(''), '<staff>2</staff>') + note(''),
      scordatura(accord(4, 'G', 3)) + note(''),
    )

    expect(spelled(configs)).toEqual([['E5 A4 E4 A3'], ['E5 A4 E4 G3']])
    expect(losses).toEqual([])
  })

  test('is not for a staff whose tuning lacks strings', () => {
    const { configs, losses } = convert(
      attributes('<staves>2</staves>') +
        scordatura(accord(4, 'A', 3), '<staff>2</staff>') +
        note(''),
      scordatura(VIOLIN.join('')) + note(''),
      scordatura(accord(4, 'G', 3), '<staff>1</staff>') + note(''),
    )

    expect(spelled(configs)).toEqual([undefined, ['E5 A4 E4 A3'], ['E5 A4 E4 G3']])
    expect(losses).toEqual(INCOMPLETE)
  })

  test('retunes a tuning stated since the last note', () => {
    const { configs } = convert(
      attributes(details(BASS.join(''))) +
        note('') +
        attributes(details([tuned(1, 'C', 2), ...BASS.slice(1)].join(''))) +
        scordatura(accord(1, 'F', 3)) +
        note(''),
    )

    expect(spelled(configs)[0]?.at(-1)).toBe('F3 D3 A2 C2')
  })

  test.each([
    ['one tuned before the measure', attributes(details(BASS.join(''))) + inVoice(1, note('')), ''],
    ['one tuned in the measure', '', attributes(details(BASS.join('')))],
  ])('retunes in time order, not in the order written, over %s', (_, before, within) => {
    const { configs, losses } = convert(
      before || inVoice(1, note('')),
      within +
        inVoice(1, note('') + note('') + scordatura(accord(4, 'D', 2)) + note('')) +
        '<backup><duration>2</duration></backup>' +
        scordatura(accord(1, 'F', 3)) +
        inVoice(2, note('')),
    )

    const [, second] = configs
    expect(spelled([second])[0]?.slice(-2)).toEqual(['F3 D3 A2 E2', 'F3 D3 A2 D2'])
    expect(second?.slice(-2).map(({ position }) => position)).toEqual([
      { fraction: [1, 4] },
      { fraction: [1, 2] },
    ])
    expect(losses).toEqual([])
  })

  test('takes its other strings from a tuning written after it for an earlier point', () => {
    const { configs, losses } = convert(
      inVoice(1, note('') + note('') + scordatura(accord(4, 'D', 2)) + note('')) +
        '<backup><duration>2</duration></backup>' +
        attributes(details(BASS.join(''))) +
        inVoice(2, note('')),
    )

    expect(spelled(configs)).toEqual([['G3 D3 A2 E2', 'G3 D3 A2 D2']])
    expect(losses).toEqual([])
  })

  test('sounds as the notes of a transposing part do', () => {
    const { configs } = convert(
      attributes(
        '<transpose><diatonic>0</diatonic><chromatic>0</chromatic>' +
          '<octave-change>-1</octave-change></transpose>',
      ) +
        scordatura(VIOLIN.join('')) +
        note(''),
    )

    expect(spelled(configs)).toEqual([['E4 A3 E3 A2']])
  })

  test('replaces the tuning stated at its point, and says nothing of it', () => {
    const { configs, losses } = convert(
      attributes(details(BASS.join(''))) +
        scordatura(accord(4, 'D', 2)) +
        scordatura(accord(1, 'F', 3)) +
        note(''),
    )

    expect(spelled(configs)).toEqual([['F3 D3 A2 D2']])
    expect(losses).toEqual([])
  })

  test('fills its strings from its own staff where another is tuned after it', () => {
    const { configs } = convert(
      attributes(
        '<staves>2</staves>' +
          details(BASS.join(''), ' number="1"') +
          details([...BASS.slice(0, 3), tuned(4, 'A', 3)].join(''), ' number="2"'),
      ) +
        scordatura(accord(4, 'D', 2), '<staff>1</staff>') +
        note(''),
    )

    expect(spelled(configs)[0]?.at(-1)).toBe('G3 D3 A2 D2')
  })

  test('is on the staff tuned already where the direction names none', () => {
    const { configs, losses } = convert(
      attributes('<staves>2</staves>' + details(BASS.join(''), ' number="2"')) +
        scordatura(accord(4, 'D', 2)) +
        note(''),
      scordatura(accord(1, 'F', 3)) + note(''),
    )

    expect(spelled(configs)).toEqual([['G3 D3 A2 D2'], ['F3 D3 A2 D2']])
    expect(losses).toEqual([])
  })

  test('is on the staff the direction names', () => {
    const { configs, losses } = convert(
      attributes('<staves>2</staves>' + details(BASS.join(''), ' number="1"')) + note(''),
      scordatura(accord(4, 'D', 2), '<staff>2</staff>') + note(''),
    )

    // Staff 2 has no tuning to fill the other strings from.
    expect(spelled(configs)).toEqual([['G3 D3 A2 E2'], undefined])
    expect(losses).toEqual(INCOMPLETE)
  })

  test.each([
    ['leaves out a string', accord(1, 'E', 5) + accord(2, 'A', 4) + accord(4, 'A', 3)],
    [
      'names two strings of an instrument whose tuning is not stated',
      accord(1, 'E', 5) + accord(2, 'A', 4),
    ],
  ])('is reported as a limit of MNX where it %s', (_, body) => {
    const { configs, losses } = convert(scordatura(body) + note(''))

    expect(configs).toEqual([undefined])
    expect(losses).toEqual(INCOMPLETE)
  })

  test.each([
    ['tunes one string twice', VIOLIN.join('') + accord(1, 'D', 5)],
    ['names no string', ''],
  ])('is reported whole where it %s', (_, body) => {
    const { configs, losses } = convert(scordatura(body) + note(''))

    expect(configs).toEqual([undefined])
    expect(losses).toEqual(NOT_CONVERTED)
  })

  test('takes three strings from the top as the whole instrument', () => {
    const { configs, losses } = convert(scordatura(VIOLIN.slice(1).join('')) + note(''))

    expect(spelled(configs)).toEqual([['E5 A4 E4']])
    expect(losses).toEqual([])
  })

  test('is reported where it names a string past the last one of its staff', () => {
    const { configs, losses } = convert(
      attributes(details(BASS.join(''))) + note(''),
      scordatura(accord(5, 'B', 1)) + note(''),
    )

    expect(spelled(configs)).toEqual([['G3 D3 A2 E2'], undefined])
    expect(losses).toEqual(NOT_CONVERTED)
  })

  test.each([
    ['a string', accord(0, 'E', 5), 'unresolved:attribute-value accord string'],
    ['any string', accord(1, 'E', 5).replace(' string="1"', ''), 'missing:attribute accord'],
    ['a step', accord(1, 'H', 5), 'unresolved:element-value tuning-step'],
    [
      'any octave',
      '<accord string="1"><tuning-step>E</tuning-step></accord>',
      'inconsistent:staff-tuning scordatura',
    ],
  ])('is reported whole where an <accord> does not state %s that can be read', (_, first, loss) => {
    const { configs, losses } = convert(scordatura(first + VIOLIN.slice(0, 3).join('')) + note(''))

    expect(configs).toEqual([undefined])
    expect(losses).toEqual([loss])
  })
})
