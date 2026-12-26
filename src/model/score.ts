// The score model: what the reader understood, in the shape the
// writer needs. That shape follows MNX's structure. MusicXML's encoding stops
// at the reader, and the MNX types start at the writer.
//
// Internal: not exported from the package, and scoped to conversion. It is not
// a general notation model.
//
// Two axes say what is still open, and each is read on its own.
//
// A `readonly` property is one nothing assigns after the object is made; a
// mutable one is something a later pass replaces. A `readonly T[]` is a list
// nothing changes; a plain `T[]` is one something still changes in place. So
// `readonly ties: readonly Tie[]` is settled, `ties: readonly Tie[]` is
// replaced whole, and `readonly ottavas: Ottava[]` is added to in place.
//
// Every field that is open either way says in its comment what fills it. Most
// are the passes that run once a whole part is read, because what they
// resolve is written between the notes and the document's order is not the
// music's.

import type { Fraction } from '../fraction.js'

export type Step = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G'

export type NoteValueBase =
  | 'maxima'
  | 'longa'
  | 'breve'
  | 'whole'
  | 'half'
  | 'quarter'
  | 'eighth'
  | '16th'
  | '32nd'
  | '64th'
  | '128th'
  | '256th'
  | '512th'
  | '1024th'

/** The clef signs that place a pitch on a line. */
export type PitchedClefSign = 'C' | 'F' | 'G'

/** P is the percussion clef, which places no pitch. */
export type ClefSign = PitchedClefSign | 'P'

export interface Pitch {
  readonly step: Step
  readonly octave: number
  /** Semitone alteration; 0 for an unaltered pitch. */
  readonly alter: number
}

export interface NoteValue {
  readonly base: NoteValueBase
  readonly dots: number
}

/** Which way a curve bends away from the notes it joins. */
export type CurveSide = 'up' | 'down'

/** How a slur or other line is drawn. */
export type LineType = 'dashed' | 'dotted' | 'solid' | 'wavy'

/**
 * A tie joining this note to a later one of the same pitch. Stated once, on
 * the note where it begins, as a reference to the note where it ends.
 */
export interface TargetTie {
  readonly kind: 'target'
  /** The note the tie ends on. */
  readonly target: string
  /** True where the tie ends in a different sequence's voice from the one it starts in. */
  readonly crossVoice: boolean
  /** True where the note is reached by a jump, as in a second ending. */
  readonly crossJump?: true
  /** True where the note is in the event that directly follows, in the same sequence's voice. */
  readonly nextNote?: true
  /** True where the tie runs over other notes of an arpeggio, to the chord they are all tied to. */
  readonly arpeggio?: true
  /** Which side the tie is drawn on, where the source states it. */
  readonly side?: CurveSide
}

/** A let-ring (l.v.) tie, which rings out with no ending note. */
export interface LetRingTie {
  readonly kind: 'letRing'
  /** Which side the tie is drawn on, where the source states it. */
  readonly side?: CurveSide
}

export type Tie = TargetTie | LetRingTie

/**
 * A syllable of a lyric under an event. The type says how the syllable joins
 * the word, and is left off where it stands alone. The verse line is the map
 * key, not a field: MNX keys an event's lyrics by line, so an event holds at
 * most one syllable per line.
 */
export interface Lyric {
  readonly text: string
  readonly type: 'start' | 'middle' | 'end' | undefined
  /** The melisma line after the syllable, where the source draws one. */
  readonly extender?: LyricExtender
}

/**
 * A melisma line after a syllable, sung across the events after it. The target
 * is the event the line runs under last, where the source says which.
 */
export interface LyricExtender {
  readonly target: string | undefined
}

/** A slur joining this event to a later one. */
export interface Slur {
  readonly target: string
  /**
   * The notes it joins, where the source writes it on a note that joins a
   * chord. A slur on the chord's own note is the whole chord's.
   */
  readonly startNote?: string
  readonly endNote?: string
  readonly side: CurveSide | undefined
  /** The side at the end, where the source states one differing from side. */
  readonly sideEnd?: CurveSide
  /** The line it is drawn with, where the source states one other than solid. */
  readonly lineType?: LineType
}

/** The pair drawn around an accidental, a note or a rest. */
export type Enclosure = 'parentheses' | 'brackets'

/**
 * Whether a note's accidental is drawn, and how it is enclosed. Set only on
 * the notes whose accidental the source draws.
 */
export interface AccidentalDisplay {
  readonly show: boolean
  readonly enclosure: Enclosure | undefined
  /** True where the accidental is forced, as a cautionary or editorial one is. */
  readonly force?: boolean
}

/**
 * What a tie is written on. A pitched note and a note struck on a percussion
 * kit both carry ties, and the resolver that pairs the two ends works on
 * either; what a tie pairs by differs, so the reader states that separately.
 */
