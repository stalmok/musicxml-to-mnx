// The MNX wire format, hand-written against the vendored schema
// (schema/mnx-schema.json), which is the authority. The test suite validates
// every emitted document against it.
//
// Each type names every property its schema definition states, except a few
// that tests/schema-conformance.test.ts lists with the reason, and the _c and
// _x every object may take. MNXDocument states this too, because a file
// comment does not reach the emitted declarations.
//
// Every name has the MNX prefix. The package exports them all, and plain names
// such as `Step` or `ClefSign` would clash with a consumer's own.

export type MNXNoteValueBase =
  | 'duplexMaxima'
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
  | '2048th'
  | '4096th'

export type MNXStep = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G'

/** P is the percussion clef. */
export type MNXClefSign = 'C' | 'F' | 'G' | 'P'

/** The denominator of a time signature: a power of two up to 128. */
export type MNXTimeSignatureUnit = 1 | 2 | 4 | 8 | 16 | 32 | 64 | 128

export interface MNXPitch {
  step: MNXStep
  octave: number
  alter?: number
}

/** Which way a curve bends away from the notes it joins. */
export type MNXCurveSide = 'up' | 'down' | 'auto'

/** How a syllable joins the word it is part of. */
export type MNXLyricLineType = 'start' | 'middle' | 'end' | 'whole'

export interface MNXLyricLine {
  text: string
  type?: MNXLyricLineType
  extender?: MNXLyricLineExtender
}

/** The line after a syllable sung across later events. */
export interface MNXLyricLineExtender {
  /** False states that the syllable draws no line. Absent means true. */
  show?: boolean
  /** The id of the last event the line runs under. */
  target?: string
}

/** The lyric under an event, its verses keyed by line. */
export interface MNXLyrics {
  /** Optional, as the schema has it, though the writer always states it. */
  lines?: Record<string, MNXLyricLine>
}

/** How a tie's target relates to the note it starts from. MNX leaves the
 * meaning of an absent type undefined. */
export type MNXTieTargetType = 'nextNote' | 'crossVoice' | 'arpeggio' | 'crossJump'

export interface MNXTie {
  /** Absent for a let-ring tie, which rings out with no ending note. */
  target?: string
  targetType?: MNXTieTargetType
  /** True for a let-ring (l.v.) tie. */
  lv?: boolean
  side?: MNXCurveSide
}

export interface MNXSlur {
  target: string
  /** The note of the event it starts from, and the one it ends on. */
  startNote?: string
  endNote?: string
  side?: MNXCurveSide
  /** The side at the end of an S-shaped slur that bends the other way. */
  sideEnd?: MNXCurveSide
  lineType?: MNXLineType
}

/** How a slur or other line is drawn. */
export type MNXLineType = 'dashed' | 'dotted' | 'solid' | 'wavy'

export type MNXBracketEnclosureSymbol = 'parentheses' | 'brackets'

/** A pair of parentheses or square brackets around an accidental, note or rest. */
export interface MNXBracketEnclosure {
  symbol: MNXBracketEnclosureSymbol
}

export interface MNXAccidentalDisplay {
  show: boolean
  enclosure?: MNXBracketEnclosure
  /** True where the accidental is forced, as a cautionary or editorial one is. */
  force?: boolean
}

/**
 * The letters to move a note by after its part's transposition and key flip,
 * to reach the spelling the part writes.
 */
export interface MNXWritten {
  diatonicDelta?: number
}

export interface MNXNote {
  /** Present only where something refers to this note. */
  id?: string
  pitch: MNXPitch
  ties?: MNXTie[]
  accidentalDisplay?: MNXAccidentalDisplay
  /** How the note is written in a transposed part, where that is not the default. */
  written?: MNXWritten
  /**
   * Present only where this note sits on a staff other than the event's, as a
   * note of a chord that straddles the two hands of a piano part does.
   */
  staff?: number
  markings?: MNXNoteMarkings
  notehead?: MNXNotehead
  tab?: MNXNoteTablature
}

/** Where a note is played on a string instrument. */
export interface MNXNoteTablature {
  /** Counted from 1, the top string, which is normally the highest-pitched. */
  string: number
  /** Absent means the fret follows from the string, the pitch and the string config. */
  fret?: number
}

