// Reads that look ahead of the reader: what a measure or a part holds,
// asked before the reader reaches it. Each records nothing it reads, so the
// sweep still reports what the reader itself leaves unread.

import type { XmlElement } from '../../xml/parse.js'
import { attribute, child, children, peeking, trimmedText } from '../../xml/tree.js'
import { voiceNamed } from '../shared/voiceName.js'

/**
 * The voices of a measure that sound a note, rather than only rest. A grace
 * note counts: a rest beside one in a line laid over the measure rest is
 * part of that line's music. A chord member sounds in its chord's voice,
 * whatever voice it names, so the note it joins already counts for it.
 */
export function soundingVoices(measure: XmlElement): (string | undefined)[] {
  return peeking(() =>
    children(measure, 'note')
      .filter((note) => !child(note, 'rest') && !child(note, 'chord'))
      .map((note) => voiceNamed(child(note, 'voice'))),
  )
}

/**
 * Whether a <multiple-rest> in the measure opens a multi-measure rest there.
 * An <attributes> can hold more than one <measure-style>, and a measure more
 * than one <attributes>.
 */
export function opensMultimeasureRest(measure: XmlElement): boolean {
  return peeking(() =>
    children(measure, 'attributes').some((attributes) =>
      children(attributes, 'measure-style').some(
        (style) => child(style, 'multiple-rest') !== undefined,
      ),
    ),
  )
}

/**
 * The endings that follow another ending, by the measures they start at, each
 * with the measure before the first ending of its run. Playing the passage
 * again, a player jumps from that measure to the later ending. A barline is
 * the whole score's, so an ending any part states counts.
 */
export function laterEndings(score: XmlElement): Map<number, number> {
  const starts = new Set<number>()
  const stops = new Set<number>()
  peeking(() => {
    for (const part of children(score, 'part')) {
      children(part, 'measure').forEach((measure, at) => {
        for (const barline of children(measure, 'barline')) {
          // MusicXML allows one <ending> in a <barline>.
          const ending = child(barline, 'ending')
          if (!ending) continue
          const atStart = attribute(barline, 'location') === 'left'
          // An end facing away from its measure is the measure's across the edge.
          if (attribute(ending, 'type') === 'start') starts.add(atStart ? at : at + 1)
          else stops.add(atStart ? at - 1 : at)
        }
      })
    }
  })

  const later = new Map<number, number>()
  let before = -1
  for (const start of [...starts].sort((a, b) => a - b)) {
    if (stops.has(start - 1)) later.set(start, before)
    else before = start - 1
  }
  return later
}

/** Whether the part is ever written on more than one staff. */
export function hasSeveralStaves(part: XmlElement): boolean {
  return peeking(() =>
    children(part, 'measure').some((measure) =>
      children(measure, 'attributes').some((attributes) => {
        // MusicXML allows one <staves> in an <attributes>.
        const staves = child(attributes, 'staves')
        return staves !== undefined && Number(trimmedText(staves)) > 1
      }),
    ),
  )
}

/**
 * Every voice name the notes and directions of a part state, in any measure.
 * A direction naming a voice no note is in names none of the lines the
 * converter builds.
 */
export function voiceNames(part: XmlElement): Set<string> {
  return peeking(
    () =>
      new Set(
        children(part, 'measure').flatMap((measure) =>
          [...children(measure, 'note'), ...children(measure, 'direction')].flatMap(
            (found) => voiceNamed(child(found, 'voice')) ?? [],
          ),
        ),
      ),
  )
}

/**
 * The measures that start a system or a page after the first, counted from
 * zero. A break is the whole score's, so one any part states counts.
 */
export function brokenSystems(score: XmlElement): Set<number> {
  const starts = new Set<number>()
  peeking(() => {
    for (const part of children(score, 'part')) {
      children(part, 'measure').forEach((measure, at) => {
        const breaks = children(measure, 'print').some((print) =>
          ['new-system', 'new-page'].some((name) => attribute(print, name) === 'yes'),
        )
        if (at > 0 && breaks) starts.add(at)
      })
    }
  })
  return starts
}
