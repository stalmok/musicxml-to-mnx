# Architecture

musicxml-to-mnx converts MusicXML into MNX through an internal score model.
The reader handles MusicXML semantics. The writer produces MNX objects.
See the [README](../README.md) for usage and supported notation.

## Data flow

```text
MusicXML string or bytes
  -> container.ts  decode XML or extract it from an .mxl archive
  -> xml/          parse XML and retain source positions
  -> read/         build the internal score model
  -> write/        produce MNX from the model
  -> { mnx, warnings }
```

`convert.ts` runs this pipeline synchronously. It processes the whole document
in memory. A fatal error returns no partial result.

## Module boundaries

| Module             | Responsibility                                                       |
| ------------------ | -------------------------------------------------------------------- |
| `src/index.ts`     | Export the public conversion API, errors, warnings, and MNX types.   |
| `src/container.ts` | Decode input bytes and select the score from an archive.             |
| `src/convert.ts`   | Run the pipeline from input to MNX and warnings.                     |
| `src/xml/`         | Parse XML and provide typed tree access with source positions.       |
| `src/read/`        | Interpret MusicXML, build the score model, and collect warnings.     |
| `src/model/`       | Define the internal score model shared by reader and writer.         |
| `src/write/`       | Turn the score model into MNX.                                       |
| `src/types/mnx.ts` | Define the public MNX output types.                                  |
| `src/fraction.ts`  | Provide exact rational arithmetic.                                   |
| `src/warnings.ts`  | Define warning codes, categories, and the warning shape.             |
| `src/errors.ts`    | Define `MusicXMLError` and its location fields. Read past a refusal. |
| `src/ids.ts`       | Define MNX's id pattern and the ids the converter generates.         |
| `cli/`             | Handle files and command options through the public API.             |

[Dependency rules](../.dependency-cruiser.js) enforce these boundaries for
value imports and type imports:

- The reader cannot import the writer, MNX types, or input pipeline.
- The writer cannot import the reader, XML layer, or input pipeline.
- The model cannot import either stage, XML, MNX types, or the input pipeline.
- The XML layer and MNX types cannot import the stages, model, or input pipeline.
- `errors.ts`, `warnings.ts`, `fraction.ts`, and `ids.ts` cannot import the
  stages, model, XML layer, MNX types, or input pipeline.
- `src/index.ts` cannot import the internal model.
- The CLI accesses `src/` through `src/index.ts`.
- The library cannot import the CLI, Node core modules, or development dependencies.

The same checks detect cycles, unresolved imports, and unreachable source files.
Run `pnpm deps:check` to check the import graph.
Update this document before changing a stage boundary.

## Internal score model

The model contains only concepts needed for conversion. It is not part of
the public API: `src/index.ts` does not export it, and the package does not
ship its declarations.

The model is MNX-shaped, not neutral. It follows the MNX structure closely:

- The score holds `globalMeasures`. They follow MNX's global measure. They also
  carry multimeasure rests and system and page breaks, which MNX states elsewhere.
- `Markings` is keyed by marking kind, and the kinds use MNX spellings.
- A full-measure rest belongs to the sequence, as in MNX.
- Beams belong to the measure, as in MNX. A beam that crosses a barline belongs to
  the measure it starts in.
- `GraceType`, `JumpType`, and `Space` follow their MNX definitions.
  `Transposition` follows MNX closely.
- A segno or coda color is a `#` and six hex digits, with no alpha. It keeps
  the source's letter case, which MNX allows because the color is a plain
  string.

The stage boundary is narrower than a neutral model. It means two things:

- No MusicXML encoding passes the reader. The model holds no divisions,
  `<backup>` cursors, or spanner `number` attributes.
- The reader imports no MNX types. It produces the model.

The model uses narrow types for enumerated values, such as pitch steps, clef
signs, and time units. The reader checks each input value before it constructs
one of these types. Other numbers, such as staff numbers and MIDI numbers, are
plain numbers in the model. Where the schema bounds a number, the reader keeps
to the bound. The writer relies on those checked values.

Because the model follows MNX, a schema change can require model and reader
changes as well as writer changes.

## Reader

MusicXML represents time with a cursor. Notes advance it, `<backup>` moves it
back, and `<forward>` moves it ahead. Events from different voices can
interleave in document order.