export type MNXNoteheadShape =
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

/** How a notehead is drawn. It does not change the note's pitch or duration. */
export interface MNXNotehead {
  shape: MNXNoteheadShape
  /** The SMuFL glyph to draw. Required where the shape is custom. */
  glyph?: string
}

/** What is drawn on or around one note. A slide has no note at its other end. */
export interface MNXNoteMarkings {
  enclosure?: MNXBracketEnclosure
  slideIn?: MNXSlideIntoNote
  slideOut?: MNXSlideOutOfNote
}

export type MNXSlideIntoNoteType = 'scoop' | 'plop'

export interface MNXSlideIntoNote {
  type: MNXSlideIntoNoteType
}

export type MNXSlideOutOfNoteType = 'falloff' | 'doit'

export interface MNXSlideOutOfNote {
  type: MNXSlideOutOfNoteType
}

export interface MNXNoteValue {
  base: MNXNoteValueBase
  dots?: number
}

/** Which side of the notes a mark is drawn on. */
export type MNXPlacement = 'above' | 'below' | 'auto'

/**
 * The same, for a mark that can also sit between two staves of one part, as a
 * piano dynamic written between the hands does.
 */
export type MNXMultiStaffPlacement = MNXPlacement | 'between'

/** A mark written on an event, such as a staccato dot or an accent. */
export interface MNXMarking {
  placement?: MNXPlacement
}

export interface MNXStrongAccent extends MNXMarking {
  pointing?: 'up' | 'down' | 'auto'
}

/** An up-bow or down-bow, which names the way the bow travels. */
export interface MNXBowDirection extends MNXMarking {
  direction: 'up' | 'down'
}

export type MNXBreathMarkSymbol = 'comma' | 'tick' | 'upbow' | 'salzedo' | 'auto'

export interface MNXBreathMark extends MNXMarking {
  /** The glyph it is drawn with, such as a comma or a tick. */
  symbol?: MNXBreathMarkSymbol
}

/** The marks on an event, keyed by name, so at most one of each. */
export interface MNXEventMarkings {
  accent?: MNXMarking
  staccato?: MNXMarking
  staccatissimo?: MNXMarking
  tenuto?: MNXMarking
  spiccato?: MNXMarking
  stress?: MNXMarking
  unstress?: MNXMarking
  softAccent?: MNXMarking
  strongAccent?: MNXStrongAccent
  bowDirection?: MNXBowDirection
  breath?: MNXBreathMark
  tremolo?: MNXSingleNoteTremolo
  caesura?: MNXCaesura
}

export type MNXCaesuraShape = 'normal' | 'thick' | 'short' | 'curved'

/** A break in the sound, drawn as strokes. It states no side. */
export interface MNXCaesura {
  /** How many strokes it is drawn with, 1 or 2. Absent means 2. */
  marks?: number
  /** Absent means normal. */
  shape?: MNXCaesuraShape
}

/** A tremolo on one note, drawn as beams across its stem. */
export interface MNXSingleNoteTremolo {
  /** How many beams the tremolo is drawn with. */
  marks: number
  placement?: MNXPlacement
}

export type MNXFermataSymbol =
  | 'normal'
  | 'angled'
  | 'square'
  | 'doubleAngled'
  | 'doubleSquare'
  | 'doubleDot'
  | 'halfCurve'
  | 'curlew'

/** How long a fermata holds, where a document says. */
export type MNXFermataDuration =
  'auto' | 'none' | 'veryLong' | 'long' | 'normal' | 'short' | 'veryShort'

export interface MNXFermata {
  symbol?: MNXFermataSymbol
  duration?: MNXFermataDuration
  pointing?: 'up' | 'down' | 'auto'
  placement?: MNXPlacement
}