export interface TieTarget {
  /** Unique in the document. Written out only where something refers to it. */
  readonly id: string
  /**
   * Added to as the note is read, and again by the tie resolver, which is
   * where the two ends of a tie across measures meet.
   */
  ties: readonly Tie[]
}

export interface Note extends TieTarget {
  readonly pitch: Pitch
  /**
   * The letters MNX moves the note by, after its part's transposition and any
   * flip of the key signature, to write it as the part did. Set only on a
   * note of a flipping part that keeps the spelling nearer the score's key.
   */
  readonly diatonicDelta?: number
  readonly accidentalDisplay: AccidentalDisplay | undefined
  /**
   * Set only where this note sits on a staff other than the event's, which is
   * a chord straddling the two hands of a piano part.
   */
  readonly staff: number | undefined
  /** Set only where the note is enclosed, or slides in or out. */
  readonly markings?: NoteMarkings
  /** Set only where the source names the notehead's shape. */
  readonly notehead?: Notehead
  /** Set only where the source states a string. */
  readonly tablature?: Tablature
}

export type NoteheadShape =
  | 'oval'
  | 'x'
  | 'diamond'
  | 'triangle'
  | 'triangleDown'
  | 'slash'
  | 'plus'
  | 'circleX'
  | 'circled'
  | 'slashed'
  | 'backSlashed'
  | 'square'
  | 'custom'

/**
 * How a notehead is drawn: a shape, and the SMuFL glyph where the source
 * names one. A custom shape is drawn only by its glyph.
 */
export type Notehead =
  | { readonly shape: Exclude<NoteheadShape, 'custom'>; readonly glyph?: string }
  | { readonly shape: 'custom'; readonly glyph: string }

/** A slide into a note from below (a scoop) or from above (a plop). */
export type SlideIn = 'scoop' | 'plop'

/** A slide out of a note downward (a falloff) or upward (a doit). */
export type SlideOut = 'falloff' | 'doit'

/** What a note carries on itself rather than on its event. */
export interface NoteMarkings {
  readonly enclosure?: Enclosure
  readonly slideIn?: SlideIn
  readonly slideOut?: SlideOut
}

/** Where a note is played on a string instrument. */
export interface Tablature {
  /** Counted from 1, the top string. */
  readonly string: number
  /** Counted from 0, the open string. Absent where the source states none. */
  readonly fret?: number
}

/**
 * One instrument of a percussion kit: what it is called, where its notes are
 * written on the staff, and what plays it.
 *
 * MusicXML states the staff height on every unpitched note and MNX states it
 * once on the component, so the reader gathers the components a part strikes
 * as it reads its notes.
 */
export interface KitComponent {
  readonly name: string | undefined
  /** Staff steps from the middle line; negative is below it. */
  readonly staffPosition: number
  /**
   * The instrument setup that plays it, as the key it is held under in the
   * score's sounds. Undefined where the part list states no instrument.
   */
  readonly sound: string | undefined
}

/** A note struck on one component of a percussion kit. */
export interface KitNote extends TieTarget {
  /** The component struck, as the key it is held under in the part's kit. */
  readonly component: string
  /**
   * Set only where this note sits on a staff other than the event's, which is
   * a chord straddling two staves of one part.
   */
  readonly staff: number | undefined
  /** Set only where the source names the notehead's shape. */
  readonly notehead?: Notehead
  readonly enclosure?: Enclosure
}

/** A mark that states nothing beyond which side of the notes it is drawn on. */
export interface Marking {
  /** Which side of the notes it is drawn on, where the source says. */
  readonly placement: 'above' | 'below' | undefined
}

/** A strong accent, which states which way its wedge points. */
export interface StrongAccentMarking extends Marking {
  readonly pointing: 'up' | 'down' | undefined
}

/** An up-bow or down-bow, which names the way the bow travels. */
export interface BowDirectionMarking extends Marking {
  readonly direction: 'up' | 'down'
}

export type BreathSymbol = 'comma' | 'tick' | 'upbow' | 'salzedo'

/** A breath mark, which names the glyph it is drawn with. */
export interface BreathMarking extends Marking {
  readonly symbol: BreathSymbol | undefined
}

/** A tremolo on one note, drawn as beams across its stem. */
export interface TremoloMarking extends Marking {
  /** How many beams it is drawn with. MNX states no tremolo without one. */
  readonly marks: number
}

export type CaesuraShape = 'normal' | 'thick' | 'short' | 'curved'

/** A caesura. MNX states no side for it, so it is not a Marking. */
export interface CaesuraMarking {
  /** How many strokes it is drawn with, where the source says one. */
  readonly marks: 1 | undefined
  readonly shape: CaesuraShape | undefined
}

/**
 * The marks written on an event: how it is attacked, and how long it is held.
 * Keyed by kind, as MNX keys them, so an event carries at most one of each.
 * The reader resolves a source that writes two of one kind, where it still has
 * the measure to report against. The kinds use the MNX spelling, so the writer
 * needs no second table.
 */
