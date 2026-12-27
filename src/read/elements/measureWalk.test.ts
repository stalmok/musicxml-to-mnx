// Where a change of transposition stands in a measure, found before the
// measure is read, and the walk that finds it held to the measure builder.

import { expect, test } from 'vitest'
import { recordingPositions, walkDisagreements } from '../../../tests/support/cursors.js'
import { measure, score } from '../../../tests/support/musicxml.js'
import { readValid } from '../../../tests/support/read.js'
import { DIVISIONS, randomTuplets } from '../../../tests/support/tuplets.js'
import { parseXmlRoot } from '../../xml/parse.js'
import { children } from '../../xml/tree.js'
import { placeAttributes } from './measureWalk.js'

const TRANSPOSE = '<attributes><transpose><chromatic>-2</chromatic></transpose></attributes>'
const RATIO =
  '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>'

/** A quarter note that states no <duration>. */
const quarter = (notations = '', ratio = '', voice = 1) =>
  `<note><rest/><voice>${String(voice)}</voice><type>quarter</type>${ratio}` +
  `<notations>${notations}</notations></note>`
const tuplet = (type: string) => `<tuplet type="${type}"/>`

function positions(content: string) {
  const [part] = children(
    parseXmlRoot(
      `<score-partwise><part id="P1"><measure number="1">${content}</measure></part></score-partwise>`,
    ),
    'part',
  )
  return placeAttributes(part!, [], [])
    .flat()
    .map(({ position: { num, den } }) => `${String(num)}/${String(den)}`)
}

const TRIPLET = quarter(tuplet('start'), RATIO) + quarter() + quarter(tuplet('stop'))

test.each([
  ['the ratio of the tuplet it is in', TRIPLET, '1/2'],
  ['its written value after the tuplet', TRIPLET + quarter(), '3/4'],
  [
    'its written value in another voice',
    quarter(tuplet('start'), RATIO) + quarter('', '', 2),
    '5/12',
  ],
])('a note that states no <duration> and no ratio lasts %s', (_, notes, position) => {
  expect(positions(notes + TRANSPOSE)).toEqual([position])
})

test('a note marked as a chord with no note before it moves nothing', () => {
  const alone = '<note><chord/><notations><tuplet type="stop"/></notations></note>'

  expect(positions(alone + quarter() + TRANSPOSE)).toEqual(['1/4'])
})

const tremolo = (type: string) => `<ornaments><tremolo type="${type}">3</tremolo></ornaments>`
const back = (duration: number) => `<backup><duration>${String(duration)}</duration></backup>`
const forward = (duration: number) => `<forward><duration>${String(duration)}</duration></forward>`
const SIX_IN_TWO = RATIO.replace('>3<', '>6<')
const SIX_IN_FOUR = SIX_IN_TWO.replace('>2<', '>4<')
const lasting = (duration: number, note: string) =>
  note.replace('<voice>', `<duration>${String(duration)}</duration><voice>`)
const THIRDS_FIRST = lasting(4, quarter(tuplet('start')))
const SIXTHS_FIRST = lasting(2, quarter(tremolo('start') + tuplet('start')))
const SIXTHS =
  '<attributes><divisions>6</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>'

/** The number and the ratio of a <tuplet> marker that starts a tuplet of three in two. */
const threeInTwo = (number: number, value?: string) =>
  `<tuplet type="start" number="${String(number)}">` +
  (value === undefined
    ? ''
    : `<tuplet-actual><tuplet-number>3</tuplet-number><tuplet-type>${value}</tuplet-type></tuplet-actual>` +
      `<tuplet-normal><tuplet-number>2</tuplet-number><tuplet-type>${value}</tuplet-type></tuplet-normal>`) +
  '</tuplet>'
const stop = (number: number) => `<tuplet type="stop" number="${String(number)}"/>`
const eighth = (notations = '', ratio = '') =>
  quarter(notations, ratio).replace('>quarter<', '>eighth<')