export interface MNXEvent {
  /**
   * What kind of sequence item this is. Every other kind states one. This
   * converter leaves it off, because an item with no type is an event.
   */
  type?: 'event'
  /** Present only where something refers to this event. */
  id?: string
  /** Present only where this event sits on a staff other than its voice's. */
  staff?: number
  duration: MNXNoteValue
  slurs?: MNXSlur[]
  lyrics?: MNXLyrics
  stemDirection?: 'up' | 'down'
  markings?: MNXEventMarkings
  fermata?: MNXFermata
  notes?: MNXNote[]
  /** The notes of the event struck on a percussion kit. */
  kitNotes?: MNXKitNote[]
  /** Present when the event is a rest. Empty unless the rest states a height. */
  rest?: MNXRest
}

/** A note struck on one component of a percussion kit. */
export interface MNXKitNote {
  /** Present only where something refers to this note. */
  id?: string
  /** The component struck, as its key in the part's kit. */
  kitComponent: string
  ties?: MNXTie[]
  /**
   * Present only where this note sits on a staff other than the event's, as a
   * note of a chord that straddles two staves does.
   */
  staff?: number
  /** Absent means the kit component's notehead. */
  notehead?: MNXNotehead
  markings?: MNXKitNoteMarkings
}

export interface MNXKitNoteMarkings {
  enclosure?: MNXBracketEnclosure
}

export interface MNXRestMarkings {
  enclosure?: MNXBracketEnclosure
}

/** A rest, optionally pinned to a height on the staff. */
export interface MNXRest {
  /** Steps from the middle line, where the source fixed the rest's height. */
  staffPosition?: number
  markings?: MNXRestMarkings
}

export interface MNXFullMeasureRest {
  visualDuration?: MNXNoteValue
  fermata?: MNXFermata
  /** Steps from the middle line, where the source fixed the rest's height. */
  staffPosition?: number
  markings?: MNXRestMarkings
}

/** Time a voice passes over without sounding. */
export interface MNXSpace {
  type: 'space'
  /** A [numerator, denominator] pair, as a fraction of a whole note. */
  duration: [number, number]
}

/** A count of note values, as in "three eighths". */
export interface MNXNoteValueQuantity {
  duration: MNXNoteValue
  multiple: number
}

/** Whether a tuplet's number or note value is drawn, and in what form. */
export type MNXTupletDisplaySetting = 'noNumber' | 'inner' | 'both'

/** Notes played in the time of a different number of them. */
export interface MNXTuplet {
  type: 'tuplet'
  /** What is played. */
  inner: MNXNoteValueQuantity
  /** The space it is played in. */
  outer: MNXNoteValueQuantity
  content: MNXSequenceItem[]
  /** Whether the bracket is drawn. */
  bracket?: 'yes' | 'no' | 'auto'
  /** Whether the tuplet number is drawn. */
  showNumber?: MNXTupletDisplaySetting
  /** Whether the tuplet note value is drawn. */
  showValue?: MNXTupletDisplaySetting
  /** Which side of the notes it is drawn on. */
  placement?: MNXPlacement
}

/** Where a grace group takes its time from. */
export type MNXGraceType = 'makeTime' | 'stealFollowing' | 'stealPrevious'

/** Notes drawn small beside the note they ornament, taking none of the
 * measure's time. */
export interface MNXGraceGroup {
  type: 'grace'
  content: MNXEvent[]
  slash?: boolean
  graceType?: MNXGraceType
  /** The color of the group and everything in it. */
  color?: string
}

/** A tremolo written across two notes, played as a rapid alternation. */
export interface MNXMultiNoteTremolo {
  type: 'tremolo'
  content: MNXEvent[]
  /** How many beams join the pair. */
  marks: number
  /** The time the tremolo occupies: one unit per event. */
  outer: MNXNoteValueQuantity
}

export type MNXSequenceItem = MNXEvent | MNXSpace | MNXTuplet | MNXGraceGroup | MNXMultiNoteTremolo

export interface MNXSequence {
  /** The voice this sequence belongs to, where a measure holds more than one. */
  voice?: string
  /** The staff this voice sits on, where the part has more than one. */
  staff?: number
  content: MNXSequenceItem[]
  /** Present when the sequence is a rest filling the whole measure. */
  fullMeasure?: MNXFullMeasureRest
}

