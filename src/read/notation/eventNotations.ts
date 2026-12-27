// The notations a note writes that MNX states on the event rather than on
// the note: its marks, its fermata, a two-note tremolo and a tuplet bracket.
// Every note of a chord writes its own. chordNotes.ts says which one counts, and
// asks here whether two of them say the same.

import type { BowDirectionMarking, MarkingKind } from '../../model/score.js'
import type { WarningCode } from '../../warnings.js'
import type { XmlElement } from '../../xml/parse.js'
import {
  attribute,
  child,
  children,
  peeking,
  readWholeElement,
  trimmedText,
} from '../../xml/tree.js'
import { isPresentationAttribute } from '../shared/element.js'
import type { ElementReader } from '../shared/element.js'
import { parseWholeNumber } from '../shared/numbers.js'
import { entriesOf } from '../shared/tables.js'
import type { ReadingContext } from '../shared/readingContext.js'

/**
 * One notation a note writes on its event. `block` is the reader that
 * accounts for the element, and `notations` is the <notations> block that
 * holds it.
 */
export type EventNotation = {
  readonly found: XmlElement
  readonly block: ElementReader
  readonly notations: ElementReader
} & (
  | {
      readonly kind:
        Exclude<MarkingKind, 'bowDirection'> | 'fermata' | 'multiNoteTremolo' | 'tuplet'
    }
  | { readonly kind: 'bowDirection'; readonly direction: BowDirectionMarking['direction'] }
)

// MusicXML's <articulations> children, in MNX's spelling. A caesura is read
// apart, because it states no side. Everything else MusicXML allows there has
// no home in event-markings and stays unread, which is what reports it,
// except a doit, falloff, scoop or plop, which a note's markings hold and
// readNoteMarkings reads. A tremolo is not an articulation: it is written among
// the ornaments, and read with the beam count it needs. Keyed by the mark, so
// the compiler demands an entry for every kind the model holds. A detached
// legato is drawn as a tenuto line and a staccato dot, so it is both marks.
const ARTICULATIONS: Record<
  Exclude<MarkingKind, 'tremolo' | 'bowDirection' | 'caesura'>,
  readonly string[]
> = {
  accent: ['accent'],
  staccato: ['staccato', 'detached-legato'],
  staccatissimo: ['staccatissimo'],
  tenuto: ['tenuto', 'detached-legato'],
  spiccato: ['spiccato'],
  stress: ['stress'],
  unstress: ['unstress'],
  softAccent: ['soft-accent'],
  strongAccent: ['strong-accent'],
  // MusicXML files a breath mark among the articulations; MNX states it
  // beside them, under its own name.
  breath: ['breath-mark'],
}

// MusicXML's bow marks, keyed by the way the bow travels, which is what MNX
// states. Keyed by the model's own direction, so a direction the model gains
// with no element here does not compile.
const BOW_DIRECTIONS: Record<BowDirectionMarking['direction'], string> = {
  up: 'up-bow',
  down: 'down-bow',
}

/** Whether a <tremolo> marks one end of a tremolo written across two notes. */
export function endsTwoNoteTremolo(tremolo: XmlElement): boolean {
  const type = attribute(tremolo, 'type')
  return type === 'start' || type === 'stop'
}

/**
 * The event notations a note writes, block by block. The marks come in a
 * fixed order rather than the source's, because MNX keys them by name, so a
 * note carries at most one of each and the order they were written in is not
 * part of what it says. The bow marks are the exception, below. Nothing is
 * read here: each reader of a notation accounts for what it takes.
 */