The reader tracks durations with exact fractions of the active divisions.
It assigns events to voices and staves, and carries state between measures.
It resolves ties, slurs, and other spans across measures.

The reader modules are:

| Module                        | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `score.ts`                    | Read parts and walk measures in document order. Refuse parts with different numbers of measures, and a measure that runs past its time signature. Rename a part id MNX cannot state or another part holds. Respell a transposed part past its flip point. Report a `<sound tempo>` no drawn mark echoes, and a part a grouped part list names and the score never writes. Keep the last clef and staff config stated at one point. |
| `scoreHeader.ts`              | Read the `<defaults>` and the `<identification>`: the music font, concert pitch, the lyric languages, and whether the source declares its beams and accidentals.                                                                                                                                                                                                                                                                   |
| `attributes.ts`               | Read divisions, staves, keys, time signatures, clefs, and measure styles.                                                                                                                                                                                                                                                                                                                                                          |
| `signatures.ts`               | Settle key and time signatures per measure, per part, and across parts. Read ahead the time signatures each measure opens with, for each part and for the score.                                                                                                                                                                                                                                                                   |
| `readAhead.ts`                | Look ahead of the reader into a part or a measure: its voice names, whether it has several staves, the voices that sound, a multi-measure rest, the endings that follow another, and the measures that start a system. Record nothing read.                                                                                                                                                                                        |
| `measureWalk.ts`              | Walk the cursor through a measure ahead of the reader. Give where in time each `<attributes>` that can change the transposition stands. Give how long each pickup lasts.                                                                                                                                                                                                                                                           |
| `partSignatures.ts`           | Hold the signatures a part carries to the next measure. Compare keys and time signatures. Give the length of a measure in a time signature.                                                                                                                                                                                                                                                                                        |
| `notes.ts`                    | Read a note, chord member or grace note into its voice.                                                                                                                                                                                                                                                                                                                                                                            |
| `pitches.ts`                  | Read pitches, accidentals and kit components, and where a rest or kit note sits.                                                                                                                                                                                                                                                                                                                                                   |
| `noteheads.ts`                | Read a note's notehead shape, SMuFL glyph and parentheses, and a rest's parentheses. Report a shape MNX has none for.                                                                                                                                                                                                                                                                                                              |
| `marks.ts`                    | Read the marks, single-note tremolo, fermata and stem on an event, a note's slides, string and fret, and a barline's fermata.                                                                                                                                                                                                                                                                                                      |
| `tremolos.ts`                 | Read a tremolo's beam count, and a two-note tremolo's start and stop.                                                                                                                                                                                                                                                                                                                                                              |
| `chordNotes.ts`               | Give the first note of a chord the stem, beams, value and grace slash that only a later note states. Report a later note that states another.                                                                                                                                                                                                                                                                                      |
| `noteStatement.ts`            | Hold what is read from a note once and shared by the modules that place it.                                                                                                                                                                                                                                                                                                                                                        |
| `voiceName.ts`                | Read the voice a note or a direction names.                                                                                                                                                                                                                                                                                                                                                                                        |
| `eventNotations.ts`           | Read the notations a note states on its event, and reconcile a chord's notes.                                                                                                                                                                                                                                                                                                                                                      |
| `voices.ts`                   | Put each note in a line of its voice. Open a line laid over the voice where it still sounds.                                                                                                                                                                                                                                                                                                                                       |
| `measureCursor.ts`            | Track the cursor through a measure. Report a `<backup>` that reaches before the measure start once something is written there.                                                                                                                                                                                                                                                                                                     |
| `voiceLine.ts`                | Hold what each line of a voice writes in a measure. Define the `VoiceLine` a note writes through, which closes the tuplets and two-note tremolos open in its line.                                                                                                                                                                                                                                                                 |
| `finishedMeasure.ts`          | Settle a measure once it is whole. Close what is still open at the barline, settle the brackets and the measure rests, write hidden rests as spaces, and state each line as a sequence.                                                                                                                                                                                                                                            |
| `lines.ts`                    | Rank the lines of a voice in each measure by height, and give the notes each opens and closes with. Match them to the lines of the part, and name them.                                                                                                                                                                                                                                                                            |
| `measureRestForms.ts`         | Settle how each voice's measure rest is written once the measure is whole.                                                                                                                                                                                                                                                                                                                                                         |
| `timeline.ts`                 | Record where each event of a measure begins. Find the event a span's end covers, and the grace notes at a point.                                                                                                                                                                                                                                                                                                                   |
| `arpeggios.ts`                | Read and gather a measure's rolled and struck chords, and settle the notes each spans.                                                                                                                                                                                                                                                                                                                                             |
| `rests.ts`                    | Decide whether a rest is its voice's measure rest. Place it, or drop a rest written over it.                                                                                                                                                                                                                                                                                                                                       |
| `repeatedRests.ts`            | Find the rest that writes the first measure of a multi-measure rest a second time, for the measure builder and the walk ahead of it.                                                                                                                                                                                                                                                                                               |
| `noteTuplets.ts`              | Read the tuplets and two-note tremolos a note opens and closes, and their ratios.                                                                                                                                                                                                                                                                                                                                                  |
| `tupletTracker.ts`            | Track the tuplets and two-note tremolos open in a voice.                                                                                                                                                                                                                                                                                                                                                                           |
| `tuplets.ts`                  | Compute tuplet ratios and settle tuplet brackets when the measure is complete.                                                                                                                                                                                                                                                                                                                                                     |
| `tiesAndSlurs.ts`             | Read the tie and slur starts and stops a note carries.                                                                                                                                                                                                                                                                                                                                                                             |
| `lyricLines.ts`               | Collect the label and the language of each verse line over the score.                                                                                                                                                                                                                                                                                                                                                              |
| `lyrics.ts`                   | Read lyrics for each verse, and put the verse lines in order.                                                                                                                                                                                                                                                                                                                                                                      |
| `spanners.ts`                 | Resolve hairpins and octave shifts. Settle the event each stop covers once its measure is whole.                                                                                                                                                                                                                                                                                                                                   |
| `ties.ts`                     | Resolve ties. Find the line each tie end's note is written in, and join a stop to the start that sounds into it, or that jumps to it over an ending. Mark the ties of an arpeggio written out before its chord.                                                                                                                                                                                                                    |
| `nextNotes.ts`                | Mark each tie that ends on the next event of its sequence, once each instrument has its own part.                                                                                                                                                                                                                                                                                                                                  |
| `slurs.ts`                    | Resolve slurs. Keep each voice's own slurs apart from the slurs that cross into another voice.                                                                                                                                                                                                                                                                                                                                     |
| `spanPairing.ts`              | Pair the starts and stops of a span in time order, by number, voice and staff. An end that an offset moves keeps the order it is written in.                                                                                                                                                                                                                                                                                       |
| `idGenerator.ts`              | Generate event, note, and kit component IDs.                                                                                                                                                                                                                                                                                                                                                                                       |
| `beams.ts`                    | Read a note's beam markers. Record each line's markers in a measure, and the primary beam it carries on or leaves open. Assemble beam groups. Report an inner beam that runs past the beams around it.                                                                                                                                                                                                                             |
| `directions.ts`               | Read a direction: its words, symbols and rehearsal marks as text, segnos and codas, and the wording that qualifies a dynamic or a hairpin. Give each other part to its reader. Once the part is read, keep a mark's voice only where two voices each state a mark of the same kind at one point.                                                                                                                                   |
| `directionPlace.ts`           | Read where a direction is: its offset, its staff, the side of the staff it is on, and the voice it names.                                                                                                                                                                                                                                                                                                                          |
| `dynamics.ts`                 | Read dynamic marks, including accents and marks spelled in letters or glyphs, and the wording before them.                                                                                                                                                                                                                                                                                                                         |
| `hairpins.ts`                 | Read the start and stop of a hairpin, and its niente circle.                                                                                                                                                                                                                                                                                                                                                                       |
| `octaveShifts.ts`             | Read the start and stop of an octave shift.                                                                                                                                                                                                                                                                                                                                                                                        |
| `metronome.ts`                | Read a metronome mark as a tempo.                                                                                                                                                                                                                                                                                                                                                                                                  |
| `sounds.ts`                   | Read a sound's Fine, jumps and tempo, and report its playback.                                                                                                                                                                                                                                                                                                                                                                     |
| `globalMeasures.ts`           | Hold the score's measure as each part states it and while the parts are merged. Compare two statements of a mark.                                                                                                                                                                                                                                                                                                                  |
| `mergeMeasures.ts`            | Merge the measures of each part into the score's, and report where the parts disagree.                                                                                                                                                                                                                                                                                                                                             |
| `measureRepeats.ts`           | Mark each measure a measure repeat sign starts a pattern on, once the part is read.                                                                                                                                                                                                                                                                                                                                                |
| `multimeasureRests.ts`        | Settle multi-measure rests: cut one past the last measure, drop one that starts inside another or spans a note, and choose one where parts state different spans.                                                                                                                                                                                                                                                                  |
| `graceMarks.ts`               | Find which note a mark is on, where it stands or starts among grace notes, and write that on the mark.                                                                                                                                                                                                                                                                                                                             |
| `restatedMarks.ts`            | Once the part is read, write a dynamic, octave shift or text stated twice at one place once.                                                                                                                                                                                                                                                                                                                                       |
| `graceColors.ts`              | Find the color the notes of each grace group share, once the part is read. Report a color they do not share.                                                                                                                                                                                                                                                                                                                       |
| `hiddenStaves.ts`             | Find the staves the source hides or drops through each system.                                                                                                                                                                                                                                                                                                                                                                     |
| `measureMarks.ts`             | Hold the marks the directions of a part state, by the measure each is drawn in, and find the measure an offset reaches.                                                                                                                                                                                                                                                                                                            |
| `nameChanges.ts`              | Find the names a part changes to, and what labels each system by them.                                                                                                                                                                                                                                                                                                                                                             |
| `systems.ts`                  | Find the measure each system starts at.                                                                                                                                                                                                                                                                                                                                                                                            |
| `jumps.ts`                    | Settle each D.C. and D.S. as plain, al Fine or al Coda. Refuse a jump unless the score draws exactly one segno, coda or Fine for it. Read a segno or coda at the point of its jump as part of the jump. Drop a jump to a segno or coda marked only for playback.                                                                                                                                                                   |
| `barlines.ts`                 | Read barlines and repeats. Move a repeat sign written on the far edge of a measure. Join each ending's start and stop across the part.                                                                                                                                                                                                                                                                                             |
| `partList.ts`                 | Read the part list: each part's names and instrument setup, and the part group edges.                                                                                                                                                                                                                                                                                                                                              |
| `part-groups.ts`, `print.ts`  | Read part groups and layout breaks.                                                                                                                                                                                                                                                                                                                                                                                                |
| `transposition.ts`            | Convert transposing parts to sounding pitch, spelled in the score's key past a flip point.                                                                                                                                                                                                                                                                                                                                         |
| `partTransposition.ts`        | Read `<transpose>`. Hold a part's transposition by staff and by place in time, and give the pitches and keys it sounds. Fix the one written out at the first pitched note in time. Report a change, staves that disagree, and a key written in another one before then.                                                                                                                                                            |
| `instrumentChanges.ts`        | Record which instrument plays each pitched note, by transposition and by `<instrument>`, and when. Give the stretches the part plays on one instrument each, where no two instruments sound at once. Report what the source states of its instruments and the split parts do not.                                                                                                                                                  |
| `splitParts.ts`               | Divide a part that changes instrument into a part for each instrument, joined by a performer. Start an instrument at the tuplet that holds its first note. Refuse a split where a tuplet, a tremolo, a group of grace notes or a measure repeat holds music of two instruments.                                                                                                                                                    |
| `cutMarks.ts`                 | Cut the beams, hairpins and octave shifts that run over a change of instrument, leave out the ties, and report each.                                                                                                                                                                                                                                                                                                               |
| `stretches.ts`                | Find the stretch on one instrument that a note, an event or a point of a measure is in.                                                                                                                                                                                                                                                                                                                                            |
| `sequenceItems.ts`            | Give the time an item of a sequence takes, and the notes it holds. Give sequences with their events, notes or grace groups changed.                                                                                                                                                                                                                                                                                                |
| `stringTunings.ts`            | Read how each staff's strings are tuned, by its details or by a scordatura, in time order, and give the part the tuning of the staff tuned first, at the pitches it sounds.                                                                                                                                                                                                                                                        |
| `steps.ts`                    | Count a pitch's height in diatonic steps and in half steps. Move a pitch by both. Read a step's name and an alteration in semitones.                                                                                                                                                                                                                                                                                               |
| `divisions.ts`, `duration.ts` | Read durations in divisions. Order what says how long a note lasts. Convert a duration back to a note value.                                                                                                                                                                                                                                                                                                                       |
| `writtenValues.ts`            | Read a note's written value, or recover it from its duration. Report a mismatch.                                                                                                                                                                                                                                                                                                                                                   |
| `noteValues.ts`               | Map MusicXML note-type names to model note values.                                                                                                                                                                                                                                                                                                                                                                                 |
| `numbers.ts`                  | Read whole and decimal numbers strictly, and check ranges.                                                                                                                                                                                                                                                                                                                                                                         |
| `color.ts`                    | Read MusicXML colors into MNX color strings.                                                                                                                                                                                                                                                                                                                                                                                       |
| `tables.ts`                   | Provide typed helpers for tables keyed by model unions.                                                                                                                                                                                                                                                                                                                                                                            |
| `collector.ts`                | Collect warnings, and sort them by the offset of their element in the source file.                                                                                                                                                                                                                                                                                                                                                 |
| `readingContext.ts`           | Say where the reader is, in the score, a part or a measure, and report a loss found there.                                                                                                                                                                                                                                                                                                                                         |
| `wording.ts`                  | Define dynamic wording. Hold wording until the mark it qualifies, and make text of wording that qualifies no mark.                                                                                                                                                                                                                                                                                                                 |
| `element.ts`                  | Track consumed XML content and report unhandled content.                                                                                                                                                                                                                                                                                                                                                                           |
| `unrepresentable.ts`          | Record notation that the pinned MNX schema cannot express.                                                                                                                                                                                                                                                                                                                                                                         |
| `state.ts`                    | Hold state shared across measures in a part.                                                                                                                                                                                                                                                                                                                                                                                       |
| `partCollector.ts`            | Define what a part gathers across its measures and settles once it is read.                                                                                                                                                                                                                                                                                                                                                        |
| `places.ts`                   | Define a place in the score by its measure, its position and which note there, compare places, and settle a place among grace notes as MNX states it.                                                                                                                                                                                                                                                                              |
| `unfinished.ts`               | Define the shapes of the model that the reader still fills in: the events, spaces, tuplets and grace groups of a measure, the melisma lines, the marks whose place, voice or wording is open, and the measures, parts and score that hold them.                                                                                                                                                                                    |
| `draft.ts`                    | Give a model shape without readonly, for a builder to fill.                                                                                                                                                                                                                                                                                                                                                                        |