export interface MNXClef {
  sign: MNXClefSign
  /** Staff steps from the middle line; negative is below it. */
  staffPosition: number
  /** Octaves the clef is transposed for drawing, as an ottava amount. */
  octave?: MNXOttavaAmount | 0
  /** Whether the octave number is drawn beside the clef. */
  showOctave?: boolean
  /** True where the clef is not drawn, and takes no space. */
  hide?: boolean
  /** Written #rrggbb, in lower case. */
  color?: string
}

export interface MNXPositionedClef {
  clef: MNXClef
  /** Where in the measure the clef is drawn. Absent means its start. */
  position?: MNXRhythmicPosition
  /** Which staff of the part, where it has more than one. */
  staff?: number
}

/** Which way a hook points away from its note. */
export type MNXBeamHookDirection = 'left' | 'right' | 'auto'

export interface MNXBeam {
  events: string[]
  /** The secondary beams under this one. */
  beams?: MNXBeam[]
  /** Present on a beam of one event, which is a hook. */
  direction?: MNXBeamHookDirection
}

export type MNXDynamicValue =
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

export interface MNXRhythmicPosition {
  fraction: [number, number]
  /**
   * Which grace note at this point is meant, counting back from the note they
   * ornament: that note is 0 and the rightmost grace note is 1. Left off where
   * the point has no grace notes, which reads as before all of them.
   */
  graceIndex?: number
}

export type MNXWedgeType = 'increasing' | 'decreasing'

/** A point in the score: which measure, and where within it. */
export interface MNXMeasureRhythmicPosition {
  measure: string
  position: MNXRhythmicPosition
}

/** What every dynamic states, whatever its type. */
export interface MNXDynamicBase {
  position: MNXRhythmicPosition
  /** Text drawn before the mark, such as "più". */
  prefix?: string
  /** Text drawn after the mark, such as "sub.". */
  suffix?: string
  /** Which staff of the part it sits under, where it has more than one. */
  staff?: number
  /** Which side of the staff it is drawn on. */
  placement?: MNXMultiStaffPlacement
  /** Absent means every voice. */
  voice?: string
  /** The glyph(s) the mark is drawn as, by SMuFL name. */
  glyphs?: string[]
}

/** A level that holds from here on, such as f. */
export interface MNXImmediateDynamic extends MNXDynamicBase {
  type: 'immediate'
  value: MNXDynamicValue
}

/** A hairpin. */
export interface MNXGradualDynamic extends MNXDynamicBase {
  type: 'gradual'
  /** The level the hairpin starts from. */
  value?: MNXDynamicValue
  /** Which way the hairpin opens. */
  wedgeType: MNXWedgeType
  /** Where the hairpin stops, which may be in a later measure. */
  end: MNXMeasureRhythmicPosition
  /** The staff the hairpin stops on, for one drawn across staves. */
  staffEnd?: number
}

export type MNXRelativeDynamicValue = 'louder' | 'softer'

/** A level stated against the one before it, such as più f. */
export interface MNXRelativeDynamic extends MNXDynamicBase {
  type: 'relative'
  relativeValue: MNXRelativeDynamicValue
  /** The level stated beside the change: the "f" of "più f". */
  value?: MNXDynamicValue
}

/** An accent on a single beat, such as sfz. */
export interface MNXAccentDynamic extends MNXDynamicBase {
  type: 'accent'
  /** The level of the attack: the "f" of "sfz". */
  value: MNXDynamicValue
  /** The level a two-stage accent settles to after the attack. */
  residualValue?: MNXDynamicValue
  /** The letter before the value. Reads as "s" when unstated. */
  accentPrefix?: 's' | 'r' | ''
  /** The letter after the value. Reads as "z" when unstated. */
  accentSuffix?: 'z' | ''
}

export type MNXDynamic =
  MNXImmediateDynamic | MNXGradualDynamic | MNXRelativeDynamic | MNXAccentDynamic

/** The ids of the two notes a mark runs between. */
export interface MNXIdPair {
  start: string
  end: string
}

export interface MNXArpeggio {
  position: MNXRhythmicPosition
  span: MNXIdPair
  direction?: 'up' | 'down' | 'auto'
  arrow?: boolean
}

/** A bracket saying a chord is struck together rather than rolled. */
export interface MNXNonArpeggio {
  position: MNXRhythmicPosition
  span: MNXIdPair
}