export interface Markings {
  readonly accent?: Marking
  readonly staccato?: Marking
  readonly staccatissimo?: Marking
  readonly tenuto?: Marking
  readonly spiccato?: Marking
  readonly stress?: Marking
  readonly unstress?: Marking
  readonly softAccent?: Marking
  readonly strongAccent?: StrongAccentMarking
  readonly bowDirection?: BowDirectionMarking
  readonly breath?: BreathMarking
  readonly tremolo?: TremoloMarking
  readonly caesura?: CaesuraMarking
}

export type MarkingKind = keyof Markings

/**
 * A pause held over an event. MusicXML names the shape as the element's text
 * and which way it faces as its type; MNX states both, plus how long the
 * pause runs, which MusicXML has no way to say.
 */
export type FermataSymbol =
  | 'normal'
  | 'angled'
  | 'square'
  | 'doubleAngled'
  | 'doubleSquare'
  | 'doubleDot'
  | 'halfCurve'
  | 'curlew'

export interface Fermata {
  readonly symbol: FermataSymbol | undefined
  /** Which way it faces, where the source says. */
  readonly pointing: 'up' | 'down' | undefined
  /** Which side of the notes it is drawn on, where the source says. */
  readonly placement: 'above' | 'below' | undefined
}

export interface Event {
  readonly kind: 'event'
  /** Unique in the document. Written out only where something refers to it. */
  readonly id: string
  /**
   * Set only where this event sits on a staff other than its voice's, which
   * is settled once the measure is whole and the voice's own staff is known.
   */
  staff: number | undefined
  readonly value: NoteValue
  /** Filled in by the slur resolver, because a slur pairs across measures. */
  slurs: readonly Slur[]
  /** What the event sings, by the verse line the source numbers it. */
  readonly lyrics: ReadonlyMap<string, Lyric>
  readonly stemDirection: 'up' | 'down' | undefined
  readonly markings: Markings
  readonly fermata: Fermata | undefined
  readonly body: EventRest | EventNotes
}

/** What a rest states beyond its value. */
export interface EventRest {
  readonly kind: 'rest'
  /**
   * Its height on the staff, in steps from the middle line, where the source
   * fixed it with <display-step>/<display-octave>. Undefined for a rest drawn
   * at its default height.
   */
  readonly staffPosition: number | undefined
  readonly enclosure?: Enclosure
}

/**
 * The notes an event sounds: pitches, notes struck on a percussion kit, or
 * both at once, which is a chord struck across a pitched staff and a kit.
 * More than one note makes it a chord, and each of those joins as the measure
 * walk reaches it.
 */
export type EventNotes =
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

/**
 * Time a voice passes over without sounding. MusicXML leaves such a gap
 * implicit, by moving its cursor; MNX has to state it, because a sequence
 * runs without interruption from wherever it starts.
 */
export interface Space {
  readonly kind: 'space'
  readonly duration: Fraction
}

/** A count of note values, as in "three eighths". */
export interface NoteValueQuantity {
  readonly value: NoteValue
  readonly multiple: number
}

/** Whether a tuplet's number or note value is drawn, and in what form. */
export type TupletDisplay = 'noNumber' | 'inner' | 'both'

/**
 * Notes played in the time of a different number of them. The events inside
 * keep the values they are written with; the ratio says how much time they
 * occupy.
 */
export interface Tuplet {
  readonly kind: 'tuplet'
  /**
   * What is played, for example three eighths. A bracket that states no ratio
   * of its own opens with the one its first note implies, and states what it
   * turned out to hold when it closes, so both counts are restated there.
   */
  inner: NoteValueQuantity
  /** The space they are played in, for example two eighths. */
  outer: NoteValueQuantity
  /** Added to as the bracket's notes are read, until it closes. */
  readonly content: SequenceItem[]
  /** Whether the bracket is drawn. Absent lets the renderer decide. */
  readonly bracket?: 'yes' | 'no'
  /** Whether the tuplet number is drawn. Absent lets the renderer decide. */
  readonly showNumber?: TupletDisplay
  /** Whether the tuplet note value is drawn. Absent lets the renderer decide. */
  readonly showValue?: TupletDisplay
  /** Which side of the notes it is drawn on. Absent lets the renderer decide. */
  readonly placement?: 'above' | 'below'
}

/**
 * Where a grace group takes its time from. MusicXML states an amount on each
 * grace note; MNX states a kind on the group, so which attribute the source
 * wrote is what carries over and how much it takes does not.
 */
export type GraceType = 'makeTime' | 'stealFollowing' | 'stealPrevious'

/**
 * Notes drawn small beside the note they ornament, taking none of the
 * measure's time. Most lead into the note that follows; one taking its time
 * from the note before is drawn after that note instead.
 */
