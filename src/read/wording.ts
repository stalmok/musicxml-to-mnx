// Dynamic wording: text such as "cresc." or "poco" written beside a dynamic
// mark. MNX states it as the prefix or suffix of the mark, or as expression
// text where it qualifies none.

import type { MeasureText } from '../model/score.js'
import type { XmlElement } from '../xml/parse.js'
import { text } from '../xml/tree.js'
import { reportAt } from './collector.js'
import type { WarningCollector, WrittenAt } from './collector.js'

/** Where a direction draws its text, and the voice it names. */
export type TextPlace = Pick<
  MeasureText,
  'position' | 'staff' | 'placement' | 'voice' | 'graceIndex'
>

/** Dynamic wording, and where it is written so a report can point at it. */
export interface Wording {
  text: string
  /** Where it is drawn if it qualifies no mark. */
  place: TextPlace
  where: WrittenAt
}

/** The letters dynamic marks are spelled with. */
const DYNAMIC_LETTERS = /^[fmnprsz]+$/

/**
 * The text that draws wording qualifying no mark. Letters that spell a dynamic
 * the converter reads as no mark are reported, because text states no level.
 */
export function loneWording(
  { text, place, where }: Wording,
  warnings: WarningCollector,
): MeasureText {
  if (DYNAMIC_LETTERS.test(text)) {
    reportAt(
      where,
      'unsupported:element',
      `A dynamic of "${text}" is not converted yet. Its letters are written as text, which ` +
        'states no level.',
      warnings,
    )
  }
  return { ...place, chunks: [text], type: 'expression' }
}

/**
 * The wording seen so far with no mark yet to qualify. A source writes "più
 * f" as the text and the mark side by side, sometimes in sibling <dynamics>
 * blocks or beside the <wedge> the words qualify, so the text is held for
 * the whole <direction-type> until the mark it opens arrives and becomes
 * that mark's prefix. Anything still held once the marks run out closes the
 * last one instead, as its suffix, or is written as text where no mark takes it.
 * The element of each piece is held with it, so a report points at the
 * wording.
 *
 * Pieces are held as written and trimmed only once joined, so that the
 * source's own spacing decides where the words run together: "sempre " and
 * "più " make "sempre più", while "s" and "morz." make "smorz.".
 */
export class PendingWording {
  #pieces: XmlElement[] = []

  push(piece: XmlElement): void {
    this.#pieces.push(piece)
  }

  take(): { text: string; element: XmlElement } | undefined {
    const first = this.#pieces[0]
    if (first === undefined) return undefined
    const held = {
      text: this.#pieces
        .map((piece) => text(piece))
        .join('')
        .trim(),
      element: first,
    }
    this.#pieces = []
    return held
  }
}
