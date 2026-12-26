// Finds source content that changes neither the output nor the report when it
// is taken out. The reader counts a value as converted once it is read, so the
// loss report cannot see a value that is read and then not used.

import { MusicXMLError } from '../../src/errors.js'
import { InexactFractionError } from '../../src/fraction.js'
import { WarningCollector } from '../../src/read/shared/collector.js'
import { isPresentationAttribute } from '../../src/read/shared/element.js'
import { readScore } from '../../src/read/score.js'
import type { ConversionWarning } from '../../src/warnings.js'
import { writeMnx } from '../../src/write/mnx.js'
import { parseXmlRoot } from '../../src/xml/parse.js'
import type { XmlElement } from '../../src/xml/parse.js'
import type { Song } from './corpus.js'

/**
 * Kinds of content that may change nothing, and why.
 *
 * A kind is written `note/type=quarter` for an element, under its parent, and
 * `notations/slur[start]@placement=below` for an attribute. The brackets hold
 * the element's type. The parentheses hold what a direction holds, or tell a
 * later note of a chord. A value is given only where it is a keyword or a small
 * number. A `*` stands for any
 * text.
 */
export interface AcceptedSilence {
  readonly reason: string
  readonly kinds: readonly string[]
  /**
   * The kinds that state the same thing in the same measure, in any part. The
   * kind itself is always one of them. With all of them out but the piece,
   * taking the piece out too must change something, or it is not accepted.
   */
  readonly restatedBy?: readonly string[]
  /** Whether only the note, or other child of the measure, that holds the piece restates it. */
  readonly inSameNote?: boolean
  /** The one song the kinds are accepted in, where they must change something in others. */
  readonly song?: string
}

/** One piece of a song: an element, or one attribute of it. */
interface Piece {
  readonly kind: string
  readonly element: XmlElement
  readonly attribute: string | undefined
  /** The elements the piece is in, from the root's child down to its own. */
  readonly chain: readonly XmlElement[]
  /** The index of the measure that holds the piece, if one does. */
  readonly measure: number | undefined
}

export interface ProbeResult {
  /** How many kinds of content were probed. */
  readonly kinds: number
  /** The silent pieces nothing accepts, each with its kind, song and line. */
  readonly unaccepted: readonly string[]
  /** The accepted kinds no silent piece has. */
  readonly unused: readonly string[]
}

// Text and attributes the source writes in words of its own.
const FREE_TEXT: ReadonlySet<string> = new Set([
  'words',
  'text',
  'display-text',
  'part-name',
  'part-abbreviation',
  'group-name',
  'group-abbreviation',
  'instrument-name',
  'instrument-abbreviation',
  'rehearsal',
])
const FREE_ATTRIBUTES: ReadonlySet<string> = new Set(['color', 'name', 'tempo'])

const KEYWORD = /^[a-z][A-Za-z0-9-]*$/

const textValue = (written: string): string =>
  KEYWORD.test(written) || /^[01]$/.test(written) ? `=${written}` : ''

const attributeValue = (written: string): string =>
  KEYWORD.test(written) || /^\d{1,2}$/.test(written) ? `=${written}` : ''

/** An element's name, with what tells its use apart from another one's. */
function labelOf(element: XmlElement): string {
  if (element.name === 'direction') {
    const holds = element.children.flatMap((held) => {
      if (held.name === 'direction-type') return held.children.map(labelOf)
      if (held.name === 'sound') return Object.keys(held.attributes).map((name) => `sound@${name}`)
      return []
    })
    return `direction(${[...new Set(holds)].sort().join(' ')})`
  }
  if (element.name === 'note') {
    return element.children.some(({ name }) => name === 'chord') ? 'note(chord)' : 'note'
  }
  const type = element.attributes['type']
  return type !== undefined && KEYWORD.test(type) ? `${element.name}[${type}]` : element.name
}

/** Every piece of a song below its root. */
function piecesOf(root: XmlElement): Piece[] {
  const found: Piece[] = []
  const visit = (
    parent: XmlElement,
    above: readonly XmlElement[],
    within: number | undefined,
  ): void => {
    parent.children.forEach((element, index) => {
      const chain = [...above, element]
      const measure = parent.name === 'part' ? index : within
      const under = parent.name === 'note' ? labelOf(parent) : parent.name
      const named = `${under}/${labelOf(element)}`
      const value = FREE_TEXT.has(element.name) ? '' : textValue(element.rawText.trim())
      // What a <notations> holds is probed by itself.
      if (element.name !== 'notations') {
        found.push({ kind: `${named}${value}`, element, attribute: undefined, chain, measure })
      }
      for (const [attribute, written] of Object.entries(element.attributes)) {
        if (isPresentationAttribute(attribute)) continue
        const free = FREE_ATTRIBUTES.has(attribute) || element.name === 'measure'
        const stated = free ? '' : attributeValue(written)
        const kind = `${named}@${attribute}${stated}`
        found.push({ kind, element, attribute, chain, measure })
      }
      visit(element, chain, measure)
    })
  }
  visit(root, [], undefined)
  return found
}