const sixteenth = (notations = '', ratio = '') =>
  quarter(notations, ratio).replace('>quarter<', '>16th<')
/** A <tuplet> marker that starts a tuplet of `played` in `space` of a value. */
const ratioOf = (number: number, played: number, space: number, value: string) =>
  threeInTwo(number, value)
    .replace('>3</tuplet-number', `>${String(played)}</tuplet-number`)
    .replace('>2</tuplet-number', `>${String(space)}</tuplet-number`)
const NINE_IN_FOUR = RATIO.replace('>3<', '>9<').replace('>2<', '>4<')
const NINE_IN_EIGHT = RATIO.replace('>3<', '>9<').replace('>2<', '>8<')
/** The same as threeInTwo, for a tuplet of three in four. */
const fourths = (number: number, value: string) =>
  threeInTwo(number, value).replace('>2</tuplet-number', '>4</tuplet-number')
/** A quarter note of a chord with the note before it. */
const joining = (notations: string) =>
  `<note><chord/><pitch><step>E</step><octave>4</octave></pitch><voice>1</voice>` +
  `<type>quarter</type><notations>${notations}</notations></note>`
const sounding = (note: string) =>
  note.replaceAll('<rest/>', '<pitch><step>C</step><octave>4</octave></pitch>')
const QUARTERS_AROUND = threeInTwo(1, 'quarter') + threeInTwo(2, 'eighth')
/** Three eighths, then two quarters, with a tuplet over all and one over the eighths. */
const nested = (first: string) => first + eighth() + eighth(stop(2)) + quarter() + quarter(stop(1))

// The corpus states a <duration> on every note, so its songs do not reach the
// rules for a note that states none.
const MULTI_REST =
  '<attributes><measure-style><multiple-rest>2</multiple-rest></measure-style></attributes>'
const HALF_REST = '<note><rest/><duration>12</duration><voice>1</voice><type>half</type></note>'
const untyped = (duration: number) =>
  `<note><rest/><duration>${String(duration)}</duration><voice>1</voice></note>`
const marked = (more: string) =>
  `<note><rest measure="yes"/>${more}<voice>1</voice><type>whole</type></note>`
