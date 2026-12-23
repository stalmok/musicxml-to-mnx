// MusicXML elements with no home in MNX.
//
// An element is listed only where the vendored schema has no definition that
// could hold it. Everything else is a gap in this converter and is reported
// as one.
//
// A pedal mark qualifies: the schema has no pedal anywhere. Articulations,
// hairpins, octave shifts, barlines, endings, arpeggios and fermatas do not,
// because it has event-markings, wedge-type, ottava, barline, ending,
// arpeggio and fermata for them.

import type { ReportContext, WarningCollector, WarningPlace } from './collector.js'
import type { XmlElement } from '../xml/parse.js'
import { attribute } from '../xml/tree.js'

/**
 * Report an element the source hides with print-object="no", which is drawn
 * anyway. Elements with a home for their invisibility, such as a part name or
 * a clef, honour it and do not call this.
 */
export function reportHidden(
  element: XmlElement,
  warnings: WarningCollector,
  context: ReportContext,
  holds?: string,
  place: WarningPlace = warnings.reserve(),
): void {
  if (attribute(element, 'print-object') !== 'no') return
  warnings.addAt(
    place,
    attributeLoss(element.name, 'print-object').code,
    `A <${element.name}> hidden with print-object="no" is drawn anyway, because MNX cannot ` +
      'mark it invisible.' +
      // Named so a consumer can tell what kind of notation the hiding
      // covers without reading the source.
      (holds !== undefined ? ` The block holds <${holds}>.` : ''),
    context,
    element,
    'print-object',
  )
}

