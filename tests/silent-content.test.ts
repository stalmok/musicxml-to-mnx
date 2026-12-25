// Takes content out of the vendored scores, one piece at a time. Where neither
// the output nor the report changes, the converter reads the content and does
// not use it, or never sees it. Each such kind is listed here with the reason.

import { expect, test } from 'vitest'
import { songs } from './support/corpus.js'
import { probeSilentContent } from './support/silentContent.js'
import type { AcceptedSilence } from './support/silentContent.js'

const ACCEPTED: readonly AcceptedSilence[] = [
  // === Losses the converter does not report yet ===
  {
    reason:
      'The side of a hairpin or an octave shift comes from its start. A stop that states ' +
      'another side is not reported.',
    kinds: [
      'measure/direction(wedge[stop])@placement=*',
      'measure/direction(octave-shift[stop])@placement=*',
    ],
  },
  {
    reason: 'The words of a Fine or a jump placed below the staff lose their side.',
    kinds: ['measure/direction(sound@fine words)@placement=below'],
  },
  {
    reason: 'Notes beamed at an inner level only, with no primary beam, lose the beam.',
    kinds: ['note/beam=*', 'note/beam@number=2'],
    song: '23f-Tuplets-DurationButNoBracket',
  },

  // === Stated again in the same measure ===
  {
    reason: 'A written value and a duration each give the other.',
    kinds: ['note/type*', 'note/duration*'],
    restatedBy: ['note/type*', 'note/duration*'],
  },
  {
    reason: 'A tie is stated at both of its ends, by <tie> and by <tied>.',
    kinds: [
      'note/tie[*',
      'note/notations',
      'notations/tied[start]',
      'notations/tied[stop]',
      'notations/tied[*]@type=*',
    ],
    restatedBy: ['note/tie[*', 'notations/tied[*'],
  },
  {
    reason: 'A curve states its side by its orientation and by its placement.',
    kinds: [
      'notations/slur[start]@orientation=*',
      'notations/slur[start]@placement=*',
      'notations/tied[*]@orientation=*',
      'notations/tied[*]@placement=*',
    ],
    restatedBy: ['notations/*@orientation=*', 'notations/*@placement=*'],
  },
  {
    reason: 'A <repeat> at the edge of the measure draws the barline.',
    kinds: ['barline/bar-style=heavy-light'],
    restatedBy: ['barline/repeat*'],
  },
  {
    reason: 'Each part states the barline, the time signature and the breaks of the score.',
    kinds: [
      'measure/barline',
      'barline/bar-style=*',
      'barline/fermata[upright]',
      'attributes/time',
      'attributes/time@symbol=*',
      'attributes/measure-style',
      'measure-style/multiple-rest',
      'measure/print@new-page=yes',
    ],
    restatedBy: [],
  },
  {
    reason: 'A segno is written twice at one point.',
    kinds: ['direction-type/segno'],
    restatedBy: [],
  },
  {
    reason: 'Each note of a chord carries the roll or the bracket, the stem and the slash.',
    kinds: [
      'notations/arpeggiate',
      'notations/arpeggiate@direction=*',
      'notations/non-arpeggiate[*]',
      'note/stem=*',
      'note/grace@slash=yes',
    ],
    restatedBy: ['notations/arpeggiate', 'notations/non-arpeggiate[*]'],
  },
  {
    reason: 'The other notes of the tuplet state its ratio.',
    kinds: ['note/time-modification'],
    restatedBy: [],
  },

  // === The value that holds where none is stated ===
  {
    reason: 'A spanner, a verse, a beam, a group or a staff with no number is the first.',
    kinds: [
      'direction-type/wedge[*]@number=1',
      'direction-type/octave-shift[*]@number=1',
      'notations/slur[*]@number=1',
      'note/beam@number=1',
      'note/lyric@number=1',
      'part-list/part-group[*]@number=1',
      'attributes/staff-details@number=1',
      'note/staff=1',
      'direction/staff=1',
    ],
  },
  {
    reason: 'An octave shift with no size is of one octave.',
    kinds: ['direction-type/octave-shift[*]@size=8'],
  },
  {
    reason: 'What MusicXML takes an element without it to mean.',
    kinds: [
      'measure/barline@location=right',
      'note/accidental@parentheses=no',
      'ornaments/tremolo[single]@type=single',
      'part-group/group-symbol=none',
      'time-modification/normal-type*',
      'direction-type/words@underline=0',
      'transpose/diatonic=0',
    ],
  },
  {
    reason: 'A clef with no line is on the usual line of its sign.',
    kinds: ['clef/line'],
  },
  {
    reason: 'A staff has five lines unless its details give another number.',
    kinds: ['staff-details/staff-lines'],
  },
  {
    reason: 'A syllable with no <syllabic> is a whole word.',
    kinds: ['lyric/syllabic=single'],
  },
  {
    reason: 'A notehead of a quarter note or a shorter one is filled.',
    kinds: ['note/notehead@filled=yes'],
  },
  {
    reason: 'Tempos, segnos, codas and jumps are drawn above the staff.',
    kinds: [
      'measure/direction(coda sound@coda)@placement=above',
      'measure/direction(segno sound@segno)@placement=above',
      'measure/direction(metronome sound@tempo)@placement=above',
      'measure/direction(sound@* words)@placement=above',
    ],
  },

  // === Follows from the rest of the score ===
  {
    reason: 'A measure is numbered by its place in the score.',
    kinds: ['part/measure@number'],
  },
  {
    reason: 'A rest that fills the measure is the rest of the measure.',
    kinds: ['note/rest@measure=yes'],
  },
  {
    reason: 'The start of an ending gives its number.',
    kinds: ['barline/ending[*]@number*'],
  },
  {
    reason: 'A number joins the marks of two chords, and tells two marks on one chord apart.',
    kinds: ['notations/arpeggiate@number=*', 'notations/non-arpeggiate[*]@number=*'],
  },
  {
    reason: 'The bracket runs over the whole chord, so which end a note is at says nothing more.',
    kinds: ['notations/non-arpeggiate[*]@type=*'],
  },
  {
    reason: 'A key for each staff is one key where the staves agree.',
    kinds: ['attributes/key@number=*'],
  },
  {
    reason: 'A note that names no instrument stays on the one before it.',
    kinds: ['note/instrument'],
  },
  {
    reason: 'No part of the score transposes.',
    kinds: ['defaults/concert-score'],
  },
  {
    reason: 'The barline has two fermatas. The first is converted, and the second is reported.',
    kinds: ['barline/fermata[inverted]@type=inverted'],
  },
  {
    reason: 'The block holds a tuplet with no bracket, or its stop, so there is nothing to hide.',
    kinds: ['note/notations@print-object=no', 'notations/tuplet[start]@bracket=no'],
  },
  {
    reason: 'Nothing follows in the measure.',
    kinds: ['measure/forward'],
  },
  {
    reason: 'The element is empty.',
    kinds: ['notations/ornaments', 'lyric/elision'],
  },
]

const PROBES_OF_EACH_KIND = 4

test('uses or reports everything the scores state, but for what is accepted here', () => {
  const { kinds, unaccepted, unused } = probeSilentContent(songs(), ACCEPTED, PROBES_OF_EACH_KIND)

  expect(unaccepted).toEqual([])
  expect(unused, 'accepted kinds that are never silent').toEqual([])
  expect(kinds).toBeGreaterThan(800)
}, 600_000)