const SLUR = '<notations><slur type="start"/></notations>'
test.each([
  ['a rest that fills the measure', '<note><rest measure="yes"/><voice>1</voice></note>', '1/1'],
  ['a written value', quarter(), '1/4'],
  [
    'a double-dotted value',
    '<note><rest/><voice>1</voice><type>quarter</type><dot/><dot/></note>',
    '7/16',
  ],
  ['a tuplet that states its ratio once', TRIPLET, '1/2'],
  [
    'a tuplet that states its ratio on each note',
    quarter(tuplet('start'), RATIO) + quarter('', RATIO) + quarter(tuplet('stop'), RATIO),
    '1/2',
  ],
  ['a note after a tuplet', TRIPLET + quarter(), '3/4'],
  [
    'a tuplet that a later note of a chord stops',
    sounding(quarter(tuplet('start'), RATIO) + quarter() + quarter()) +
      joining(tuplet('stop')) +
      quarter(),
    '3/4',
  ],
  [
    'nested tuplets whose stops are on two notes of a chord',
    sounding(
      quarter(threeInTwo(1), RATIO) + quarter(threeInTwo(2), NINE_IN_FOUR) + quarter(stop(2)),
    ) +
      joining(stop(1)) +
      quarter(),
    '23/36',
  ],
  [
    'a tuplet inside another, whose stop each note of a chord states',
    sounding(
      quarter(threeInTwo(1), RATIO) + quarter(threeInTwo(2), NINE_IN_FOUR) + quarter(stop(2)),
    ) +
      joining(stop(2)) +
      quarter() +
      quarter(stop(1)),
    '13/18',
  ],
  [
    'a tuplet inside another, whose stop two later notes of a chord state',
    sounding(quarter(threeInTwo(1), RATIO) + quarter(threeInTwo(2), NINE_IN_FOUR) + quarter()) +
      joining(stop(2)) +
      joining(stop(2)) +
      quarter() +
      quarter(stop(1)),
    '13/18',
  ],
  [
    'nested tuplets whose two stops two later notes of a chord state',
    sounding(quarter(threeInTwo(1), RATIO) + quarter(threeInTwo(2), NINE_IN_FOUR) + quarter()) +
      joining(stop(2) + stop(1)) +
      joining(stop(2) + stop(1)) +
      quarter(),
    '23/36',
  ],
  [
    'a tuplet around one that starts on two later notes of a chord',
    sounding(quarter(tuplet('start'), RATIO)) +
      joining(threeInTwo(2)) +
      joining(threeInTwo(2)) +
      quarter(stop(2)) +
      quarter(stop(2)) +
      quarter(),
    '3/4',
  ],
  [
    'a tuplet around one that starts on a later note of a chord',
    sounding(quarter(tuplet('start'), RATIO)) +
      joining(threeInTwo(2)) +
      quarter(stop(2)) +
      quarter() +
      quarter(tuplet('stop')) +
      quarter(),
    '11/12',
  ],
  [
    'a tuplet that plays an even count',
    quarter(tuplet('start'), SIX_IN_FOUR) + quarter().repeat(4) + quarter(tuplet('stop')),
    '1/1',
  ],
  [
    'a note of another voice while a tuplet is open',
    quarter(tuplet('start'), RATIO) +
      back(4) +
      quarter('', '', 2) +
      back(2) +
      quarter() +
      quarter(tuplet('stop')),
    '1/2',
  ],
  ['a two-note tremolo', quarter(tremolo('start')) + quarter(tremolo('stop')), '1/4'],
  [
    'a tuplet that states no ratio and a <duration> on its first note alone',
    THIRDS_FIRST + quarter() + quarter(tuplet('stop')),
    '1/2',
  ],
  [
    'a two-note tremolo whose ratio holds no 2:1',
    quarter(tremolo('start'), RATIO) + quarter(tremolo('stop'), RATIO),
    '1/6',
  ],
  [
    'a two-note tremolo that states its ratio on its first note alone',
    quarter(tremolo('start'), RATIO) + quarter(tremolo('stop')),
    '1/6',
  ],
  [
    'a two-note tremolo that states a ratio on its second note alone',
    quarter(tremolo('start')) + quarter(tremolo('stop'), RATIO),
    '1/4',
  ],
  [
    'a two-note tremolo that starts and never stops',
    quarter(tremolo('start'), RATIO) + quarter() + quarter(tremolo('stop')),
    '11/24',
  ],
  [
    'a two-note tremolo opening a tuplet, whose ratio holds the 2:1',
    quarter(tremolo('start') + tuplet('start'), SIX_IN_TWO) +
      quarter(tremolo('stop'), SIX_IN_TWO) +
      quarter() +
      quarter(tuplet('stop')),
    '1/2',
  ],
  [
    'a two-note tremolo opening a tuplet that states no ratio',
    SIXTHS_FIRST + quarter(tremolo('stop')) + quarter() + quarter(tuplet('stop')),
    '1/2',
  ],
  [
    'two tuplets that start on one note and state their ratios',
    nested(eighth(QUARTERS_AROUND, NINE_IN_FOUR)),
    '1/2',
  ],
  [
    'two tuplets that start on one note, where the outer one alone states its ratio',
    nested(eighth(threeInTwo(1, 'quarter') + threeInTwo(2), NINE_IN_FOUR)),
    '1/2',
  ],
  [
    'two tuplets that start on one note and state no ratio',
    nested(eighth(threeInTwo(1) + threeInTwo(2), NINE_IN_FOUR)),
    '7/18',
  ],
  [
    'two tuplets that start on one note that states no ratio',
    '<attributes><divisions>18</divisions></attributes>' +
      nested(lasting(4, eighth(QUARTERS_AROUND))),
    '1/2',
  ],
  [
    'two tuplets that start on a two-note tremolo',
    quarter(
      tremolo('start') +
        QUARTERS_AROUND.replaceAll('>quarter<', '>half<').replaceAll('>eighth<', '>quarter<'),
      NINE_IN_FOUR.replace('>9<', '>18<'),
    ) +
      quarter(tremolo('stop')) +
      quarter() +
      quarter(stop(2)) +
      quarter() +
      quarter() +
      quarter() +
      quarter(stop(1)),
    '1/1',
  ],
  [
    'two tuplets that start on one note inside another tuplet',
    quarter(threeInTwo(3, 'half'), RATIO) +
      quarter() +
      nested(
        eighth(
          QUARTERS_AROUND.replaceAll('>2<', '>4<'),
          RATIO.replace('>3<', '>27<').replace('>2<', '>32<'),
        ),
      ) +
      quarter(stop(3)),
    '25/18',
  ],
  [
    'two tuplets of different ratios that start on one note, the inner one written first',
    eighth(fourths(2, 'eighth') + threeInTwo(1, 'quarter'), NINE_IN_EIGHT) +
      eighth() +
      eighth(stop(2)) +
      quarter() +
      quarter(stop(1)),
    '2/3',
  ],
  [
    'two tuplets that start on one note, the outer one stopped before it is full',
    eighth(fourths(1, 'quarter') + threeInTwo(2, 'eighth'), NINE_IN_EIGHT) +
      eighth() +
      eighth(stop(1)) +
      eighth() +
      eighth(stop(2)),
    '2/3',
  ],
  [
    'a tuplet over one note inside another, whose stop is written first',
    quarter(threeInTwo(1), RATIO) +
      quarter(stop(2) + threeInTwo(2), RATIO.replace('>3<', '>9<').replace('>2<', '>4<')) +
      quarter() +
      quarter(stop(1)),
    '11/18',
  ],
  [
    'a tuplet inside another, where the first stop names the outer one',
    quarter(threeInTwo(1), RATIO) +
      quarter() +
      eighth(threeInTwo(2), NINE_IN_EIGHT) +
      eighth() +
      eighth(stop(1)) +
      quarter() +
      quarter(stop(2)),
    '1/1',
  ],
  [
    'a tuplet inside two that start on one note',
    eighth(fourths(1, 'quarter') + threeInTwo(2, 'eighth'), NINE_IN_EIGHT) +
      eighth(threeInTwo(3), RATIO.replace('>3<', '>27<').replace('>2<', '>16<')) +
      eighth(stop(3)) +
      eighth(stop(2)) +
      quarter() +
      quarter(stop(1)),
    '28/27',
  ],
  [
    'three tuplets that start on one note, the inner ones written first',
    eighth(
      fourths(1, 'eighth') + threeInTwo(2, 'quarter') + threeInTwo(3, 'half'),
      RATIO.replace('>3<', '>27<').replace('>2<', '>16<'),
    ) +
      eighth() +
      eighth(stop(1)) +
      quarter(stop(2)) +
      quarter().replace('>quarter<', '>half<') +
      quarter(stop(3)).replace('>quarter<', '>half<'),
    '1/1',
  ],
  [
    // The third tuplet holds three eighths of the five quarters it counts, so
    // the first does not hold its five either and stays outside the second.
    'three tuplets that start on one note, the innermost one stopped before it is full',
    quarter(
      ratioOf(1, 5, 4, 'quarter') + ratioOf(2, 3, 4, '16th') + ratioOf(3, 5, 4, 'quarter'),
      RATIO.replace('>3<', '>75<').replace('>2<', '>64<'),
    ) +
      eighth(stop(3)) +
      quarter(stop(1)) +
      quarter(),
    '59/75',
  ],
  [
    // The first tuplet holds more than its three 16ths, so the second is full
    // where it stops and goes inside the third.
    'three tuplets that start on one note, the one that stops first holding more than it counts',
    sixteenth(
      ratioOf(1, 3, 2, '16th') + ratioOf(2, 5, 4, '16th') + ratioOf(3, 3, 2, '16th'),
      RATIO.replace('>3<', '>45<').replace('>2<', '>16<'),
    ) +
      quarter() +
      quarter() +
      quarter(stop(1)) +
      eighth(stop(2)) +
      quarter(),
    '47/90',
  ],
  [
    // The two eighths do not fill the three the first stop names.
    'two tuplets that start on one note, a second line of the voice beside them',
    '<attributes><divisions>18</divisions></attributes>' +
      eighth(fourths(1, 'eighth') + threeInTwo(2, 'quarter'), NINE_IN_EIGHT) +
      back(8) +
      lasting(9, eighth()) +
      back(1) +
      eighth(stop(1)) +
      quarter(stop(2)),
    '5/9',
  ],
  [
    'two tuplets that start on one note, a skip in the one that stops first',
    eighth(fourths(1, 'eighth') + threeInTwo(2, 'quarter'), NINE_IN_EIGHT) +
      '<forward><duration>4</duration></forward>' +
      eighth(stop(1)) +
      quarter() +
      quarter(stop(2)),
    '13/18',
  ],
  ['a rest that repeats the rest before it', MULTI_REST + HALF_REST + untyped(12), '1/2'],
  [
    'a rest that repeats two rests before it',
    MULTI_REST + quarter() + quarter() + untyped(12),
    '1/2',
  ],
  [
    'a marked rest and one that repeats it',
    MULTI_REST + marked('<duration>24</duration>') + untyped(24),
    '1/1',
  ],
  [
    'what follows a rest that repeats the rest before it',
    MULTI_REST + HALF_REST + untyped(12) + back(24) + quarter('', '', 2) + TRANSPOSE,
    '1/2',
  ],
  [
    'a <forward> after a rest that repeats the rest before it',
    MULTI_REST + HALF_REST + untyped(12) + '<forward><duration>6</duration></forward>',
    '5/4',
  ],
  [
    'a grace note and an <attributes> after a rest that repeats the rest before it',
    MULTI_REST +
      HALF_REST +
      untyped(12) +
      '<note><grace/><rest/><voice>2</voice><type>eighth</type></note>' +
      TRANSPOSE,
    '1/2',
  ],
  [
    'a rest after rests in a tuplet with no bracket',
    MULTI_REST + lasting(4, quarter('', RATIO)).repeat(3) + untyped(12),
    '1/1',
  ],
  [
    'a rest after rests in a tuplet that states no ratio',
    MULTI_REST +
      THIRDS_FIRST +
      lasting(4, quarter()) +
      lasting(4, quarter(tuplet('stop'))) +
      untyped(12),
    '1/1',
  ],
  [
    'a rest after a two-note tremolo of rests',
    MULTI_REST +
      lasting(3, quarter(tremolo('start'))) +
      lasting(3, quarter(tremolo('stop'))) +
      untyped(6),
    '1/2',
  ],
  [
    'a rest that repeats one with a single-note tremolo',
    MULTI_REST + quarter(tremolo('single')) + untyped(6),
    '1/4',
  ],
  [
    'a rest that repeats one that starts a slur',
    MULTI_REST + quarter('<slur type="start"/>') + untyped(6),
    '1/4',
  ],
  ['a second rest in a measure that opens no multi-measure rest', HALF_REST + untyped(12), '1/1'],
  ['a second rest that states its value', MULTI_REST + HALF_REST + HALF_REST, '1/1'],
  [
    'a rest that repeats one marked as the measure that states no <duration>',
    MULTI_REST + marked('') + untyped(24),
    '1/1',
  ],
  [
    'a rest that repeats one marked as the measure that starts a slur',
    MULTI_REST +
      marked('<duration>24</duration>').replace('</note>', `${SLUR}</note>`) +
      untyped(24),
    '1/1',
  ],
])('the walk lasts as long as the measure builder over %s', (_, notes, furthest) => {
  const source = measure(SIXTHS + notes)
  const { built } = recordingPositions(() => readValid(source))

  expect(walkDisagreements(parseXmlRoot(source), built)).toEqual([])
  expect(built.map(({ furthest: { num, den } }) => `${String(num)}/${String(den)}`)).toEqual([
    furthest,
  ])
})