/**
 * How far a stretch of music is drawn from where it sounds. Positive means the
 * written pitch is lower than the sounded one, which is 8va.
 */
export type MNXOttavaAmount = 1 | 2 | 3 | -1 | -2 | -3

export interface MNXOttava {
  position: MNXRhythmicPosition
  end: MNXMeasureRhythmicPosition
  value: MNXOttavaAmount
  staff?: number
  placement?: MNXPlacement
  /** Absent means every voice. */
  voice?: string
}

/** A simile sign here: repeat the previous `number` measures. */
export interface MNXMeasureRepeat {
  number: number
}

/** How a staff is drawn. */
export interface MNXStaffConfig {
  /** The number of staff lines. Absent means five; zero draws none. */
  lines?: number
}

/** A staff config, and where the staff starts being drawn that way. */
export interface MNXPositionedStaffConfig {
  config: MNXStaffConfig
  /** Where in the measure the config takes effect. Absent means its start. */
  position?: MNXRhythmicPosition
  /** Which staff of the part the config draws. Absent means the first. */
  staff?: number
}

/** One string of a string instrument. */
export interface MNXStringInfo {
  /** The sounding pitch the string is tuned to. */
  pitch: MNXPitch
}

/** How a string instrument is tuned. */
export interface MNXStringConfig {
  /** From the top string, which is normally the highest-pitched, to the bottom. */
  strings: [MNXStringInfo, ...MNXStringInfo[]]
}

/** A string config, and where the instrument starts being tuned that way. */
export interface MNXPositionedStringConfig {
  config: MNXStringConfig
  /** Absent means the start of the measure. */
  position?: MNXRhythmicPosition
}

export interface MNXPartMeasure {
  clefs?: MNXPositionedClef[]
  beams?: MNXBeam[]
  dynamics?: MNXDynamic[]
  arpeggios?: MNXArpeggio[]
  nonArpeggios?: MNXNonArpeggio[]
  measureRepeat?: MNXMeasureRepeat
  ottavas?: MNXOttava[]
  staffConfigs?: MNXPositionedStaffConfig[]
  stringConfigs?: MNXPositionedStringConfig[]
  text?: MNXPositionedText[]
  sequences: MNXSequence[]
}

/** Absent means general. */
export type MNXTextType = 'general' | 'expression'

export interface MNXTextChunkText {
  /** Absent means text. */
  type?: 'text'
  text: string
}

export interface MNXTextChunkSmufl {
  type: 'smufl'
  glyphs: [string, ...string[]]
}

/** Chunks drawn together, in order. */
export type MNXFormattedText = [
  MNXTextChunkText | MNXTextChunkSmufl,
  ...(MNXTextChunkText | MNXTextChunkSmufl)[],
]

/** Text at a point in a measure. */
export interface MNXPositionedText {
  text: MNXFormattedText
  type?: MNXTextType
  /** Absent means the start of the measure. */
  position?: MNXRhythmicPosition
  /** Absent means every staff of the part. */
  staff?: number
  /** Absent means auto. */
  placement?: MNXMultiStaffPlacement
  /** Absent means every voice. */
  voice?: string
}

export interface MNXPart {
  /** Written on every part once the document writes layouts. */
  id?: string
  name?: string
  /** The abbreviated name, drawn on systems after the first. */
  shortName?: string
  /** How many staves the part is written on. Absent means one. */
  staves?: number
  /** The SMuFL font the part's notation is engraved in. */
  smuflFont?: string
  /**
   * The percussion instruments the part is struck on, keyed by the id its kit
   * notes name. Written only for a part that strikes any.
   */
  kit?: Record<string, MNXKitComponent>
  /** The instrument's transposition, for a part that reads at another pitch. */
  transposition?: MNXPartTransposition
  measures: MNXPartMeasure[]
}

/** How a transposing instrument's written pitches stand to what it sounds. */
export interface MNXPartTransposition {
  interval: MNXInterval
  /** The number of fifths at which a transposed key signature flips. */
  keyFifthsFlipAt?: number
  /** Whether the instrument is drawn at written pitch in a concert score. */
  prefersWrittenPitches?: boolean
}

