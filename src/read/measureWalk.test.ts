// Where a change of transposition stands in a measure, found before the
// measure is read.

import { expect, test } from 'vitest'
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

function positions(measure: string) {
  const [part] = children(
    parseXmlRoot(
      `<score-partwise><part id="P1"><measure number="1">${measure}</measure></part></score-partwise>`,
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