// One test for each score, so that each stays inside the time limit of a test.
test.each(Array.from({ length: 20 }, (_, index) => index + 1))(
  'the walk stands where the measure builder does in tuplets that nest and cross at random, seed %i',
  (seed) => {
    const measures = randomTuplets(seed, 50).map(
      (notes, index) => `<measure number="${String(index + 1)}">${DIVISIONS}${notes}</measure>`,
    )
    const source = score(`<part id="P1">${measures.join('')}</part>`)
    const { built } = recordingPositions(() => readValid(source))

    expect(built).toHaveLength(50)
    expect(walkDisagreements(parseXmlRoot(source), built)).toEqual([])
  },
)

// The rest is written before the first time signature, so the source can count
// back over it by the length of the measure or by the whole rest it is drawn as.
test.each([
  ['3/4', 'the measure', '3', 18],
  ['3/4', 'a whole', '3', 24],
  ['3/4', 'more than both', '3', 30],
  ['3/4', 'less than the measure', '3', 12],
  ['6/4', 'the measure', '6', 36],
  ['6/4', 'a whole', '6', 24],
])(
  'the walk stands where the measure builder does in %s, after a rest and a <backup> of %s',
  (_time, _by, beats, by) => {
    const time =
      `<attributes><time><beats>${beats}</beats><beat-type>4</beat-type></time>` + '</attributes>'
    const source = measure(
      '<attributes><divisions>6</divisions></attributes>' +
        marked('') +
        back(by) +
        '<forward><duration>3</duration></forward>' +
        back(3) +
        time +
        quarter('', '', 2) +
        TRANSPOSE,
    )
    const { built } = recordingPositions(() => readValid(source))

    expect(walkDisagreements(parseXmlRoot(source), built)).toEqual([])
  },
)