export interface GraceGroup {
  readonly kind: 'grace'
  /** Grace notes join the group as the measure walk reaches them. */
  content: readonly Event[]
  /** True when the group is drawn with a slash through it, which the last
   * note to join can be the one to say. */
  slashed: boolean
  /** Where its time comes from, where the source says. */
  graceType: GraceType | undefined
  /**
   * The color every note of the group is drawn in, as six hex digits with no
   * alpha. Filled in once the whole part is read.
   */
  color?: string | undefined
}

/**
 * A tremolo written across two notes, played as a rapid alternation. Each
 * note is drawn with the value of the whole tremolo, and together they
 * occupy that value once.
 */
export interface MultiNoteTremolo {
  readonly kind: 'multiNoteTremolo'
  /** How many beams join the pair. */
  readonly marks: number
  /**
   * The time the tremolo occupies: one unit per event, so a pair of written
   * halves occupies two quarters.
   */
  readonly outer: NoteValueQuantity
  readonly content: readonly Event[]
}

export type SequenceItem = Event | Space | Tuplet | GraceGroup | MultiNoteTremolo

/**
 * A rest that fills its measure, whatever the time signature says that is.
 * It is a property of the sequence rather than an event in it, because that
 * is how MNX states it: the sequence holds no events.
 */
export interface FullMeasureRest {
  /** The value drawn, when the source says which one. */
  readonly visualDuration: NoteValue | undefined
  /** A pause held over the rest, which is where most fermatas are written. */
  readonly fermata: Fermata | undefined
  /** Its height on the staff, in steps from the middle line, where fixed. */
  readonly staffPosition: number | undefined
  readonly enclosure?: Enclosure
}

interface SequenceBase {
  /**
   * The voice as the source named it, where it named one. A line laid over
   * its voice takes a name built from the voice's, such as "1.2".
   */
  readonly voice: string | undefined
  /** The staff this voice sits on, where the part has more than one. */
  readonly staff: number | undefined
}

export interface ContentSequence extends SequenceBase {
  readonly content: readonly SequenceItem[]
  readonly fullMeasure: undefined
}

/** A sequence that is a full-measure rest, and so holds no events. */
export interface RestSequence extends SequenceBase {
  // Empty by its length rather than as readonly [], so a method called on any
  // sequence's content keeps one signature.
  readonly content: readonly SequenceItem[] & { readonly length: 0 }
  readonly fullMeasure: FullMeasureRest
}

export type Sequence = ContentSequence | RestSequence

export interface Clef {
  readonly sign: ClefSign
  /** Staff steps from the middle line; negative is below it. */
  readonly staffPosition: number
  /** Which staff of the part, where it has more than one. */
  readonly staff: number | undefined
  /** Where in the measure it is drawn: zero unless the clef changes partway. */
  readonly position: Fraction
  /** Which note at the position it is on, where grace notes stand there. See SpanStop. */
  graceIndex?: number
  /**
   * Octaves the clef is transposed for drawing, as a treble-8 clef sits an
   * octave below a plain treble, and whether the 8 or 15 is drawn. Undefined
   * where the clef is untransposed.
   */
  readonly octave: ClefOctave | undefined
  /** True where the clef is not drawn, and takes no space. */
  readonly hide: boolean
  /** The color it is drawn in, as six lower-case hex digits with no alpha. */
  readonly color?: string
}

export interface ClefOctave {
  readonly amount: OttavaAmount
  readonly shown: boolean
}

/**
 * How a staff is drawn from a point in a measure on. MNX holds a config in
 * force until a later measure states another for the same staff, so one is
 * carried only where the count changes.
 */
export interface StaffConfig {
  /** How many lines the staff is drawn with. Five is what MNX draws anyway. */
  readonly lines: number
  /** Which staff of the part, where it has more than one. */
  readonly staff: number | undefined
  /** Where in the measure it takes effect: zero unless it changes partway. */
  readonly position: Fraction
  /** Which note at the position it is on, where grace notes stand there. See SpanStop. */
  graceIndex?: number
}

/**
 * How the strings of a part are tuned from a point in a measure on. MNX holds
 * a config in force until another replaces it, so one is carried only where
 * the tuning changes.
 */
export interface StringConfig {
  /** The pitch each open string sounds, from the top string down. */
  readonly strings: readonly [Pitch, ...Pitch[]]
  readonly position: Fraction
}

/**
 * A beam over several events, with the secondary beams nested inside it. A
 * beam of one event is a hook, and says which way it points.
 */
export interface Beam {
  readonly events: readonly string[]
  readonly beams: readonly Beam[]
  readonly direction: 'left' | 'right' | undefined
}

// The letters an accent dynamic wraps around its value: the s of sfz or the
// r of rfz before it, the z after it, or explicitly none, which is not the
// same as unstated.
export type AccentPrefix = 's' | 'r' | ''
export type AccentSuffix = 'z' | ''