export function readEventNotations(notations: readonly ElementReader[]): readonly EventNotation[] {
  const written: EventNotation[] = []
  for (const block of notations) {
    for (const articulations of block.blocks('articulations')) {
      for (const [kind, names] of entriesOf(ARTICULATIONS)) {
        for (const found of names.flatMap((name) => children(articulations.element, name))) {
          written.push({ kind, found, block: articulations, notations: block })
        }
      }
      for (const found of children(articulations.element, 'caesura')) {
        written.push({ kind: 'caesura', found, block: articulations, notations: block })
      }
    }

    // MusicXML files the bow marks under <technical>, away from the
    // articulations; MNX states them beside the rest of the marks. The other
    // playing instructions there stay unread, which is what reports them.
    // Two elements share the one MNX key, unlike the articulations above, so
    // they are read in the order the source wrote them, which is what says
    // which mark is kept.
    for (const technical of block.blocks('technical')) {
      for (const found of technical.element.children) {
        for (const [direction, name] of entriesOf(BOW_DIRECTIONS)) {
          if (found.name === name) {
            const kind = 'bowDirection'
            written.push({ kind, direction, found, block: technical, notations: block })
          }
        }
      }
    }

    // A tremolo on one note is drawn as beams across its stem, and MNX
    // states it with the other marks. One written across two notes is a
    // pair of events rather than a mark, and its start and stop markers say
    // which end of the pair the note is.
    for (const ornaments of block.blocks('ornaments')) {
      for (const found of children(ornaments.element, 'tremolo')) {
        const kind = endsTwoNoteTremolo(found) ? 'multiNoteTremolo' : 'tremolo'
        written.push({ kind, found, block: ornaments, notations: block })
      }
    }

    // MusicXML allows a <notations> to carry several fermatas, one per staff
    // of a part, and several tuplet markers, as when two nested tuplets
    // start on the same note.
    for (const found of children(block.element, 'fermata')) {
      written.push({ kind: 'fermata', found, block, notations: block })
    }
    for (const found of children(block.element, 'tuplet')) {
      written.push({ kind: 'tuplet', found, block, notations: block })
    }
  }
  return written
}

/** The elements written for one kind of event notation, in order. */
export function writtenFor(
  written: readonly EventNotation[],
  kind: EventNotation['kind'],
): readonly EventNotation[] {
  return written.filter((notation) => notation.kind === kind)
}

/**
 * MNX keys the marks by name, so a second of one kind on a note has no home.
 * `earlier` holds the elements reported already, because a detached legato is
 * two marks.
 */
export function reportSecondMark(
  kind: MarkingKind,
  found: XmlElement,
  earlier: Set<XmlElement>,
  context: ReadingContext,
): void {
  if (earlier.has(found)) return
  earlier.add(found)
  if (found.name === 'detached-legato') {
    context.reportWhole(
      'unrepresentable:marking',
      'An event carries a <detached-legato> and a tenuto or a staccato beside it, and MNX ' +
        'states one of each kind. The first is the one converted.',
      found,
    )
    return
  }
  context.reportWhole(
    'unrepresentable:marking',
    kind === 'bowDirection'
      ? 'An event carries more than one bow mark, and MNX states one direction. ' +
          'The first is the one converted.'
      : `An event carries more than one <${found.name}>, and MNX states one of each ` +
          'kind. The first is the one converted.',
    found,
  )
}

interface WrittenDefaults {
  readonly attributes?: Readonly<Record<string, string>>
  /** The text an empty element states, given its attributes. */
  readonly text?: (attributes: Readonly<Record<string, string | undefined>>) => string
}

// What MusicXML takes an element to state where the source leaves it out.
const WRITTEN_DEFAULTS: Readonly<Partial<Record<string, WrittenDefaults>>> = {
  // An empty <fermata> is a normal one, and one stating no type is upright.
  fermata: { text: () => 'normal', attributes: { type: 'upright' } },
  // An empty <caesura> is a normal one.
  caesura: { text: () => 'normal' },
  // A strong accent points up unless it states otherwise.
  'strong-accent': { attributes: { type: 'up' } },
  // A tremolo is on one note unless it states otherwise. An empty one draws
  // three beams, and an unmeasured one none.
  tremolo: {
    attributes: { type: 'single' },
    text: ({ type }) => (type === 'unmeasured' ? '0' : '3'),
  },
  // A marker stating no number is tuplet 1, and it shows the played count
  // and no note value.
  tuplet: { attributes: { number: '1', 'show-number': 'actual', 'show-type': 'none' } },
}

