// The model's shapes while the reader still fills them in. Each has the fields of
// its model type, and only those that a later step sets can change. The lists of the
// model hold them as the finished type, so only the step that keeps the reader type
// can change them.

import type {
  Event,
  EventRest,
  GraceGroup,
  GraceType,
  KitNote,
  Lyric,
  Note,
  NoteValue,
  NoteValueQuantity,
  SequenceItem,
  Space,
  Tuplet,
} from '../model/score.js'

/** An event until its measure is whole. */
export interface ReadEvent extends Omit<Event, 'staff' | 'value' | 'lyrics' | 'body'> {
  /** Set where the event is on another staff than its voice, once that staff is known. */
  staff: number | undefined
  /** Halved where the two-note tremolo it is in turns out to have one end. */
  value: NoteValue
  /** Each note of a chord adds the lyrics it sings. */
  lyrics: ReadonlyMap<string, Lyric>
  readonly body: EventRest | ReadEventNotes
}

/** The notes of an event until its measure is whole. Each note that joins the chord is added. */
export type ReadEventNotes =
  | {
      readonly kind: 'notes'
      notes: readonly [Note, ...Note[]]
      kitNotes: readonly KitNote[]
    }
  | {
      readonly kind: 'notes'
      notes: readonly Note[]
      kitNotes: readonly [KitNote, ...KitNote[]]
    }

/** A skip in a tuplet until the tuplet is settled, which can change the length written. */
export interface ReadSpace extends Omit<Space, 'duration'> {
  duration: Space['duration']
}

/** A tuplet until its measure is whole. */
export interface ReadTuplet extends Omit<Tuplet, 'inner' | 'outer' | 'content'> {
  // A bracket opens with the ratio its first note implies or its marker states, and
  // is settled on what it turns out to hold.
  inner: NoteValueQuantity
  outer: NoteValueQuantity
  /** Added to as the notes are read, and replaced where brackets change places. */
  content: SequenceItem[]
}

/** A grace group until the note it ornaments is read. Each grace note that joins changes it. */
export interface ReadGraceGroup extends Omit<GraceGroup, 'content' | 'slashed' | 'graceType'> {
  content: readonly Event[]
  /** The last note to join can be the one with the slash. */
  slashed: boolean
  graceType: GraceType | undefined
}
