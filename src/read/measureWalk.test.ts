// Where a change of transposition stands in a measure, found before the
// measure is read, and the walk that finds it held to the measure builder.

import { expect, test } from 'vitest'
import { recordingPositions, walkDisagreements } from '../../tests/support/cursors.js'
import { measure } from '../../tests/support/musicxml.js'
import { readValid } from '../../tests/support/read.js'
import { parseXmlRoot } from '../xml/parse.js'
import { children } from '../xml/tree.js'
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
  return placeAttributes(part!, [])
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

const tremolo = (type: string) => `<ornaments><tremolo type="${type}">3</tremolo></ornaments>`
const back = (duration: number) => `<backup><duration>${String(duration)}</duration></backup>`
const SIXTHS =
  '<attributes><divisions>6</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>'

// The corpus states a <duration> on every note, so its songs do not reach the
// rules for a note that states none.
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
])('the walk lasts as long as the measure builder over %s', (_, notes, furthest) => {
  const source = measure(SIXTHS + notes)
  const { built } = recordingPositions(() => readValid(source))

  expect(walkDisagreements(parseXmlRoot(source), built)).toEqual([])
  expect(built.map(({ furthest: { num, den } }) => `${String(num)}/${String(den)}`)).toEqual([
    furthest,
  ])
})