// Exported for the conformance test, which checks each entry against the
// schema fact its comment states.
export const NO_HOME_IN_MNX: ReadonlySet<string> = new Set([
  // Sustain, sostenuto and una corda. The schema has no pedalling of any kind.
  'pedal',
  // The dashed line that continues an instruction such as "cresc." The schema
  // has no such line; its "dashed" is a line style of a slur.
  'dashes',
  // The horizontal bracket line over a passage: the same construct as
  // <dashes> with a different line end, and the schema has no such line
  // either. Its brackets are a staff symbol, a tuplet's, and a pair around one
  // note, rest or accidental.
  'bracket',
  // The mark that a note is a cue. The schema's only small note is a grace.
  'cue',
  // The ornament family. The schema's event-markings holds a tremolo and no
  // other ornament: no trill, turn, mordent, wavy line or ornament accidental.
  'trill-mark',
  'turn',
  'inverted-turn',
  'mordent',
  'inverted-mordent',
  'wavy-line',
  'accidental-mark',
  'delayed-turn',
  'delayed-inverted-turn',
  'vertical-turn',
  'inverted-vertical-turn',
  'shake',
  'schleifer',
  'haydn',
  'other-ornament',
  // An articulation or a notation MusicXML names in words of the source's own.
  // The schema's event-markings and note-markings are closed lists, and hold no
  // text and no glyph.
  'other-articulation',
  'other-notation',
  // A slide between two notes. The schema's only note-to-note line is a slur.
  // Its slideIn and slideOut lead into or away from one note, with no note at
  // the other end.
  'slide',
  'glissando',
  // A figured bass under a continuo line. The schema has no figure, figured
  // bass or continuo anywhere.
  'figured-bass',
  // A chord symbol such as "Cmaj7". The schema has no harmony, chord symbol or
  // chord root anywhere.
  'harmony',
  // How a note is played on the instrument, beyond which way the bow travels.
  // The schema's event-markings are accent, bow direction, breath, caesura,
  // soft accent, spiccato, staccatissimo, staccato, stress, strong accent,
  // tenuto, tremolo and unstress, and nothing anywhere else holds a fingering, a
  // mute or a way of plucking. A note's tablature holds its string and fret, so
  // <string> and <fret> are not listed. Up-bow and down-bow are converted.
  'harmonic',
  'open-string',
  'thumb-position',
  'fingering',
  'pluck',
  'double-tongue',
  'triple-tongue',
  'stopped',
  'snap-pizzicato',
  'hammer-on',
  'pull-off',
  'bend',
  'tap',
  'heel',
  'toe',
  'fingernails',
  'hole',
  'arrow',
  'handbell',
  'brass-bend',
  'flip',
  'smear',
  'open',
  'half-muted',
  'harmon-mute',
  'golpe',
  'other-technical',
  // What a key signature carries beyond its fifths: the mode, the courtesy
  // naturals of a cancelled signature, and the octave an accidental is drawn
  // in. MNX's key states a count of fifths and nothing else.
  'mode',
  'cancel',
  'key-octave',
  // The work and movement naming the document. The schema has no header:
  // scores[].name names a score rendering, not the work.
  'work',
  'movement-title',
  'movement-number',
  // How a staff is drawn beyond its line count, which a measure's
  // staffConfigs carries: the ossia or cue marking, the per-line
  // detailing, the size and a capo. The schema's
  // staff-config states a line count and nothing else, and its staff states
  // a label, a labelRef, sources, a symbol and a type, where the type is the
  // constant naming it a staff. The schema's string config holds a tuning, so
  // <staff-tuning> is not listed.
  'staff-type',
  'line-detail',
  'capo',
  'staff-size',
  // The free text printed on a page, such as the title or the composer's
  // name. The schema's layouts state staves and systems, and hold no text.
  'credit',
  // The composer, the rights and the encoding notes. The schema has no
  // header for any of them. The supports declarations inside its <encoding>
  // are read apart before this decision applies: their accidental and beam
  // halves are the schema's support flags, which the writer restates.
  'identification',
  // Page size, scaling and margins. The schema's layouts state no dimensions.
  'defaults',
  // The spacing a <print> restates mid-score, and the numbering style. The
  // schema's pages and systems state where a system starts and nothing about
  // spacing or numbering.
  'page-layout',
  'system-layout',
  'staff-layout',
  'measure-layout',
  'measure-numbering',
  // What the part list states about an instrument beyond its name and the
  // MIDI pitch that sounds it: the taxonomy id, the abbreviation, the
  // synthesizer setup and the playback device. The schema's sound states a
  // name and a midiNumber, which its docs define as a MIDI pitch backing a
  // percussion kit, so a <midi-program> naming a patch has no home there.
  // <midi-unpitched> is the one that does, and is converted.
  'instrument-sound',
  'instrument-abbreviation',
  'virtual-instrument',
  'midi-device',
  'midi-channel',
  'midi-bank',
  'midi-program',
  'volume',
  'pan',
  'elevation',
  // Whether an instrument plays solo or as a section, and how many are in it.
  'solo',
  'ensemble',
  // How the player sounds a note or a passage: a mute, a swung rhythm, a
  // listening instruction. The schema's perform options hold nothing.
  'play',
  'swing',
  'listen',
  'listening',
  // The scores and parts a part is printed in, and the file each is in. The
  // schema's score names a layout, and nothing about files.
  'group',
  'part-link',
  // The short name of a group. The schema's staff-group states one label.
  'group-abbreviation',
  'group-abbreviation-display',
  // A direction drawn as a picture of the instrument or of how it is set up.
  // The schema draws a direction as a dynamic, an octave shift, a tempo, a
  // segno, a coda or a text.
  'accordion-registration',
  'damp',
  'damp-all',
  'eyeglasses',
  'harp-pedals',
  'image',
  'other-direction',
  'percussion',
  'principal-voice',
  'scordatura',
  'staff-divide',
  'string-mute',
  // Editorial marks: a footnote, and whether a reading is the editor's.
  'footnote',
  'level',
  // How a lyric is sung or where its lines end. The schema's lyric line states
  // a text, a type and an extender.
  'end-line',
  'end-paragraph',
  'humming',
  'laughing',
  // Notation written over beats in place of notes. The schema's measure repeat
  // counts whole measures, and its slash is a notehead or a grace note's.
  'beat-repeat',
  'slash',
  // An analyst's grouping of notes, and a link or a bookmark in the document.
  'grouping',
  'link',
  'bookmark',
])

