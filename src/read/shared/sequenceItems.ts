// What an item of a sequence holds, how long it lasts, and the same item with its
// events or notes changed.

import { fraction, multiplyFractions } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type {
  Event,
  GraceGroup,
  KitNote,
  Note,
  NoteValueQuantity,
  Sequence,
  SequenceItem,
  TieTarget,
} from '../../model/score.js'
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

type Change<T> = (item: T) => T

/** The sequences with each event changed, and each grace group before its events are. */
export function changeEvents(
  sequences: readonly Sequence[],
  event: Change<Event>,
  group: Change<GraceGroup> = (unchanged) => unchanged,
): Sequence[] {
  const change = (items: readonly SequenceItem[]): SequenceItem[] =>
    items.map((item) => {
      switch (item.kind) {
        case 'event':
          return event(item)
        case 'space':
          return item
        case 'tuplet':
          return { ...item, content: change(item.content) }
        case 'grace':
          return { ...group(item), content: item.content.map(event) }
        case 'multiNoteTremolo':
          return { ...item, content: item.content.map(event) }
      }
    })
  return sequences.map((sequence) =>
    sequence.fullMeasure ? sequence : { ...sequence, content: change(sequence.content) },
  )
}

/** The event with each of its notes changed, the pitched notes first. */
export function changeNotes(event: Event, change: <N extends Note | KitNote>(note: N) => N): Event {
  const { body } = event
  if (body.kind === 'rest') return event
  // A mapped tuple is an array to the compiler, so the first note is taken apart.
  const [first, ...others] = body.notes.map((note) => change(note))
  const [struck, ...strikes] = body.kitNotes.map((note) => change(note))
  if (struck) {
    const notes = first ? [first, ...others] : []
    return { ...event, body: { kind: 'notes', notes, kitNotes: [struck, ...strikes] } }
  }
  return first
    ? { ...event, body: { kind: 'notes', notes: [first, ...others], kitNotes: [] } }
    : event
}
