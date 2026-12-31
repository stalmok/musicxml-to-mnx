# musicxml-to-mnx

Convert [MusicXML](https://www.w3.org/2021/06/musicxml40/) to
[MNX](https://mnx.formats.music/docs/), the JSON music notation format from
the W3C Music Notation Community Group.

musicxml-to-mnx is a TypeScript library for browsers and Node, with a Node command-line
interface. It reads XML documents and compressed `.mxl` files.

**Pre-1.0:** MNX is a draft. Output follows a pinned schema snapshot.
The API and output types can change.

## Install

```bash
npm install musicxml-to-mnx
```

The package supports Node `^22.13.0 || >=24`.
The library also runs in browsers.

## Use

```ts
import { convertMusicXML } from 'musicxml-to-mnx'

const { mnx, warnings } = convertMusicXML(musicXmlSource)

console.log(JSON.stringify(mnx, null, 2))

for (const warning of warnings) {
  console.warn(`${warning.code}: ${warning.message}`, warning.context)
}
```

Pass XML as a `string`, or pass file bytes as a `Uint8Array`.
A Node `Buffer` is also accepted:

```ts
import { readFileSync } from 'node:fs'
import { convertMusicXML } from 'musicxml-to-mnx'

const { mnx, warnings } = convertMusicXML(readFileSync('song.mxl'))
```

Byte input can contain UTF-8 XML, UTF-16 XML with a byte-order mark, or an
`.mxl` archive. XML that declares ISO-8859-1, US-ASCII or windows-1252 decodes
as windows-1252. XML that declares UTF-16 but has no byte-order mark decodes as
UTF-8. Other declared encodings, and a document read as UTF-8 that is not valid
UTF-8, throw a `MusicXMLError`.

Use `scoreName` to name the MNX score rendering. Its default is `"Score"`.
Use `documentName` to identify the source in error messages:

```ts
const { mnx, warnings } = convertMusicXML(source, {
  scoreName: 'Erlkönig',
  documentName: 'Erlkönig.mxl',
})
```

Conversion is synchronous and processes the whole document in memory.
It returns no partial result when it throws.

## Errors and warnings

Malformed input and unsupported score structures can cause a `MusicXMLError`.
For example, the converter rejects `score-timewise` documents.

```ts
import { convertMusicXML, MusicXMLError } from 'musicxml-to-mnx'

try {
  const result = convertMusicXML(source)
  console.log(result.mnx)
} catch (error) {
  if (!(error instanceof MusicXMLError)) throw error
  console.error(error.message, error.path, error.line)
}
```

`path` contains document path segments. `line` is present when known.
`document` is the `documentName` you passed, if any.
`detail` contains the error message without its location.

When conversion can continue, warnings report omitted notation and source
problems. Report notation lost without a warning as a bug.

Each `ConversionWarning` has these fields:

| Field       | Contents                                                          |
| ----------- | ----------------------------------------------------------------- |
| `code`      | A stable warning code.                                            |
| `message`   | A description of the problem.                                     |
| `element`   | The affected MusicXML element, when applicable.                   |
| `attribute` | The affected attribute, when applicable.                          |
| `context`   | Part ID, one-based measure position, and source line, when known. |

The measure position counts measures within the part. A pickup labelled `0`
can therefore have warning position `1`.

Warnings are in the order of their elements in the source file. A warning
without an element of its own takes the position of the closest element known.
For example, parts in different keys are reported at the measure of the part
that differs.

Warning prefixes identify three categories:

| Prefix                                                                | Meaning                                    | Helper                  |
| --------------------------------------------------------------------- | ------------------------------------------ | ----------------------- |
| `unsupported:`                                                        | A gap in the converter.                    | `isConverterGap(code)`  |
| `unrepresentable:`                                                    | A limitation of the pinned MNX format.     | `isFormatLimit(code)`   |
| `inconsistent:`, `missing:`, `unresolved:`, `unclosed:`, `redundant:` | A source problem or a reported correction. | `isSourceProblem(code)` |

`categoryOf(code)` returns the category as `'converter-gap'`, `'format-limit'` or `'source-problem'`.
`WARNING_CODES` lists every warning code.

An empty warning array means no loss was detected.
It is not an independent proof that the output preserves every source detail.

Converter gaps can help prioritize files for another conversion:

```ts
import { isConverterGap } from 'musicxml-to-mnx'

const hasConverterGap = warnings.some((warning) => isConverterGap(warning.code))
```

Bug fixes can also change other warnings or resolve earlier refusals.
Review release changes before choosing which files to convert again.

For comparisons between runs, use `code`, `element`, and `attribute` together.
Generic codes such as `unsupported:element` cover more than one kind of notation.

## Command line

The package provides a `musicxml-to-mnx` command. Run it with `npx` or
`pnpm exec`:

```bash
npx musicxml-to-mnx song.mxl
npx musicxml-to-mnx scores/*.musicxml -o out/
npx musicxml-to-mnx song.mxl --validate --report losses.json
npx musicxml-to-mnx scores/*.mxl --fail-on-loss
```

The command reads `.musicxml`, `.xml`, and `.mxl` files.
It writes `<basename>.mnx` beside each input, or into the directory set by `-o`.
Input, output and report paths follow the file system: a link is followed
before a `..` after it is applied. Windows removes each `..` first. A `..` after
an output or report directory that does not exist yet goes back to its parent,
and that directory is not made.
`musicxml-to-mnx to-mnx` is equivalent to `musicxml-to-mnx`.

| Option                    | Effect                                                           |
| ------------------------- | ---------------------------------------------------------------- |
| `-o`, `--out <directory>` | Select the output directory.                                     |
| `--validate`              | Check output against the vendored MNX schema.                    |
| `--report <file>.json`    | Write warnings for converted files as JSON, keyed by input path. |
| `--fail-on-loss`          | Exit with code 3 if any conversion reports warnings.             |
| `-h`, `--help`            | Print help.                                                      |
| `-v`, `--version`         | Print the version.                                               |

Input-read, conversion and output-write errors are reported per file.
Processing then continues with the remaining inputs. The report is written
after every output, and a report that cannot be written fails the run.
The command never overwrites an input. An output that would overwrite an input
or an earlier output is skipped, and the run fails. An output replaces a file
or link at its path, unless it is an input. A glob such as `scores/*` also
matches earlier outputs, which then count as inputs. Name the score extensions,
as in `scores/*.mxl`.

These are usage errors, and nothing is written:

- An empty `--out` or `--report`, or either option given twice.
- A report whose name does not end in `.json`.
- A report that names an input, a directory, the `--out` directory or a
  directory above it.
- A report whose path runs through an output, as in `song.mnx/report.json`, or through
  another file.

Where the file system ignores letter case, two names that differ only in case
count as one name. They also do in a directory where no entry shows whether it
ignores case, such as an empty one.

| Exit code | Meaning                                                                         |
| --------- | ------------------------------------------------------------------------------- |
| `0`       | All files converted. With `--fail-on-loss`, none reported warnings.             |
| `1`       | A file failed or was skipped, validation failed, or the report was not written. |
| `2`       | Command usage error. Nothing is written.                                        |
| `3`       | `--fail-on-loss` detected warnings, and nothing else failed.                    |

The report contains warnings, not a complete failure log.
Check the exit code and command output as well.

## What converts

Support includes the following notation. Some forms require warnings or
cause the converter to reject a document.

| Area                 | Supported notation                                                                                                                                                                                                                            |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Notes and rhythm     | Notes, rests, chords, dots, multiple voices, tuplets, nested tuplets, grace groups, and tremolos.                                                                                                                                             |
| Staff notation       | Clefs and clef changes, staff line counts, key signatures, the color of a clef or a key, time signatures, accidentals, noteheads, parentheses around notes and rests, and stem directions.                                                    |
| Connections          | Beams, secondary beams, hooks, ties, slurs, and octave shifts.                                                                                                                                                                                |
| Expression           | Dynamics, più and meno marks, hairpins, metronome marks, articulations, bow marks, breath marks, caesuras, fermatas, rolled chords, and scoops, plops, doits and falloffs.                                                                    |
| Structure            | Barlines, repeats, endings, segno and coda signs, Fine, D.C., D.S. and to-coda jumps, measure repeats, and multi-measure rests.                                                                                                               |
| Parts and layout     | Part names and group names as displayed, part names that change at a system, staff groups, multiple staves, staves hidden in a system, cross-staff events, system breaks, and page breaks.                                                    |
| Instruments and text | Transposing instruments, instrument changes, instrument names, percussion kits, string tunings, strings and frets, lyrics by verse with extender lines, the label and language of a verse, text directions with symbols, and rehearsal marks. |

Durations use exact fractions. The reader follows MusicXML's `<backup>` and
`<forward>` cursor movements. Gaps in a voice and hidden rests become MNX
spaces. A hidden rest that carries a mark, such as a fermata, is drawn, with a
warning.

Important limits include:

- The converter keeps the notation, not the exact look of the page. Fonts and the exact positions of elements are omitted with no warning. Page size, margins and the distances between systems produce `unrepresentable:` warnings.
- Pedal marks and ornaments have no home in MNX, apart from the tremolo. They produce `unrepresentable:` warnings. A text direction keeps its words, staff and placement. A text, a dynamic or an octave shift keeps the voice its direction names only where two voices each state a mark of the same kind (two levels, two hairpins, two texts or two octave shifts) at one point on a staff. A rehearsal mark converts the same way. Their color, enclosure and text decoration produce `unrepresentable:` warnings. MNX has no box for a rehearsal mark. Words beside a jump or a Fine that the direction's `<sound>` states are that mark's drawing. They are reported, not written as text.
- Chord symbols and figured bass have no home in MNX. They produce `unrepresentable:` warnings.
- MNX states a color on a key signature, a clef, a segno, a coda, a Fine, an ending and a grace group. A color on a note, a time signature, a lyric or a slur produces an `unrepresentable:` warning.
- A dynamic, text, tempo or hairpin that an `<offset>` carries over a barline goes into the measure it is drawn in, up to two measures away. A jump, a segno, a coda, a Fine and a rehearsal mark stay in the measure they are written in, with a warning. So does a mark carried over a break between two systems.
- A staff hidden or dropped through a whole system is left out of the layout of that system. A staff hidden or dropped through part of a system is drawn, with a warning.
- A part name that changes labels the staves from the next system on. Where the source states no system after the change, the name is not converted, with a warning.
- Playback-only `<sound>` tempo is omitted with a warning unless a matching metronome mark already carries it.
- A tie stated by `<tie>` with no `<tied>` on either note is not drawn in the source. It is omitted with a warning.
- A score with a transposing part is written as a written-pitch score (`useWritten`), as MusicXML draws it, unless the source states `<concert-score>`.
- A part that changes instrument becomes one MNX part for each instrument, joined by a performer. The change can be inside a measure. A tie over it is left out, and a beam, a hairpin or an octave shift is cut there, each with a warning. A part that cannot be split, such as one whose instruments play at once, produces a warning. So do differing staff transpositions.
- Grace-note time amounts produce warnings. Grace notes with an unbracketed tuplet ratio cause a refusal.
- A note, cue note or rest with no `<duration>` causes a refusal, unless it is a grace note. MusicXML requires one.
- Composite meters such as `3+2/8` cause a refusal.
- A part with a different number of measures from the other parts causes a refusal.
- A measure that lasts longer than its time signature causes a refusal. MNX treats one as an error.
- A D.S., to-coda or al Fine jump causes a refusal unless the score draws exactly one segno, coda or Fine for it.
  A segno or coda at the point of its jump, as in "To Coda", is part of the jump and does not count.
  A jump to a segno or coda that the score marks only for playback is omitted with a warning.

## Testing with real scores

The corpus tests check schema validity, pitches by measure and voice, and
measure lengths against the source. They distinguish conversion refusals
from crashes and failed output checks. Another test takes content out of the
vendored scores piece by piece, and fails where neither the output nor the
warnings change and the test does not list the reason.

Where a note has `inconsistent:duration`, the tests skip the measure-length
comparison for its voice in that measure. The note keeps a written value that
differs from its source duration. Schema and pitch checks still run.

These comparisons run in the test suite. The library does not run them
during conversion. The CLI's `--validate` option checks schema validity only.

The following are previously recorded results, not results from a fresh run.
Counts are from December 2026.
A converted file can still have warnings.

| Corpus                                                                             | Files  | Converted |
| ---------------------------------------------------------------------------------- | ------ | --------- |
| [OpenScore Lieder](https://github.com/OpenScore/Lieder)                            | 1,462  | 1,429     |
| [Unofficial MusicXML Test Suite](https://github.com/cuthbertLab/musicxmlTestSuite) | 150    | 144       |
| [MusicXML example set](https://www.musicxml.com/music-in-musicxml/example-set/)    | 36     | 34        |
| [PDMX](https://zenodo.org/records/15571083), random sample                         | 20,000 | 18,390    |
| [music21 bundled corpus](https://github.com/cuthbertLab/music21)                   | 654    | 634       |
| [CPDL](https://www.cpdl.org), random sample                                        | 2,000  | 1,439     |

The regular suite includes 600 vendored Lieder songs, one PDMX score and seven feature files.
CI runs the vendored songs when the converter changes, and the full Lieder corpus weekly and on demand against its latest state.
See the [corpus source notes](tests/corpus/PROVENANCE.md) for selection and licensing details.

## Input handling

The XML parser does not resolve external entities or process DTDs.
Undefined entities cause parse errors.
A document with elements nested more than 256 deep is refused.
A score with more than 256 part groups or more than 256 tuplets open at once is refused.

The converter limits raw input length and selected archive entries to
`100 * 1024 * 1024`. Raw byte input and declared archive sizes are measured
in bytes. String input is measured in UTF-16 code units.

Archive extraction reads the container listing and the score it identifies.
If the listing does not identify an existing entry, a single XML score file
can be used instead.
Conversion still requires memory for the XML tree, internal model, and output.

## MNX schema

Output types target the vendored schema at `schema/mnx-schema.json`.
The [schema source notes](schema/PROVENANCE.md) record its commit and checksum.
The package exports the schema, so you can validate output against the same pin:

```js
import schema from 'musicxml-to-mnx/schema/mnx-schema.json' with { type: 'json' }
```

Every conversion output in tests must validate against that schema.
The package exports the MNX output types, including `MNXDocument`.
A schema update can change these types and the generated output.

## Development

Use Node 24, as specified in `.nvmrc`, and the pnpm version pinned in `package.json`.
The `engines` field in `package.json` is the Node range the package supports, and `pnpm install` refuses a Node outside it.
Development needs Node 22.18 or later, because `build`, `format`, `format:check` and `compare-output` run TypeScript files with Node directly.

```bash
pnpm install
pnpm hooks:install
pnpm typecheck
pnpm lint
pnpm deps:check
pnpm format:check
pnpm test:coverage
pnpm build
```

`pnpm test:coverage` enforces 98% coverage thresholds.
`pnpm bench` measures pipeline stages and complete conversions.
`pnpm test:mutation` runs Stryker over all shipped source. A full run takes about two and a
quarter hours on four CPUs.

Read the [architecture](docs/architecture.md) and [working conventions](AGENTS.md)
before changing the converter.

## License

[MIT](LICENSE). Vendored scores and schema have separate source and license notes linked above.