/** An interval between two pitches, on the staff and in half steps. */
export interface MNXInterval {
  halfSteps: number
  staffDistance: number
}

/** One instrument of a percussion kit: what it is, and where it is written. */
export interface MNXKitComponent {
  name?: string
  /** The sound that plays it, as its key in the global block's sounds. */
  sound?: string
  /** Steps from the middle line; negative is below it. */
  staffPosition: number
  notehead?: MNXNotehead
}

export type MNXStaffSymbol = 'bracket' | 'square' | 'brace' | 'noSymbol'

export type MNXStaffGroupBarlineStyle = 'individual' | 'instrument' | 'unified' | 'mensurstrich'

/** Which name of a part or a performer a label draws. Absent means auto. */
export type MNXLabelRefType = 'auto' | 'name' | 'shortName'

/** A label drawn from a part's or a performer's name, so the name is written once. */
export interface MNXLabelRef {
  ref?: MNXLabelRefType
  /**
   * The id of the part or performer whose name is drawn. Absent means the
   * source's part on a staff source, and the first source's part on a staff.
   */
  target?: string
}

export interface MNXStaffSource {
  part: string
  /** Which staff of a multi-staff part, counting from 1. Absent means 1. */
  staff?: number
  label?: string
  labelRef?: MNXLabelRef
}

export interface MNXLayoutStaff {
  type: 'staff'
  /** Written only where a staff change names the staff. */
  id?: string
  sources: MNXStaffSource[]
  label?: string
  labelRef?: MNXLabelRef
  symbol?: MNXStaffSymbol
}

export interface MNXStaffGroup {
  type: 'group'
  content: MNXSystemLayoutContent
  label?: string
  labelRef?: MNXLabelRef
  symbol?: MNXStaffSymbol
  barlineStyle?: MNXStaffGroupBarlineStyle
}

export type MNXSystemLayoutContent = (MNXStaffGroup | MNXLayoutStaff)[]

export interface MNXSystemLayout {
  id?: string
  content: MNXSystemLayoutContent
}

export interface MNXKey {
  fifths: number
  color?: string
}

export interface MNXTime {
  count: number
  unit: MNXTimeSignatureUnit
  /** The C or cut-C glyph drawn in place of the numbers, where one is. */
  display?: 'common' | 'cut'
}

export interface MNXTempo {
  value: MNXNoteValue
  bpm: number
  location?: MNXRhythmicPosition
}

/** A segno sign on a measure, the point a D.S. jumps back to. */
export interface MNXSegno {
  location: MNXRhythmicPosition
  glyph?: string
  color?: string
}

/** A Fine on a measure, where a D.S. or D.C. repeat stops. */
export interface MNXFine {
  location: MNXRhythmicPosition
  color?: string
}

/** A coda sign on a measure, where a to-coda jump continues from. */
export interface MNXCoda {
  location: MNXRhythmicPosition
  glyph?: string
  color?: string
}

export type MNXJumpType =
  'dc' | 'dcAlCoda' | 'dcAlFine' | 'dsAlCoda' | 'dsAlFine' | 'segno' | 'toCoda'

/** A jump on a measure, such as D.S., taken once the measure is played. */
export interface MNXJump {
  location: MNXRhythmicPosition
  type: MNXJumpType
}

export type MNXBarlineType =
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

export interface MNXBarline {
  type: MNXBarlineType
}

/** A repeat sign closing a measure. Present and empty opens one. */
export interface MNXRepeatEnd {
  times?: number
}

/** A first or second time bracket, stated on the measure where it starts. */
export interface MNXEnding {
  /** Measures covered, counted inclusively. */
  duration: number
  numbers?: number[]
  /** True where the bracket has no closing hook. */
  open?: boolean
  color?: string
}

export interface MNXGlobalMeasure {
  /** Written only where something points at this measure, as a hairpin's end does. */
  id?: string
  /** Stated only where it differs from the measure's position in the score. */
  number?: number
  key?: MNXKey
  time?: MNXTime
  tempos?: MNXTempo[]
  barline?: MNXBarline
  /** Present, and empty, where the measure opens a repeat. */
  repeatStart?: Record<string, never>
  repeatEnd?: MNXRepeatEnd
  ending?: MNXEnding
  fermata?: MNXFermata
  /** A caesura over the barline that closes the measure. */
  caesura?: MNXCaesura
  segno?: MNXSegno
  coda?: MNXCoda
  fine?: MNXFine
  jump?: MNXJump
}