### Reading context

Most functions of the reader take a `ReadingContext`. It holds the warnings and
the place being read: the location a warning gives, and the path a refusal
gives. A `MeasureContext` also holds the index of the measure in its part.

- The score, each part and each measure have a context of their own. A
  `PartContext` is made from the score's and the part id. A `MeasureContext` is
  made from the part's, the measure index and the measure's label. Both forms of
  the place come from these.
- The part list has contexts of its own. A warning about an entry names its part,
  and a refusal gives the path of the part list.
- A context never changes. What changes as the reader goes on is in `PartState`
  and the measure builder.
- A context holds only the place and the warnings. A function takes the context
  and, as parameters of their own, the other things it needs.
- A mark settled later keeps a `WrittenAt`, the location and the element. The
  code that settles it takes the warnings.

### Note assembly order

`notes.ts`, `noteTuplets.ts` and `rests.ts` call `MeasureBuilder` in `voices.ts`.
Chord members join an existing event through a separate path before group
opening. They do not open groups.

Each note gets a `VoiceLine`: the line of its voice it is written in. A note
gets it from `beginNote`, a grace note from `graceLine`, and a chord member from
the chord it joins. Every later call for that note goes through this line.

For a new event, the call order is:

1. Convert a tremolo group the note does not stop as plain notes. Then open tuplets, then tremolo groups.
2. Add the note to its voice.
3. Attach notation that refers to the event.
4. Close tremolo groups, then tuplets.