function byKind(pieces: readonly Piece[]): Map<string, Piece[]> {
  const found = new Map<string, Piece[]>()
  for (const piece of pieces) {
    const others = found.get(piece.kind)
    if (others) others.push(piece)
    else found.set(piece.kind, [piece])
  }
  return found
}

/** Whether one piece is the other, or an element the other is in or on. */
const holds = (one: Piece, other: Piece): boolean =>
  one === other || (one.attribute === undefined && other.chain.includes(one.element))

/** What to leave out of a copy: whole elements, and attributes by element. */
type Without = ReadonlyMap<XmlElement, 'whole' | ReadonlySet<string>>

function without(pieces: readonly Piece[]): Without {
  const out = new Map<XmlElement, 'whole' | Set<string>>()
  for (const { element, attribute } of pieces) {
    const already = out.get(element)
    if (attribute === undefined || already === 'whole') out.set(element, 'whole')
    else out.set(element, new Set([...(already ?? []), attribute]))
  }
  return out
}

/**
 * A copy of the tree with some of it left out. Every element is new, because
 * the reader records what it read by the element's identity.
 */
function copyOf(element: XmlElement, leftOut: Without): XmlElement {
  const children = element.children
    .filter((held) => leftOut.get(held) !== 'whole')
    .map((held) => copyOf(held, leftOut))
  const names = leftOut.get(element)
  if (names === undefined || names === 'whole') return { ...element, children }
  const attributes = Object.assign(
    Object.create(null) as Record<string, string>,
    Object.fromEntries(Object.entries(element.attributes).filter(([name]) => !names.has(name))),
  )
  return { ...element, attributes, children }
}

interface Conversion {
  /** The output and the report, or the refusal, as text to compare. */
  readonly outcome: string
  readonly warnings: readonly ConversionWarning[]
  readonly refused: boolean
}

/** Throws where the converter crashes, which is not a refusal. */
function convertWithout(root: XmlElement, pieces: readonly Piece[]): Conversion {
  const collector = new WarningCollector()
  try {
    const mnx = writeMnx(readScore(copyOf(root, without(pieces)), collector), {})
    const warnings = collector.list()
    return { outcome: JSON.stringify([mnx, warnings]), warnings, refused: false }
  } catch (error) {
    const refusal = error instanceof MusicXMLError || error instanceof InexactFractionError
    if (!refusal) throw error
    return { outcome: String(error), warnings: [], refused: true }
  }
}

/**
 * The song cut to its first measure and the ones around `measure`, in every
 * part. Converting it takes a fraction of the time the song does.
 */
function excerptOf(root: XmlElement, measure: number): XmlElement {
  const kept = (index: number): boolean =>
    index === 0 || (index >= measure - 1 && index <= measure + 2)
  const children = root.children.map((part) =>
    part.name === 'part' ? { ...part, children: part.children.filter((_, at) => kept(at)) } : part,
  )
  return { ...root, children }
}

// The codes that say an element is not carried over, where the warning names no
// attribute of it.
const NOT_CARRIED: ReadonlySet<string> = new Set([
  'unsupported:element',
  'unrepresentable:element',
  'unrepresentable:barline',
  'unrepresentable:tempo',
  'unclosed:spanner',
])

const placeOf = (name: string | undefined, line: number | undefined): string =>
  `${name ?? ''} ${String(line)}`

/**
 * Whether the pieces change the conversion of the root without the others. A
 * refusal without the others alone shows nothing.
 */
function changes(
  root: XmlElement,
  pieces: readonly Piece[],
  others: readonly Piece[],
  whole: Conversion,
): boolean {
  const before = others.length === 0 ? whole : convertWithout(root, others)
  return !before.refused && convertWithout(root, [...others, ...pieces]).outcome !== before.outcome
}

/** Takes pieces out of one song. */
class SongProbe {
  readonly #root: XmlElement
  readonly #pieces: readonly Piece[]
  readonly #excerpts = new Map<number, { root: XmlElement; whole: Conversion }>()
  #song: { whole: Conversion; notCarried: ReadonlySet<string> } | undefined

  constructor(root: XmlElement, pieces: readonly Piece[]) {
    this.#root = root
    this.#pieces = pieces
  }

  get refused(): boolean {
    return this.#converted().whole.refused
  }

  /**
   * Whether the measures around the piece convert to something else without it.
   * That shows the converter uses the piece, so the song need not be converted.
   */
  changesExcerpt(piece: Piece): boolean {
    return this.#excerptChanges([piece])
  }

  /** Whether the song changes without the piece, or its report says the piece is lost. */
  accountsFor(piece: Piece): boolean {
    return this.#isReported(piece) || this.#songChanges([piece])
  }