export interface MNXLyricLineMetadata {
  label?: string
  /** A language code. */
  lang?: string
}

export interface MNXLyricsGlobal {
  /** The verse lines in the order they stack under the notes. */
  lineOrder: [string, ...string[]]
  /** Keyed by verse line. */
  lineMetadata?: Record<string, MNXLyricLineMetadata>
}

export interface MNXGlobal {
  measures: MNXGlobalMeasure[]
  /** Written only for more than one verse line, or a line with metadata. */
  lyrics?: MNXLyricsGlobal
  /** Written only when the source states an instrument setup. */
  sounds?: Record<string, MNXSound>
}

export interface MNXSupport {
  useAccidentalDisplay?: boolean
  useBeams?: boolean
  useLyricExtenders?: boolean
}

/** A multi-measure rest, stated on the score rendering that draws it. */
export interface MNXMultimeasureRest {
  /** The id of the global measure the rest begins in. */
  start: string
  /** How many measures it spans, counting the one it begins in. */
  duration: number
  /** Drawn in place of the count, where one is given. */
  label?: string
}

/** A staff of the layout that draws other sources for part of a system. */
export interface MNXStaffChange {
  /** The id of the staff in the layout. */
  staff: string
  start: MNXMeasureRhythmicPosition
  /** Where the staff goes back to its own sources. Absent means the end of the system. */
  end?: MNXMeasureRhythmicPosition
  sources: [MNXStaffSource, ...MNXStaffSource[]]
}

export interface MNXSystem {
  /** The id of the global measure the system starts at. */
  measure: string
  /** The id of the layout the system is drawn by, in place of the score's. */
  layout?: string
  staffChanges?: MNXStaffChange[]
}

export interface MNXPage {
  systems: MNXSystem[]
}

/** One rendering of the score. */
export interface MNXScore {
  name: string
  /**
   * The id of the layout this rendering draws the staves by. A score is the
   * only thing that can name a layout, so a layout no score names is
   * unreachable.
   */
  layout?: string
  multimeasureRests?: MNXMultimeasureRest[]
  pages?: MNXPage[]
  /** Whether to draw transposing parts at written pitch rather than concert pitch. */
  useWritten?: boolean
}

/** An instrument that plays some of the score. */
export interface MNXSound {
  midiNumber?: number
  name?: string
}

/**
 * What the document says about itself: which version of MNX it is written in,
 * and what a renderer may take the document to have settled already.
 */
export interface MNXFormat {
  version: number
  support?: MNXSupport
}

/**
 * An MNX document. Each type names every property its schema definition
 * states, except a few the converter never writes, so a document from another
 * tool can carry properties these types do not name. The vendored schema (schema/mnx-schema.json) is the authority.
 */
/** The point where a performer starts to play one of its parts. */
export interface MNXInstrumentChange {
  location: MNXMeasureRhythmicPosition
  part: string
}

/** One player, and the parts they play. Each part is one instrument. */
export interface MNXPerformer {
  name?: string
  shortName?: string
  /** The ids of the parts: two or more, each named once. */
  parts: [string, string, ...string[]]
  /**
   * Which part plays from where, in order. Absent means the parts can sound
   * at once.
   */
  instrumentChanges?: [MNXInstrumentChange, MNXInstrumentChange, ...MNXInstrumentChange[]]
}

export interface MNXDocument {
  mnx: MNXFormat
  global: MNXGlobal
  /**
   * Written only when the source draws instrument groups, or a part has more
   * than one staff or changes instrument.
   */
  layouts?: MNXSystemLayout[]
  parts: MNXPart[]
  /** Written only when a part of the source changes instrument. */
  performers?: MNXPerformer[]
  /**
   * Written only when the document has a layout, a part transposes, or the
   * source draws a multi-measure rest or states a system or page break.
   */
  scores?: MNXScore[]
}