/** MNX's plain dynamic marks, from softest to loudest. */
export type DynamicValue =
  | 'pppppp'
  | 'ppppp'
  | 'pppp'
  | 'ppp'
  | 'pp'
  | 'p'
  | 'mp'
  | 'mf'
  | 'f'
  | 'ff'
  | 'fff'
  | 'ffff'
  | 'fffff'
  | 'ffffff'
  | 'n'

/** Which way a hairpin opens. */
export type WedgeType = 'increasing' | 'decreasing'

/**
 * A point in the score, which is what a hairpin's or an octave shift's end
 * and a change of instrument state: a measure's place in the score and a point in it. Grace notes take
 * none of the measure's time, so a point they sit at needs a grace index to
 * say which of them the span ends on: the note they ornament is 0 and the
 * rightmost grace note is 1. Unset where the point has no grace notes, which
 * reads as before all of them.
 */
export interface SpanStop {
  readonly measure: number
  readonly position: Fraction
  readonly graceIndex?: number
}

/** What every dynamic mark states, whatever its kind. */
interface DynamicBase {
  readonly position: Fraction
  /** The wording drawn before the mark, as in the "più" of "più f", which is
   * read before the mark it belongs to. */
  readonly prefix?: string
  /**
   * The wording drawn after the mark, as in the "sub." of "p sub.", which the
   * direction reader adds once it reaches the words. Wording written at a
   * hairpin's closing edge is added by the spanner resolver instead, which is
   * where the two ends meet.
   */
  suffix?: string
  /** Which staff it belongs under, where the part has more than one. */
  readonly staff: number | undefined
  /** Which side of the staff it is drawn on, where the source states it. */
  readonly placement?: 'above' | 'below'
  /**
   * The voice it is for, where two voices each state a mark of the same kind
   * at the same point on one staff. Absent means every voice.
   */
  voice?: string
  /** Which note at the position it is on, where grace notes stand there. See SpanStop. */
  graceIndex?: number
}

/** A dynamic that states a level from here on, such as f. */
export interface ImmediateDynamic extends DynamicBase {
  readonly kind: 'immediate'
  readonly value: DynamicValue
  /** The SMuFL glyphs the mark is drawn with, where the source names them. */
  readonly glyphs?: readonly string[]
}

/**
 * A hairpin, which opens one way or the other and runs from here to a point
 * that may be several measures away.
 */
export interface GradualDynamic extends DynamicBase {
  readonly kind: 'gradual'
  readonly wedge: WedgeType
  /** The level the hairpin starts from, where the source states one. */
  readonly value?: DynamicValue
  /** Where the hairpin stops. */
  readonly end: SpanStop
  /** The staff the hairpin stops on, where that is not the one it starts on. */
  readonly staffEnd?: number
}

/**
 * An accent, such as a sforzando. Its spelling is the plain `value` for the
 * attack level, with the accent's letters around it, and a two-stage accent
 * like fp adds the level it settles to as the residual. The glyphs are the
 * combined glyph it is drawn as, where the source gives one.
 */
export interface AccentDynamic extends DynamicBase {
  readonly kind: 'accent'
  readonly value: DynamicValue
  readonly residualValue: DynamicValue | undefined
  readonly accentPrefix: AccentPrefix
  readonly accentSuffix: AccentSuffix
  readonly glyphs: readonly string[]
}

/** Which way a level stated against the one before it moves. */
export type RelativeDynamicValue = 'louder' | 'softer'

/**
 * A level stated against the one before it, such as più f. The words are
 * still drawn, as the prefix.
 */
export interface RelativeDynamic extends DynamicBase {
  readonly kind: 'relative'
  readonly relativeValue: RelativeDynamicValue
  /** The level it arrives at: the "f" of "più f". */
  readonly value: DynamicValue
  /** The SMuFL glyphs the level is drawn with, where the source names them. */
  readonly glyphs?: readonly string[]
}

export type Dynamic = ImmediateDynamic | GradualDynamic | AccentDynamic | RelativeDynamic

/**
 * A chord rolled, or bracketed as struck together. MNX states either on the
 * measure rather than on the event, spanning the notes it runs between,
 * because it is drawn as a line beside them rather than as a mark on any one
 * of them.
 */
interface ArpeggioBase {
  readonly position: Fraction
  /**
   * The ids of the notes it runs between. MNX names the first-played note
   * first, so a roll going downwards runs from the highest to the lowest.
   */
  readonly span: { readonly start: string; readonly end: string }
}

export interface RolledArpeggio extends ArpeggioBase {
  readonly kind: 'rolled'
  /** Which way it is rolled. MusicXML's default is upwards. */
  readonly direction: 'up' | 'down'
  /** Whether an arrowhead is drawn, which is what a stated direction means. */
  readonly arrow: boolean
}

/** A bracket saying the notes are struck together, rather than a roll. */
export interface StruckArpeggio extends ArpeggioBase {
  readonly kind: 'struck'
}