  /** Whether the piece changes something once all that restates it is out. */
  isRestated(piece: Piece, restatedBy: readonly RegExp[], inSameNote: boolean): boolean {
    const others = this.#pieces.filter(
      (other) =>
        !holds(other, piece) &&
        !holds(piece, other) &&
        other.measure === piece.measure &&
        (!inSameNote || other.chain[2] === piece.chain[2]) &&
        (other.kind === piece.kind || restatedBy.some((pattern) => pattern.test(other.kind))),
    )
    return this.#excerptChanges([piece], others) || this.#songChanges([piece], others)
  }

  /**
   * Whether a warning says an element that holds the piece is lost. A direction
   * is lost with all its direction types. Its <sound> is not part of them.
   */
  #isReported({ chain }: Piece): boolean {
    const { notCarried } = this.#converted()
    const isLost = ({ name, line }: XmlElement): boolean => notCarried.has(placeOf(name, line))
    return chain.some((element, depth) => {
      if (isLost(element)) return true
      if (element.name !== 'direction' || chain[depth + 1]?.name === 'sound') return false
      const types = element.children
        .filter(({ name }) => name === 'direction-type')
        .flatMap(({ children }) => children)
      return types.length > 0 && types.every(isLost)
    })
  }

  /** An excerpt the converter refuses shows nothing. */
  #excerptChanges(pieces: readonly Piece[], others: readonly Piece[] = []): boolean {
    const measure = pieces[0]?.measure ?? 0
    let excerpt = this.#excerpts.get(measure)
    if (!excerpt) {
      const root = excerptOf(this.#root, measure)
      excerpt = { root, whole: convertWithout(root, []) }
      this.#excerpts.set(measure, excerpt)
    }
    return changes(excerpt.root, pieces, others, excerpt.whole)
  }

  #songChanges(pieces: readonly Piece[], others: readonly Piece[] = []): boolean {
    return changes(this.#root, pieces, others, this.#converted().whole)
  }

  #converted(): { whole: Conversion; notCarried: ReadonlySet<string> } {
    if (this.#song) return this.#song
    const whole = convertWithout(this.#root, [])
    const notCarried = new Set(
      whole.warnings
        .filter(({ code, attribute }) => NOT_CARRIED.has(code) && attribute === undefined)
        .map(({ element, context }) => placeOf(element, context.line)),
    )
    this.#song = { whole, notCarried }
    return this.#song
  }
}

/** Up to `most` pieces, spread evenly over all of them. */
function spread(pieces: readonly Piece[], most: number): Piece[] {
  const count = Math.min(most, pieces.length)
  return Array.from(
    { length: count },
    (_, index) => pieces[Math.floor(((index + 0.5) * pieces.length) / count)]!,
  )
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const matcher = (kind: string): RegExp => new RegExp(`^${kind.split('*').map(escaped).join('.*')}$`)

/**
 * Takes pieces of every kind the songs hold out, one at a time, and holds the
 * ones that change nothing to the accepted kinds.
 *
 * Each kind is probed up to `most` times, in the shortest songs that hold it,
 * and at most twice in one song. A song the converter refuses is probed only by
 * its excerpts that convert.
 */
export function probeSilentContent(
  songs: readonly Song[],
  accepted: readonly AcceptedSilence[],
  most: number,
): ProbeResult {
  const entries = accepted.flatMap(({ kinds, restatedBy, inSameNote = false, song }) =>
    kinds.map((kind) => ({
      kind,
      song,
      matches: matcher(kind),
      restatedBy: restatedBy?.map(matcher),
      inSameNote,
    })),
  )
  const used = new Set<string>()
  const probed = new Map<string, number>()
  const unaccepted: string[] = []

  for (const song of [...songs].sort((a, b) => a.source.length - b.source.length)) {
    const root = parseXmlRoot(song.source)
    const pieces = piecesOf(root)
    const probe = new SongProbe(root, pieces)
    const chosen = [...byKind(pieces)].flatMap(([kind, held]) =>
      spread(held, Math.min(2, most - (probed.get(kind) ?? 0))),
    )
    for (const piece of chosen) {
      const { kind, element } = piece
      const isUsed = probe.changesExcerpt(piece)
      if (!isUsed && probe.refused) continue
      probed.set(kind, (probed.get(kind) ?? 0) + 1)
      if (isUsed) continue

      const entry = entries.find(
        (one) => one.matches.test(kind) && (one.song ?? song.name) === song.name,
      )
      const contradicted =
        entry?.restatedBy && !probe.isRestated(piece, entry.restatedBy, entry.inSameNote)
      // An accepted kind is confirmed on a whole song once, to know it is used.
      if (entry && !contradicted && used.has(entry.kind)) continue
      if (probe.accountsFor(piece)) continue
      if (entry) used.add(entry.kind)
      if (entry && !contradicted) continue
      const where = `${kind} (${song.name}, line ${String(element.line)})`
      unaccepted.push(entry ? `${where}: nothing in its measure restates it` : where)
    }
  }

  return {
    kinds: probed.size,
    unaccepted,
    unused: entries.map(({ kind }) => kind).filter((kind) => !used.has(kind)),
  }
}
