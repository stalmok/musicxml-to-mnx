// Reading a note's <notehead>: the shape it is drawn with, and the SMuFL glyph
// where the source names one.
//
// MusicXML names shapes MNX does not have: the shape-note heads, arrows,
// clusters, and a note drawn with no head. A SMuFL name on one of them is
// drawn as a custom glyph. Without one, the head is reported and the note is
// drawn with the head its note value calls for.

import type { Notehead, NoteheadShape } from '../model/score.js'
import type { ReportContext, WarningCollector } from './collector.js'
import type { ElementReader } from './element.js'
import type { XmlElement } from '../xml/parse.js'
import { attribute, child, peekAttribute, peeking, trimmedText } from '../xml/tree.js'

type NoteheadValue =
  | 'slash'
  | 'triangle'
  | 'diamond'
  | 'square'
  | 'cross'
  | 'x'
  | 'circle-x'
  | 'inverted triangle'
  | 'arrow down'
  | 'arrow up'
  | 'circled'
  | 'slashed'
  | 'back slashed'
  | 'normal'
  | 'cluster'
  | 'circle dot'
  | 'left triangle'
  | 'rectangle'
  | 'none'
  | 'do'
  | 're'
  | 'mi'
  | 'fa'
  | 'fa up'
  | 'so'
  | 'la'
  | 'ti'
  | 'other'

// The MNX shape each MusicXML value draws, or nothing where MNX has none.
const SHAPES: Readonly<Record<NoteheadValue, Exclude<NoteheadShape, 'custom'> | undefined>> = {
  normal: 'oval',
  slash: 'slash',
  triangle: 'triangle',
  'inverted triangle': 'triangleDown',
  diamond: 'diamond',
  square: 'square',
  // MusicXML draws a cross as a plus sign, and an x as a diagonal cross.
  cross: 'plus',
  x: 'x',
  'circle-x': 'circleX',
  circled: 'circled',
  slashed: 'slashed',
  'back slashed': 'backSlashed',
  // Centred on the stem, where MNX's triangles are not.
  'arrow down': undefined,
  'arrow up': undefined,
  cluster: undefined,
  'circle dot': undefined,
  'left triangle': undefined,
  rectangle: undefined,
  none: undefined,
  // MNX states no shape-note system, and its docs leave one to vendor
  // extensions.
  do: undefined,
  re: undefined,
  mi: undefined,
  fa: undefined,
  'fa up': undefined,
  so: undefined,
  la: undefined,
  ti: undefined,
  other: undefined,
}

function isNoteheadValue(value: string): value is NoteheadValue {
  return Object.hasOwn(SHAPES, value)
}

// MusicXML fills the head of a quarter note and shorter, and leaves the longer
// ones open. MNX draws a head the same way, from the note value.
const OPEN_VALUES: ReadonlySet<string> = new Set(['half', 'whole', 'breve', 'long', 'maxima'])

/** The notehead a note is drawn with, where the source names one MNX can state. */
export function readNotehead(
  note: ElementReader,
  warnings: WarningCollector,
  context: ReportContext,
): Notehead | undefined {
  // MusicXML allows one <notehead> on a note.
  const notehead = note.child('notehead')
  if (!notehead) return undefined

  const value = trimmedText(notehead)
  if (!isNoteheadValue(value)) {
    warnings.addUndefinedText(notehead, 'and the note is drawn with a plain head.', context)
    return undefined
  }

  const smufl = attribute(notehead, 'smufl')
  const glyph = smufl === undefined || smufl === '' ? undefined : smufl
  const shape = SHAPES[value]
  const drawn: Notehead | undefined =
    shape !== undefined
      ? { shape, ...(glyph !== undefined ? { glyph } : {}) }
      : glyph !== undefined
        ? { shape: 'custom', glyph }
        : undefined
  if (drawn === undefined) {
    warnings.addWhole(
      'unrepresentable:notehead',
      `A notehead drawn as "${value}" cannot be expressed in MNX, which has no shape for it. ` +
        'The note is drawn with the head its note value calls for.',
      context,
      notehead,
    )
    return undefined
  }

  readFilledAsDrawn(note.element, notehead)
  return drawn
}

/**
 * Accounts for a filled attribute that agrees with the note value. One that
 * does not is left for the sweep to report, since MNX cannot fill an open head
 * or open a filled one.
 */
function readFilledAsDrawn(note: XmlElement, notehead: XmlElement): void {
  const filled = peekAttribute(notehead, 'filled')
  if (filled === undefined) return
  // The note value is read where the event is. MusicXML allows one <type>.
  const type = peeking(() => child(note, 'type'))
  if (type === undefined) return
  const open = OPEN_VALUES.has(peeking(() => trimmedText(type)))
  if (filled === (open ? 'no' : 'yes')) attribute(notehead, 'filled')
}
