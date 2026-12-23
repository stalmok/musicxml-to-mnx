// What an item of a sequence holds, and how long it lasts.

import { fraction, multiplyFractions } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type { NoteValueQuantity, SequenceItem, TieTarget } from '../model/score.js'
import { lengthOf } from './duration.js'

export const lengthOfQuantity = ({ value, multiple }: NoteValueQuantity): Fraction =>
  multiplyFractions(lengthOf(value), fraction(multiple))

/** The time of the measure an item takes. A group of grace notes takes none. */
export function itemLength(item: SequenceItem): Fraction {
  switch (item.kind) {
    case 'event':
      return lengthOf(item.value)
    case 'space':
      return item.duration
    case 'grace':
      return fraction(0)
    case 'tuplet':
    case 'multiNoteTremolo':
      return lengthOfQuantity(item.outer)
  }
}

/** The notes an item holds, on pitches and on a kit. */
export function notesIn(item: SequenceItem): readonly TieTarget[] {
  if (item.kind === 'space') return []
  if (item.kind !== 'event') return item.content.flatMap(notesIn)
  return item.body.kind === 'rest' ? [] : [...item.body.notes, ...item.body.kitNotes]
}