test.each([
  [
    'a rest before the time signature, counted by a whole once',
    false,
    back(24) + forward(6) + back(12),
  ],
  ['a rest before the time signature, counted by two <backup>s', false, back(18) + back(6)],
  ['a rest after the time signature', true, back(24)],
])('the walk stands where the measure builder does after %s', (_, first, backups) => {
  const time = '<attributes><time><beats>3</beats><beat-type>4</beat-type></time></attributes>'
  const source = measure(
    '<attributes><divisions>6</divisions></attributes>' +
      (first ? time : '') +
      marked('') +
      backups +
      (first ? '' : time) +
      forward(6) +
      quarter('', '', 2) +
      TRANSPOSE,
  )
  const { built } = recordingPositions(() => readValid(source))

  expect(walkDisagreements(parseXmlRoot(source), built)).toEqual([])
})

test('places a transposition after a rest written before the time signature', () => {
  const lines = (transpose: string) =>
    readValid(
      measure(
        '<attributes><divisions>6</divisions></attributes>' +
          marked('') +
          back(24) +
          '<attributes><time><beats>3</beats><beat-type>4</beat-type></time></attributes>' +
          transpose +
          '<note><pitch><step>D</step><octave>4</octave></pitch><duration>18</duration>' +
          '<voice>2</voice></note>',
      ),
    )
  const [sounding] = lines(TRANSPOSE).parts[0]!.measures[0]!.sequences[1]!.content

  expect(sounding).toMatchObject({ body: { notes: [{ pitch: { step: 'C' } }] } })
})
