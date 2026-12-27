// What is read from a <note> once and shared by the modules that place it.

import type { Fraction } from '../../fraction.js'
import type { Enclosure, NoteValue } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import type { ElementReader } from '../shared/element.js'
import type { EventNotation } from '../notation/eventNotations.js'
import type { Chord } from './chordNotes.js'
import type { VoiceLine } from '../measure/voiceLine.js'

/** Every note but a grace note states how long it lasts. */
type NoteTiming =
  | { grace: XmlElement; duration: Fraction }
  | { grace: XmlElement; duration: undefined }
  | { grace: undefined; duration: Fraction }

/** What a <note> states that says whether it rests its voice's measure. */
export type RestNote = RestFields & NoteTiming

interface RestFields {
  element: ElementReader
  notations: readonly ElementReader[]
  rest: XmlElement | undefined
  /** The value the note states in <type>, where it states one. */
  written: NoteValue | undefined
  /** The line of its voice the note is written in. */
  voice: VoiceLine
}

/** What is read from a <note> once and shared by the paths that place it. */
export type NoteStatement = StatementFields & NoteTiming

interface StatementFields extends Omit<RestFields, 'voice'> {
  chord: Chord
  /** The voice the note names, where it names one. */
  namedVoice: string | undefined
  /** The notations the note writes on its event. */
  eventNotations: readonly EventNotation[]
  tieds: readonly XmlElement[]
  /** The <tuplet> markers in a block hidden with print-object="no". */
  hiddenTuplets: ReadonlySet<XmlElement>
  pitch: XmlElement | undefined
  unpitched: XmlElement | undefined
  staff: number | undefined
  staffPosition: number | undefined
  /** Whether the note is hidden with print-object="no". */
  hidden: boolean
  /**
   * Reports the note and its <notations> blocks hidden. Given `only`, just a
   * block holding the converted fermata is reported, naming it: nothing else
   * in the block is converted, so hiding it loses nothing.
   */
  reportHidden: (only?: 'fermata') => void
}

/** The same, once the note has the line of its voice it is written in. */
export type VoicedNote = NoteStatement &
  RestNote & {
    /** The pair a rest is drawn in. */
    restEnclosure: Enclosure | undefined
  }

/** A note that takes time, which a grace note does not. */
export type TimedNote = Extract<VoicedNote, { grace: undefined }>
