// Reads that look ahead of the reader: what a measure or a part holds,
// asked before the reader reaches it. Each records nothing it reads, so the
// sweep still reports what the reader itself leaves unread.

import type { XmlElement } from '../xml/parse.js'
import { child, children, peeking, trimmedText } from '../xml/tree.js'
import { voiceNamed } from './noteStatement.js'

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