export type Arpeggio = RolledArpeggio | StruckArpeggio

/**
 * An octave shift: a stretch of music drawn an octave or more away from where
 * it sounds, to keep it off the ledger lines. Positive means the notes are
 * written lower than they sound, which is 8va.
 *
 * Both formats state the sounding pitch on the notes themselves, so this
 * changes nothing about them; it says only how they are drawn.
 */
export type OttavaAmount = 1 | 2 | 3 | -1 | -2 | -3

export interface Ottava {
  readonly position: Fraction
  /** Which note at the position it starts on, where grace notes stand there. See SpanStop. */
  readonly graceIndex?: number
  /** Where the shift stops. */
  readonly end: SpanStop
  readonly value: OttavaAmount
  /** Which staff it applies to, where the part has more than one. */
  readonly staff: number | undefined
  /** Which side of the staff it is drawn on, where the source states it. */
  readonly placement?: 'above' | 'below'
  /**
   * The voice it moves, where the source narrows it to one. Absent means every
   * voice. Settled once the part is read.
   */
  voice?: string
}

/** A symbol drawn among the words of a text, by its SMuFL glyph name. */
export interface GlyphChunk {
  readonly glyph: string
}

export type TextChunk = string | GlyphChunk

/** Text drawn at a point in a measure, such as a tempo or expression marking. */
export interface MeasureText {
  readonly position: Fraction
  /** The pieces drawn one after another, as the source splits them. */
  readonly chunks: readonly [TextChunk, ...TextChunk[]]
  /** Set only on text the source writes as dynamic wording. */
  readonly type?: 'expression'
  /** Which staff it belongs to, where the part has more than one. */
  readonly staff: number | undefined
  /** Which side of the staff it is drawn on, where the source states it. */
  readonly placement?: 'above' | 'below'
  /**
   * The voice it is for, where two voices each state a mark of the same kind
   * at the same point on one staff. Absent means every voice.
   */
  voice?: string
  /** Which note at the position it is on, where grace notes stand there. See SpanStop. */
  graceIndex?: number
}

export interface Measure {
  readonly clefs: readonly Clef[]
  /** The staves this measure starts drawing with a line count of their own. */
  readonly staffConfigs: readonly StaffConfig[]
  /** The string tunings the part changes to in this measure. */
  readonly stringConfigs: readonly StringConfig[]
  /** Stated over the measure rather than on the notes, as MNX has it. */
  readonly beams: readonly Beam[]
  /**
   * The hairpins are added once the whole part is read, because a hairpin
   * spans measures.
   */
  readonly dynamics: Dynamic[]
  readonly arpeggios: readonly Arpeggio[]
  /** Filled in once the whole part is read, because a shift spans measures. */
  readonly ottavas: Ottava[]
  /**
   * Once the whole part is read, a text, dynamic or shift stated twice at
   * one place is written once.
   */
  readonly texts: MeasureText[]
  /**
   * A simile sign starting here: repeat the previous this-many measures.
   * A sign spanning several measures sits only on the first of them. Filled
   * in once the whole part is read, because the sign runs measure to measure.
   */
  measureRepeat: number | undefined
  readonly sequences: readonly Sequence[]
}

/**
 * A part's instrument transposition, as MNX states it: the interval that
 * turns a sounding pitch into the written one. A B-flat clarinet, written a
 * major second above what it sounds, is `{ staffDistance: 1, halfSteps: 2 }`.
 * MusicXML's <transpose> states the same interval the other way round.
 */
export interface TranspositionInterval {
  /** Staff steps from the sounding pitch to the written one. */
  readonly staffDistance: number
  /** Half steps from the sounding pitch to the written one. */
  readonly halfSteps: number
}

export interface Transposition extends TranspositionInterval {
  /**
   * The number of fifths at which the part writes the enharmonic signature
   * rather than the one its transposition asks for, to avoid more than seven
   * sharps or flats. Undefined for a part that flips nowhere, which is what
   * an absent point means in MNX.
   */
  readonly keyFifthsFlipAt: number | undefined
}

export interface Part {
  readonly id: string
  readonly name: string | undefined
  /** The abbreviated name drawn on systems after the first. Undefined where
   * the source gives none, gives an empty one, or hides it. */
  readonly shortName: string | undefined
  /** The most staves the part is written on. One unless the source says. */
  readonly staves: number
  /**
   * The percussion instruments the part is struck on, keyed by what its kit
   * notes name. Empty for a part that strikes none.
   */
  readonly kit: ReadonlyMap<string, KitComponent>
  /**
   * The instrument's transposition, where the part is written for one that
   * reads at a pitch other than it sounds. Undefined for a part at concert
   * pitch, which is what an absent <transpose> means.
   */
  readonly transposition: Transposition | undefined
  readonly measures: readonly Measure[]
}

