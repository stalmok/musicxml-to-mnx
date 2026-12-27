// The checks on a player who changes instrument, against documents that break
// each rule.

import { expect, test } from 'vitest'
import type { MNXDocument } from '../src/index.js'
import { convertValid } from './support/convert.js'
import { asWritten, partPlaying, performerFaults } from './support/performers.js'

const NOTE =
  '<note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><type>whole</type></note>'
const IN_B_FLAT =
  '<attributes><transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose></attributes>'

/** Two measures on one instrument, and one on another. */
function doubling(): MNXDocument {
  const { mnx } = convertValid(
    '<score-partwise><part id="P1">' +
      `<measure number="1"><attributes><divisions>1</divisions></attributes>${NOTE}</measure>` +
      `<measure number="2">${NOTE}</measure><measure number="3">${IN_B_FLAT}${NOTE}</measure>` +
      '</part></score-partwise>',
  )
  return structuredClone(mnx)
}

test.each<[string, (mnx: MNXDocument) => void, string]>([
  [
    'a part that sounds while another plays',
    ({ parts: [first] }) => {
      const [sounding, , last] = first?.measures ?? []
      if (sounding && last) last.sequences = sounding.sequences
    },
    'part P1 measure 3 holds music while another plays',
  ],
  [
    'a text in a part that does not play',
    ({ parts: [first] }) => {
      const last = first?.measures[2]
      if (last)
        last.text = [{ text: [{ type: 'text', text: 'solo' }], position: { fraction: [0, 1] } }]
    },
    'part P1 measure 3 holds music while another plays',
  ],
  [
    'a performer who starts late',
    ({ performers: [performer] = [] }) => {
      const start = performer?.instrumentChanges?.[0]
      if (start) start.location.measure = 'm2'
    },
    'performer 1 does not start with the score',
  ],
  [
    'changes that are out of order',
    ({ performers: [performer] = [] }) => {
      const change = performer?.instrumentChanges?.[1]
      if (change) change.location.measure = 'm1'
    },
    'performer 1 changes instrument out of order',
  ],
  [
    'a part played by two performers',
    ({ performers }) => {
      if (performers?.[0]) performers.push(performers[0])
    },
    'part P1 is played by 2 performers',
  ],
  [
    'a playing part that no staff draws',
    ({ scores }) => {
      const system = scores?.[0]?.pages?.[0]?.systems[0]
      delete system?.staffChanges
    },
    'part p1 measure 3 is drawn on 0 staves',
  ],
  [
    'a staff change that ends where it starts',
    ({ scores }) => {
      const change = scores?.[0]?.pages?.[0]?.systems[0]?.staffChanges?.[0]
      if (change) change.end = change.start
    },
    'a staff change of layoutstaff1 is outside its system',
  ],
])('finds %s', (_, change, fault) => {
  const mnx = doubling()
  expect(performerFaults(mnx)).toEqual([])

  change(mnx)

  expect(performerFaults(mnx)).toContain(fault)
})

test('joins the parts of a performer as the source writes them', () => {
  const mnx = doubling()
  const written = asWritten(mnx)
  const playing = partPlaying(mnx)

  expect(mnx.parts).toHaveLength(2)
  expect(written.parts).toHaveLength(1)
  expect(written.parts[0]?.measures.every(({ sequences }) => !sequences[0]?.fullMeasure)).toBe(true)
  expect([0, 1, 2].map((measure) => playing(0, measure)?.id)).toEqual(['P1', 'P1', 'p1'])
})

/** A measure of two halves, one on each instrument, and a measure on the second. */
function doublingInMeasure(): MNXDocument {
  const half = NOTE.replace('<duration>4', '<duration>2').replace('whole', 'half')
  const { mnx } = convertValid(
    '<score-partwise><part id="P1">' +
      `<measure number="1"><attributes><divisions>1</divisions></attributes>${half}${IN_B_FLAT}` +
      `<direction><direction-type><words>solo</words></direction-type></direction>${half}` +
      `</measure><measure number="2">${NOTE}</measure></part></score-partwise>`,
  )
  return structuredClone(mnx)
}

test.each<[string, (mnx: MNXDocument) => void, string]>([
  [
    'a note that sounds past the change',
    ({ parts: [first] }) => {
      const note = first?.measures[0]?.sequences[0]?.content[0]
      if (note?.type === undefined && note && 'duration' in note) note.duration = { base: 'whole' }
    },
    'part P1 measure 1 holds music while another plays',
  ],
  [
    'a text before the change that starts its part',
    ({ parts: [, second] }) => {
      const text = second?.measures[0]?.text?.[0]
      if (text) text.position = { fraction: [1, 4] }
    },
    'part p1 measure 1 holds music while another plays',
  ],
  [
    'a change at the point of the one before it',
    ({ performers: [performer] = [] }) => {
      const change = performer?.instrumentChanges?.[1]
      if (change) change.location.position = { fraction: [0, 1] }
    },
    'performer 1 changes instrument out of order',
  ],
  [
    'a staff that changes after the instrument',
    ({ scores }) => {
      const change = scores?.[0]?.pages?.[0]?.systems[0]?.staffChanges?.[0]
      if (change) change.start.position = { fraction: [3, 4] }
    },
    'part p1 measure 1 is drawn on 0 staves',
  ],
])('finds %s inside a measure', (_, change, fault) => {
  const mnx = doublingInMeasure()
  expect(performerFaults(mnx)).toEqual([])

  change(mnx)

  expect(performerFaults(mnx)).toContain(fault)
})

test('joins the parts of a measure that two instruments play', () => {
  const [part, ...others] = asWritten(doublingInMeasure()).parts
  const [measure] = part?.measures ?? []

  expect(others).toEqual([])
  expect(measure?.text).toHaveLength(1)
  expect(measure?.sequences).toHaveLength(1)
  expect(measure?.sequences[0]?.content).toMatchObject([
    { notes: [{ pitch: { step: 'C' } }] },
    { notes: [{ pitch: { step: 'B' } }] },
  ])
})