/**
 * Everything an element states: its name, its text, its attributes and its
 * children, with the defaults MusicXML gives what is left out. A count is
 * compared as a number. Where each note's element is drawn is its own, so
 * the attributes placing it are left out.
 */
function statedForm(found: XmlElement): unknown[] {
  const defaults = WRITTEN_DEFAULTS[found.name]
  const stated = { ...defaults?.attributes, ...found.attributes }
  const names = Object.keys(stated)
    .filter((name) => !isPresentationAttribute(name))
    .sort()
  // Compared, not read: the reader of the note accounts for the element.
  const text = peeking(() => trimmedText(found))
  const count = parseWholeNumber(text)
  return [
    found.name,
    count === undefined ? text || defaults?.text?.(stated) : String(count),
    names.map((name) => [name, stated[name]]),
    found.children.map(statedForm),
  ]
}

// Whether the <notations> block holding a notation is drawn.
function printObject(notation: EventNotation): string {
  return notation.notations.element.attributes['print-object'] ?? 'yes'
}

/**
 * Whether one note's notation states what another's does. A tuplet stop
 * names the bracket it closes and states nothing else, since a bracket is
 * drawn as its start says.
 */
export function statesSame(one: EventNotation, other: EventNotation): boolean {
  if (one.kind === 'tuplet' && one.found.attributes['type'] === 'stop') return true
  return (
    printObject(one) === printObject(other) &&
    JSON.stringify(statedForm(one.found)) === JSON.stringify(statedForm(other.found))
  )
}

// The report for a note of a chord that writes a notation another way than
// the note it joins, by what MNX states it as.
const DISAGREEMENTS: Record<
  'marking' | 'fermata' | 'multiNoteTremolo' | 'tuplet',
  { code: WarningCode; ending: string }
> = {
  marking: {
    code: 'inconsistent:marking',
    ending: "MNX states the marks on the event, and the chord's own are the ones converted.",
  },
  fermata: {
    code: 'inconsistent:fermata',
    ending: "MNX states the fermata once for the chord, and the chord's own is the one converted.",
  },
  multiNoteTremolo: {
    code: 'inconsistent:tremolo',
    ending: "MNX states the tremolo once for the chord, and the chord's own is the one converted.",
  },
  tuplet: {
    code: 'inconsistent:tuplet',
    ending: "MNX states the tuplet once for the chord, and the chord's own is the one converted.",
  },
}

/**
 * Reads what a tuplet stop states of its bracket. The tuplet is drawn as its
 * start says, so the drawing and the ratio on a stop are read only for the
 * record. MusicXML allows at most one <tuplet-actual> and one <tuplet-normal>
 * in a <tuplet>.
 */
export function readStopRecord(stop: XmlElement): void {
  for (const name of [
    'type',
    'number',
    'placement',
    'bracket',
    'show-number',
    'show-type',
    'line-shape',
  ]) {
    attribute(stop, name)
  }
  for (const name of ['tuplet-actual', 'tuplet-normal']) {
    const portion = child(stop, name)
    if (portion) readWholeElement(portion)
  }
}

/**
 * Reports a notation of a note that joins a chord, where the chord's own note
 * writes it another way or, unless `chordWritesOne`, not at all.
 */
export function reportDisagreement(
  kind: EventNotation['kind'],
  found: XmlElement,
  chordWritesOne: boolean,
  context: ReadingContext,
): void {
  const reported =
    kind === 'fermata' || kind === 'multiNoteTremolo' || kind === 'tuplet' ? kind : 'marking'
  const { code, ending } = DISAGREEMENTS[reported]
  context.reportWhole(
    code,
    (chordWritesOne
      ? `A note of a chord carries a <${found.name}> another way than the note it joins. `
      : `A note of a chord carries a <${found.name}> the note it joins does not. `) + ending,
    found,
  )
}