/**
 * One item of the score's instrument grouping: a group drawn with a bracket
 * or brace around its members, or a part standing on its own. The grouping is
 * a tree, in score order.
 */
export type GroupingItem =
  ({ readonly kind: 'group' } & PartGroup) | { readonly kind: 'part'; readonly part: string }

export interface PartGroup {
  /** Undefined where the source's symbol kind has no MNX spelling. */
  readonly symbol: 'bracket' | 'square' | 'brace' | 'noSymbol' | undefined
  /** The name drawn beside the group, where the source gives one. */
  readonly label: string | undefined
  /** How barlines run through the group, where the source says. */
  readonly barlineStyle: 'unified' | 'individual' | 'mensurstrich' | undefined
  readonly content: readonly GroupingItem[]
}

export interface Key {
  readonly fifths: number
  /** The color it is drawn in, as six hex digits with no alpha. */
  readonly color?: string
}

/**
 * A time signature's lower number names a note value, so only a power of two
 * can appear there. Narrow, so the reader validates it and the writer emits it
 * without a cast.
 */
export type TimeUnit = 1 | 2 | 4 | 8 | 16 | 32 | 64 | 128

export interface TimeSignature {
  readonly count: number
  readonly unit: TimeUnit
  /**
   * The C or cut-C glyph the signature is drawn with, in place of its numbers.
   * Undefined where it is drawn as numbers.
   */
  readonly display: 'common' | 'cut' | undefined
  /** Whether the source hides it. MNX draws it all the same. */
  readonly hidden?: true
}

/** A tempo mark: this many of the given note value per minute. */
export interface Tempo {
  readonly position: Fraction
  /** Which note at the position it is on, where grace notes stand there. See SpanStop. */
  graceIndex?: number
  readonly value: NoteValue
  readonly bpm: number
}

/** The line closing a measure, as MNX names the result rather than the strokes. */
export type BarlineType =
  | 'regular'
  | 'dotted'
  | 'dashed'
  | 'heavy'
  | 'double'
  | 'final'
  | 'heavyLight'
  | 'heavyHeavy'
  | 'tick'
  | 'short'
  | 'noBarline'

/** A repeat sign closing a measure, and how many times the passage is played. */
export interface RepeatEnd {
  readonly times: number | undefined
}

/**
 * A first or second time bracket. MusicXML marks where one starts and where it
 * stops; MNX states it on the measure where it starts, as how many measures it
 * covers.
 */
export interface Ending {
  /** Measures covered, counted inclusively, so one measure is a duration of 1. */
  readonly duration: number
  /** The times it covers, as written over the bracket. */
  readonly numbers: readonly number[]
  /** True where the bracket has no closing hook, as a final ending has none. */
  readonly open: boolean
  /** The color it is drawn in, as six hex digits with no alpha. */
  readonly color?: string
}

/**
 * Attributes that apply to a measure across every part. There is one of these
 * per measure in the score, whether or not it declares anything: this list is
 * the score's measure list, and each part's measures line up with it by
 * position.
 */
export interface GlobalMeasure {
  readonly key: Key | undefined
  readonly time: TimeSignature | undefined
  readonly tempos: readonly Tempo[]
  /** Only when the score numbers the measure differently from its position. */
  readonly number: number | undefined
  /** The line that closes the measure, where the source draws other than a plain one. */
  readonly barline: BarlineType | undefined
  readonly repeatStart: boolean
  readonly repeatEnd: RepeatEnd | undefined
  /**
   * Filled in once the whole part is read, because the bracket is written as
   * a start in one measure and a stop in another.
   */
  readonly ending: Ending | undefined
  /** A pause written over the barline rather than over a note. */
  readonly fermata: Fermata | undefined
  /** The segno sign, where the measure carries one. MNX draws one per measure. */
  readonly segno: Segno | undefined
  /** The coda sign, where a to-coda jump goes. MNX draws one per measure. */
  readonly coda: Coda | undefined
  /** A Fine, where a D.S. or D.C. repeat stops. One per measure. */
  readonly fine: Fine | undefined
  /** A jump such as D.S., taken once the measure is played. One per measure. */
  readonly jump: Jump | undefined
  /**
   * A multi-measure rest starting at this measure, as how many measures it
   * spans, counting this one. The spanned measures stay ordinary measures.
   */
  readonly multimeasureRest: number | undefined
  /** A new system starts at this measure. */
  readonly systemBreak: boolean
  /** A new page starts at this measure, and a new system with it. */
  readonly pageBreak: boolean
}

/** A segno sign, the point a D.S. jumps back to. */
export interface Segno {
  /** Where in the measure it is drawn, counting from the start. */
  readonly location: Fraction
  /** A specific SMuFL glyph, where the source names one. */
  readonly glyph: string | undefined
  /**
   * The color it is drawn in, as six hex digits with no alpha and in the
   * source's letter case, where the source states one.
   */
  readonly color: string | undefined
}