// The elements the converter reads that MusicXML states a color on, where the
// schema's definition for them states none.
const UNCOLORED = [
  'accent',
  'accidental',
  'arpeggiate',
  'beam',
  'breath-mark',
  'caesura',
  'detached-legato',
  'dot',
  'down-bow',
  'dynamics',
  'fermata',
  'group-name',
  'group-symbol',
  'lyric',
  'metronome',
  'non-arpeggiate',
  'note',
  'octave-shift',
  'part-abbreviation',
  'part-name',
  'slur',
  'soft-accent',
  'spiccato',
  'staccatissimo',
  'staccato',
  'stem',
  'stress',
  'strong-accent',
  'tenuto',
  'text',
  'tied',
  'time',
  'tremolo',
  'tuplet-dot',
  'tuplet-number',
  'tuplet-type',
  'unstress',
  'up-bow',
  'wedge',
] as const

// Attributes with no schema definition to hold them, keyed as
// "element attribute". The rule is the same as for elements. Anything else
// the sweep reports is a converter gap.
export const NO_HOME_ATTRIBUTES: ReadonlySet<string> = new Set([
  // The SMuFL glyph an accidental is drawn with. The schema's accidental
  // display states whether it is shown, its enclosure and force, and no glyph.
  'accidental smufl',
  // A notehead's fill where it differs from its note value's, and its color.
  // The schema's notehead states a shape and a glyph, and draws the fill its
  // note value calls for.
  'notehead filled',
  'notehead color',
  // The side an augmentation dot is drawn on. The schema's note value is a
  // base and a count of dots, and nothing about how they are drawn.
  'dot placement',
  // A cue-sized note value. The schema has no cue or size concept anywhere.
  'type size',
  // A playback velocity, written on a note or on the <sound> beside it. The
  // schema's perform options hold nothing.
  'note dynamics',
  'sound dynamics',
  // Where a playback device places the sound in the stereo field, and how high
  // above the listener. The schema's sound states a name and a midiNumber.
  'sound pan',
  'sound elevation',
  // The three piano pedals, as playback. The schema has no pedalling of any
  // kind, which is why <pedal> is on the element list above.
  'sound damper-pedal',
  'sound soft-pedal',
  'sound sostenuto-pedal',
  // An element hidden with print-object="no". The schema's notes, events,
  // markings, keys, times, endings and lyrics have no visibility property. A
  // hidden rest is written as a space, and reported only where it carries what
  // a space cannot hold.
  'note print-object',
  'notations print-object',
  'key print-object',
  'time print-object',
  'ending print-object',
  'lyric print-object',
  // Plucked rather than bowed. The schema's event-markings are accent, bow
  // direction, breath, caesura, soft accent, spiccato, staccatissimo,
  // staccato, stress, strong accent, tenuto, tremolo and unstress; nothing
  // plucks.
  'sound pizzicato',
  // What the source calls the segno drawn beside it, on a <sound> or on the
  // <barline> the sign sits on, so a jump can name the sign it goes back to.
  // The schema's segno states a location, a colour and a glyph, and has no
  // label.
  'sound segno',
  'barline segno',
  // What the source calls the coda drawn beside it, on a <sound> or on the
  // <barline> the sign sits on. The schema's coda states a location, a colour
  // and a glyph, and has no label.
  'sound coda',
  'barline coda',
  // Whether a tablature staff draws its frets as numbers or letters. The
  // schema's tablature states a string and a fret, and not how the fret is
  // drawn.
  'staff-details show-frets',
  // Whether the space of a hidden staff stays open. The schema's system states
  // which staves it draws, and no space between them.
  'staff-details print-spacing',
  // The side a string number is drawn on, and the color of it and of a fret.
  // The schema's tablature states a string and a fret.
  'string placement',
  'string color',
  'fret color',
  // The side a caesura is drawn on. The schema's caesura states a stroke
  // count and a shape.
  'caesura placement',
  // A clef drawn after the barline it changes at. The schema's clef states
  // its sign and position, and nothing about where it is drawn.
  'clef after-barline',
  // A dashed tie. The schema's slur states a lineType; its tie does not.
  'tied line-type',
  // The line a slide into or out of a note is drawn with (its shape, its
  // dashes and its length) and the side it is drawn on. The schema's slides
  // state a type and nothing else.
  ...['scoop', 'plop', 'doit', 'falloff'].flatMap((slide) =>
    ['line-shape', 'line-type', 'line-length', 'placement'].map((name) => `${slide} ${name}`),
  ),
  // A fanned beam, drawn for an accelerando or ritardando. The schema's beam
  // states its events, its inner beams and a hook direction.
  'beam fan',
  // How a word, a symbol or a rehearsal mark is drawn beyond its letters, and the
  // language and direction it is written in. The schema's positioned text states its chunks, type,
  // position, staff, placement and voice.
  ...['color', 'enclosure', 'underline', 'overline', 'line-through', 'rotation', 'dir'].flatMap(
    (name) => [`words ${name}`, `symbol ${name}`, `rehearsal ${name}`],
  ),
  'words xml:lang',
  'rehearsal xml:lang',
  // A metronome mark drawn in parentheses. The schema's tempo states a bpm
  // and a value, and nothing about how the mark is drawn.
  'metronome parentheses',
  // Whether an instruction prints on every system or only the top one of a
  // page. The schema's only visibility properties are an accidental's, a
  // clef's octave, a hidden clef, and a tuplet's number and value; its system
  // holds a layout, staff changes and a measure.
  'direction system',
  // A pickup or courtesy measure excluded from the numbering. The schema's
  // measure number is a plain integer override, so a measure can be
  // renumbered but not stated unnumbered.
  'measure implicit',
  // The page numbering, blank pages and staff spacing a <print> states. The
  // schema's page holds systems and a layout, and its system a measure, a
  // layout and staff changes. src/read/print.ts reports these under a code
  // of its own.
  'print page-number',
  'print blank-page',
  'print staff-spacing',
  ...UNCOLORED.map((element) => `${element} color`),
  // A tempo that plays and is not drawn. The schema's tempo is a drawn mark, and
  // has no visibility property.
  'sound tempo',
  // Playback of a repeat the source does not draw, the unit playback positions
  // are counted in, and the times through a repeat something sounds.
  'sound forward-repeat',
  'sound divisions',
  'sound time-only',
  // How a note sounds apart from its value.
  'note attack',
  'note release',
  'note end-dynamics',
  'note time-only',
  'note pizzicato',
  // What a note hides, apart from itself. A lyric, a dot and the space a note
  // takes have no visibility property.
  'note print-lyric',
  'note print-dot',
  'note print-spacing',
  // The size of an accidental, and whether it is the editor's. The schema's
  // accidental display states whether it is shown, its enclosure and force.
  'accidental size',
  'accidental editorial',
  // The side a lyric is drawn on.
  'lyric placement',
  // The wings of a repeat barline.
  'repeat winged',
  // Whether a direction lines up with the time signature.
  'direction directive',
  // How far down the end of an ending bracket reaches, and which systems it is
  // drawn on.
  'ending end-length',
  'ending system',
  // How large a staff is drawn beside the others.
  'staff-size scaling',
  // The dashes a line is drawn with. The schema's slur states a lineType, and
  // no lengths. Its octave shift, hairpin and tie state no line at all.
  ...['slur', 'octave-shift', 'tied', 'wedge'].flatMap((line) => [
    `${line} dash-length`,
    `${line} space-length`,
  ]),
  // A tuplet bracket drawn as a curve.
  'tuplet line-shape',
])

/**
 * How to report an attribute the sweep found unread, mirroring elementLoss.
 */
export function attributeLoss(
  element: string,
  name: string,
): {
  code: 'unsupported:attribute' | 'unrepresentable:attribute'
  ending: string
} {
  return NO_HOME_ATTRIBUTES.has(`${element} ${name}`)
    ? { code: 'unrepresentable:attribute', ending: 'cannot be expressed in MNX.' }
    : { code: 'unsupported:attribute', ending: 'is not converted yet.' }
}

/**
 * How to report an element the reader passed over: which code it falls under,
 * and how a sentence naming it should end. The ending rather than the whole
 * message, because each level names the element its own way, and the two have
 * to agree about which of them applies.
 */
export function elementLoss(name: string): {
  code: 'unsupported:element' | 'unrepresentable:element'
  ending: string
} {
  return NO_HOME_IN_MNX.has(name)
    ? { code: 'unrepresentable:element', ending: 'cannot be expressed in MNX.' }
    : { code: 'unsupported:element', ending: 'is not converted yet.' }
}