Preserve this order when changing note handling. Nested groups and chord
members depend on it.

### Settling order

Much of a score is known only after the notation that follows it is read. The
reader settles it in three phases. Each phase uses the result of the one before.

1. **Measure**: `finishedMeasure.ts` settles the rests, tuplets and sequences of
   a measure once its last element is read. The hairpin and octave shift stops in
   the measure then learn which event they cover.
2. **Part**: `settleMeasures` in `score.ts` runs each `PartCollector` once the
   last measure of the part is read.
3. **Score**: `readScore` in `score.ts` settles what the parts share once every
   part is read.

A measure that is still read holds its events, tuplets and grace groups as reader types
from `unfinished.ts`, which can change. The finished measure holds the model types.

The collectors of a part run in the order of the `settling` list. Part of that
order is a data dependency:

1. `SpannerResolver` adds the hairpins, the octave shifts, and the wording that
   qualifies no hairpin to their measures.
2. `DirectionVoices` drops the voice of each mark that does not need one,
   including the marks added in step 1.
3. `RestatedMarks` removes a mark that states what another one states. Two marks
   that differ only in a dropped voice are the same mark, so it runs after step 2.

`readPart` then writes the ties, the slurs and the colors of the grace groups that
the collectors settled. It makes new events for them, because the model does not
change. The ties cut at a change of instrument and the ties that end on the next
event are written the same way in the score phase.