/** A coda sign, the point a to-coda jump goes on to. */
export interface Coda {
  /** Where in the measure it is drawn, counting from the start. */
  readonly location: Fraction
  /** A specific SMuFL glyph, where the source names one. */
  readonly glyph: string | undefined
  /**
   * The color it is drawn in, as six hex digits with no alpha and in the
   * source's letter case, where the source states one.
   */
  readonly color: string | undefined
}

/** A Fine, where a D.S. or D.C. repeat stops. */
export interface Fine {
  /** Where in the measure it is taken, counting from the start. */
  readonly location: Fraction
  /** The color it is drawn in, as six hex digits with no alpha. */
  readonly color?: string
}

/**
 * A D.C. or D.S., plain, al Fine or al Coda, or the to-coda jump an al Coda
 * goes on from.
 */
export type JumpType = 'dc' | 'dcAlCoda' | 'dcAlFine' | 'dsAlCoda' | 'dsAlFine' | 'segno' | 'toCoda'

/** A jump such as D.S., taken once the measure is played. */
export interface Jump {
  /** Where in the measure it is taken, counting from the start. */
  readonly location: Fraction
  readonly type: JumpType
}

/** An instrument the part list sets up, as its drawn name and what sounds it. */
export interface InstrumentSound {
  readonly name: string | undefined
  /**
   * The MIDI pitch that sounds it, where the part list states one. MNX's
   * sound states a midiNumber, which its docs define as the pitch backing a
   * percussion kit, so this is MusicXML's <midi-unpitched> and nothing else.
   */
  readonly midiNumber: number | undefined
}

/**
 * A player who changes instrument. Each instrument is a part, and one part
 * plays at a time.
 */
export interface Performer {
  readonly name: string | undefined
  readonly shortName: string | undefined
  /** The ids of the parts. The first part's staves draw every part. */
  readonly parts: readonly [string, string, ...string[]]
  /**
   * The part played from each of these points on. The first is the first part,
   * from the start of the score.
   */
  readonly instrumentChanges: readonly [InstrumentChange, InstrumentChange, ...InstrumentChange[]]
}

export interface InstrumentChange {
  readonly part: string
  readonly at: SpanStop
}

/** A staff of a part that a system does not draw. */
export interface HiddenStaff {
  readonly part: string
  /** The staff, counted from 1. */
  readonly staff: number
}

/** What holds for every lyric of one verse line. */
export interface LyricLineMetadata {
  readonly label?: string
  /** The language the line is sung in, as a language code. */
  readonly lang?: string
}

export interface Score {
  readonly globalMeasures: readonly GlobalMeasure[]
  readonly parts: readonly Part[]
  /** The players who change between two or more of the parts. Absent where there are none. */
  readonly performers?: readonly Performer[]
  /**
   * The instrument grouping the part list draws, empty where it draws none.
   * Ungrouped parts appear as bare items, so a non-empty grouping holds, in
   * order, every listed part the score writes, then each part the list never
   * mentions. Of a performer's parts it holds the first.
   */
  readonly grouping: readonly GroupingItem[]
  /**
   * The instrument setup the part list states, keyed by the source's
   * instrument id. An id MNX cannot state, or one shaped like an id the
   * converter generates, is renamed. Empty where the part list states none.
   */
  readonly sounds: ReadonlyMap<string, InstrumentSound>
  /** Every verse line an event sings, sorted by verse number. */
  readonly lyricLines: readonly string[]
  /** What the source states about those lines, for the lines it does so for. */
  readonly lyricLineMetadata?: ReadonlyMap<string, LyricLineMetadata>
  /**
   * The staves left out of a system, keyed by the measure the system starts at,
   * counted from zero. A system draws one staff at least.
   */
  readonly hiddenStaves?: ReadonlyMap<number, readonly HiddenStaff[]>
  /**
   * What labels the staves of a part in place of its name, keyed by the measure
   * the system starts at and then by the part's id. An empty label draws
   * nothing. It holds for that one system.
   */
  readonly staffLabels?: ReadonlyMap<number, ReadonlyMap<string, string>>
  /** The SMuFL font the score is engraved in, where the source names one. */
  readonly musicFont?: string
  /**
   * True where the source declared that the beams it writes are the whole of
   * them, which holds even where it writes none: a score can beam nothing on
   * purpose. Absent where the source declared nothing.
   */
  readonly declaresBeams?: boolean
  /**
   * True where the source declared that the accidentals it draws are the
   * whole of them, on the same terms as the beams.
   */
  readonly declaresAccidentals?: boolean
  /**
   * True where the lyrics state every melisma line they draw, so a renderer
   * draws none of its own. Absent in a score with no lyrics.
   */
  readonly statesAllLyricExtenders?: boolean
  /** True where the source draws its transposing parts at concert pitch. */
  readonly concertPitch?: boolean
}
