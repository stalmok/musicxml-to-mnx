// Reading a note's <notehead>: the shape it is drawn with, and the SMuFL glyph
// where the source names one.
//
// MusicXML names shapes MNX does not have: the shape-note heads, arrows,
// clusters, and a note drawn with no head. A SMuFL name on one of them is
// drawn as a custom glyph. Without one, the head is reported and the note is
// drawn with the head its note value calls for.

import type { XmlElement } from '../xml/parse.js'
import type { Enclosure, Notehead, NoteheadShape, NoteValueBase } from '../model/score.js'
import type { ReportContext, WarningCollector } from './collector.js'
import type { ElementReader } from './element.js'
import { attribute, peekAttribute, trimmedText } from '../xml/tree.js'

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
const OPEN: Readonly<Record<NoteValueBase, boolean>> = {
  maxima: true,
  longa: true,
  breve: true,
  whole: true,
  half: true,
  quarter: false,
  eighth: false,
  '16th': false,
  '32nd': false,
  '64th': false,
  '128th': false,
  '256th': false,
  '512th': false,
  '1024th': false,
}

/** The notehead a note is drawn with, and the pair around it. */
export interface DrawnHead {
  /** Set only where the source names a head MNX can state. */
  readonly notehead?: Notehead
  readonly enclosure?: Enclosure
}

/**
 * How a note's head is drawn. drawnAs is the note value MNX draws the note as,
 * where it is known.
 */
export function readNotehead(
  note: ElementReader,
  drawnAs: NoteValueBase | undefined,
  warnings: WarningCollector,
  context: ReportContext,
): DrawnHead {
  // MusicXML allows one <notehead> on a note.
  const notehead = note.child('notehead')
  if (!notehead) return {}

  // MNX encloses a note whatever head it draws, so the pair is read apart from
  // the head.
  const enclosure = readParentheses(notehead, warnings, context)
  // A name of only spaces names no glyph.
  const glyph = attribute(notehead, 'smufl')?.trim() || undefined
  const value = trimmedText(notehead)
  const defined = isNoteheadValue(value)
  const shape = defined ? SHAPES[value] : undefined
  const drawn: Notehead | undefined =
    shape !== undefined
      ? { shape, ...(glyph !== undefined ? { glyph } : {}) }
      : glyph !== undefined
        ? { shape: 'custom', glyph }
        : undefined

  if (!defined) {
    warnings.addUndefinedText(
      notehead,
      drawn
        ? 'and the note is drawn with the SMuFL glyph it names.'
        : 'and the note is drawn with a plain head.',
      context,
      { whole: drawn === undefined },
    )
  } else if (drawn === undefined) {
    warnings.addWhole(
      'unrepresentable:notehead',
      `A notehead drawn as "${value}" cannot be expressed in MNX, which has no shape for it. ` +
        'The note is drawn with the head its note value calls for.',
      context,
      notehead,
    )
  }
  // A glyph draws its own fill. Otherwise MNX draws the fill of the note value,
  // and a filled attribute that disagrees is left for the sweep to report.
  const filled = peekAttribute(notehead, 'filled')
  if (glyph !== undefined || (drawnAs !== undefined && filled === (OPEN[drawnAs] ? 'no' : 'yes'))) {
    attribute(notehead, 'filled')
  }
  return { ...(drawn ? { notehead: drawn } : {}), ...(enclosure ? { enclosure } : {}) }
}

function readParentheses(
  notehead: XmlElement,
  warnings: WarningCollector,
  context: ReportContext,
): Enclosure | undefined {
  const written = attribute(notehead, 'parentheses')
  if (written === 'yes') return 'parentheses'
  if (written !== undefined && written !== 'no') {
    warnings.addUndefinedAttribute(notehead, 'parentheses', 'and is not converted.', context)
  }
  return undefined
}

/**
 * Reports a rest's <notehead>, and gives the parentheses it draws around the
 * rest. MNX's rests have no notehead, and can be enclosed.
 */
export function readRestEnclosure(
  rest: ElementReader,
  warnings: WarningCollector,
  context: ReportContext,
): Enclosure | undefined {
  // MusicXML allows one <notehead> on a note.
  const notehead = rest.child('notehead')
  if (!notehead) return undefined
  const enclosure = readParentheses(notehead, warnings, context)
  warnings.addWhole(
    'unrepresentable:notehead',
    'A rest drawn with a <notehead> cannot be expressed in MNX, whose rests have no notehead.',
    context,
    notehead,
  )
  return enclosure
}