The order also sets the order of the warnings about one element. The report sorts
all others by position. See [Errors and warnings](#errors-and-warnings).

The score phase runs in this order:

1. Settle the keys across the parts, and merge the global measures.
2. Settle the multi-measure rests and the jumps on the merged measures. Compare
   each `<sound tempo>` with the merged tempos.
3. Rename the part ids. The hidden staves and staff labels name parts, so they
   are settled after this.
4. Split each part that changes instrument.
5. Mark the ties that end on the next event, and settle the grace indexes. A
   split puts events next to each other, so this runs on the split parts.

A clef, a dynamic, a text or another mark that stands before all the grace notes at its
position has the grace index `'before all'` in the reader. MNX states no index
there, so `settleGraceIndex` in `places.ts` leaves it out. The model takes only a
number, so the compiler rejects a mark that is not settled. A clef and a staff line
count are settled with their measure, a tempo with the jumps, and the marks of a part
in step 5. A hairpin cut at a change of instrument needs to know whether it stands
before grace notes, so the marks of a part keep their reader types until then.

## Writer

The writer turns the finished score model into MNX and collects no warnings. `mnx.ts`
is its entry point, and the pipeline imports no other module of it.

The writer modules are:

| Module         | Responsibility                                                                                                                                                                                                                      |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mnx.ts`       | Write the document: its support flags, global measures, sounds and lyric lines, and each part with its measures, sequences, events and notes.                                                                                       |
| `layouts.ts`   | Write the layouts: the staff groups, the brace of a part with several staves, and the staff labels. Write a layout of its own for a system that hides or relabels staves. Say whether a score has pages, and where a system starts. |
| `scores.ts`    | Write the score with its multi-measure rests, pages, systems and staff changes. Write the performers.                                                                                                                               |
| `positions.ts` | Write a position in a measure. Give the id of a measure that something points at, and record which measures need one.                                                                                                               |

The global measures are written last, because everything written before them
decides which measures need an id.

## Errors and warnings

A `MusicXMLError` stops conversion. Causes include malformed XML, invalid
values, and score structures the converter cannot handle.

The error carries a document path and a source line when available.
Document-level errors can have an empty path and no line.
The conversion entry point adds the caller's `documentName`, if supplied.

Warnings allow conversion to continue. They report omitted notation,
source inconsistencies, and corrections made by the reader.
Each warning has a stable code and the available source context.
A warning about an element takes its element name and line from that element.

The report is sorted once, by the offset of each element in the source file. So
the reader can report a loss at any time, such as once every part is read.
Warnings at one offset keep the order they were added in. A warning with no
element of its own takes the offset of the most specific element known: a missing
`<divisions>` takes the element that needs it, and a key or time signature in
force on a measure takes the `<measure>` of its part. `read/collector.ts` states
this rule. The offset is not part of the public `ConversionWarning`.

`unsupported:` identifies a converter gap. `unrepresentable:` identifies a
limitation of the pinned MNX schema. Other prefixes identify source problems
or reported corrections.

These categories describe the current result. They do not guarantee that a
future release will produce the same warnings or refuse the same files.

`read/element.ts` records consumed children. The accessors in `xml/tree.ts`
record the attributes, elements and text they read, except inside a
look-ahead pass. The sweep uses the element record below a child that has no
reader of its own, and reports text that nothing read. Unhandled content is
reported through the warning system. Content handled elsewhere needs an
explicit exception.

The reader owns the unrepresentable-element registry because it has the XML
context needed for warnings. Registry entries must have a basis in the
vendored schema.

## Schema and validation

The vendored schema defines the accepted MNX output format.
Every conversion output in tests must validate against it.
The schema checks the form of an id, not its target. Tests also check that
every id reference in the output leads to an object. A beam must start in its
own measure, and may name events of the measures after it. A tie or slur must
name a target in its own part.
The library does not run schema validation during conversion.
The CLI provides optional validation through `--validate`.

`tests/schema-conformance.test.ts` checks:

- The public MNX types against the schema: each type's properties, which of
  them are required, and their enumerated values. A short list of properties
  the converter never writes is left out, each with the reason. The `id`,
  `_c`, and `_x` every object may take are checked once, not per type.
- The unrepresentable-element registry against schema capabilities, by name
  and by the concept each entry stands for.
- Each `unrepresentable:*` warning code against the schema fact it rests on.
- Generated-ID constraints against the schema's ID pattern.
- The reader's numeric limits against the schema's minimum and maximum values.
- Model enums against the corresponding MNX enums, with explicit exceptions.
- The id references the tests follow against every reference the MNX types hold.
- The staff numbers the tests read against every staff number the schema holds.

Follow the [schema update procedure](../schema/PROVENANCE.md) when changing the pin.
Review affected types, model values, reader behavior, writer output, and corpus results.

Corpus tests also compare pitches and measure lengths with the source.
They skip length comparisons for files with `inconsistent:duration` warnings.
Conversion refusals are distinct from crashes and failed output checks.

## Runtime and packaging

The core library supports browsers and Node. It uses no Node or DOM globals.
`tsconfig.json` omits those platform types. Dependency rules also prohibit
Node core imports in the library. `tests/isomorphic-artifact.test.ts` runs the
built library, with its dependencies, in a V8 context that holds no Node or
browser globals.

CI runs the test suite on Node 24 and on the lowest Node 22 version
that the `engines` field allows. `tests/node-versions.test.ts` checks the CI
versions against the `engines` field.

`tsconfig.test.json` adds Node types for tests and the CLI.
`pnpm typecheck` runs both configurations.

The library uses `@rgrove/parse-xml` for XML and `fflate` for archive extraction.
Both remain external dependencies in the builds.

The library builds to `dist/musicxml-to-mnx.js`. The CLI builds separately to
`dist/cli.js`, with its own shebang and no shared application chunks.
TypeScript declarations are emitted under `dist/types/`.
`scripts/prune-declarations.ts` then removes every declaration that
`index.d.ts` does not reach, so no internal module is shipped.
`tests/declarations-artifact.test.ts` checks the shipped set and compiles a
consumer against it.

The CLI's `--validate` runs a validator that Ajv generates from the vendored
schema at build time (`scripts/mnx-validator.ts`). The tests run the same
generated validator. Ajv itself is not bundled. Some schema keywords need one
of Ajv's runtime helpers. The command bundle inlines each helper the schema
needs. If it inlines any, the build writes their licence to
`THIRD_PARTY_NOTICES.txt`.

## Input handling and invariants

- The XML parser does not process DTDs or resolve external entities.
- Undefined entities cause parse errors.
- A document with elements nested more than 256 deep causes a `MusicXMLError`.
- XML text remains untrimmed. Readers use `trimmedText()` for numbers and keywords.
- Attribute objects have null prototypes.
- Raw bytes follow a byte-order mark (UTF-8 or UTF-16) first, then the encoding in the XML declaration, then UTF-8.
- The converter reads two declared encodings: UTF-8 and windows-1252. ISO-8859-1 and US-ASCII labels decode as windows-1252, as the Encoding Standard maps them. A UTF-16 label with no byte-order mark decodes as UTF-8.
- Any other declared encoding causes a `MusicXMLError`. A document read as UTF-8 that is not valid UTF-8 also causes one.
- Archive extraction selects the score named by the container listing.
- If the listing does not identify an existing entry, a single XML score file can be used instead.
- Raw input length and selected entries' declared sizes are checked against `100 * 1024 * 1024`.

The length check uses bytes for byte input and archive sizes.
It uses UTF-16 code units for string input.
The whole-document pipeline also allocates an XML tree, score model, and MNX output.

## Performance checks

`tests/performance.test.ts` compares conversion times at two sizes for
measure count, part count, and notes per measure. It checks for excessive
growth in runtime rather than a fixed conversion speed.

`pnpm bench` measures individual pipeline stages and complete conversions.
