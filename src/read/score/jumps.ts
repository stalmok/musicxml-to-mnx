// Settling each jump once the whole score is known: whether a D.C. or a D.S.
// is al Fine or al Coda.

import { MusicXMLError } from '../../errors.js'
import type { DocumentPath } from '../../errors.js'
import { compareFractions, fraction } from '../../fraction.js'
import type { GlobalMeasure, JumpType } from '../../model/score.js'
import type { WarningCollector } from '../shared/collector.js'
import type { Stated } from '../shared/element.js'
import { compareMarks } from '../part/globalMeasures.js'
import type {
  NavigationMark,
  ReadGlobalMeasure,
  ReadJump,
  StatedSign,
  UndrawnSign,
} from '../part/globalMeasures.js'
import { graceIndexOf, settleGraceIndex } from '../shared/places.js'
import type { ReadSign } from '../shared/unfinished.js'

/** A point in the score: a measure index and a place in that measure. */
interface Point extends NavigationMark {
  readonly index: number
}

const START: Point = { index: 0, location: fraction(0) }

/**
 * Where a jump to a segno or a coda goes: the one the score draws, or a mark
 * for playback only where it draws none.
 */
type Destination = Point | 'undrawn'

/** What stops a replay: a Fine, a to-coda jump, or neither. */
type ReplayEnd = 'fine' | 'toCoda' | 'none'

const SETTLED: Readonly<Record<'dacapo' | 'dalsegno', Record<ReplayEnd, JumpType>>> = {
  dacapo: { fine: 'dcAlFine', toCoda: 'dcAlCoda', none: 'dc' },
  dalsegno: { fine: 'dsAlFine', toCoda: 'dsAlCoda', none: 'segno' },
}

/**
 * A D.C. or D.S. that meets a Fine on the way back through is al Fine: the
 * player stops there. One that meets a to-coda jump first is al Coda: the
 * player goes on to the coda there. MusicXML says neither on the <sound
 * dacapo> or <sound dalsegno> attribute, only through the marks the score
 * holds, so each jump is settled here once the whole score is known.
 *
 * MNX states a jump that goes to a segno, a coda or a Fine only in a score
 * with exactly one of it, so a score with none or several is refused. Where
 * the score draws no segno or coda but marks one only for playback, a jump to
 * it is not converted, and is reported.
 */
export function settleJumps(
  measures: readonly ReadGlobalMeasure[],
  /** The signs each part marks only for playback, by part and then by measure. */
  undrawn: readonly (readonly (readonly Stated<UndrawnSign>[])[])[],
  warnings: WarningCollector,
  path: DocumentPath,
): GlobalMeasure[] {
  const marked = (kind: UndrawnSign['kind']) =>
    undrawn.some((part) => part.some((marks) => marks.some(({ value }) => value.kind === kind)))
  const roles = (kind: UndrawnSign['kind']) =>
    measures.map(
      ({ [kind]: sign, jump }) => sign && jump && drawingOf(jump.value, kind, sign.value),
    )
  const allRoles = { segno: roles('segno'), coda: roles('coda') }
  // A sign that may draw the jump does so only where another sign remains for
  // a jump to go to. Otherwise it is that sign.
  const remains = (kind: UndrawnSign['kind']) =>
    measures.some((measure, index) => measure[kind] && allRoles[kind][index] === undefined)
  const others = { segno: remains('segno'), coda: remains('coda') }
  const drawn = (kind: UndrawnSign['kind'], index: number) => {
    const role = allRoles[kind][index]
    return role === 'jump' || (role === 'either' && others[kind])
  }
  const counted = (kind: UndrawnSign['kind']) =>
    measures.map((measure, index) => (drawn(kind, index) ? undefined : measure[kind]))
  const segnos = counted('segno')
  const codas = counted('coda')
  const destination = (kind: UndrawnSign['kind'], placed: PlacedJump) =>
    onlySign(kind === 'segno' ? segnos : codas, kind, marked(kind), placed, path)
  const toCodas = measures.map(({ jump, number }, index) => {
    if (jump?.value.sound !== 'tocoda') return undefined
    if (destination('coda', { jump, index, label: number?.value }) !== 'undrawn') {
      return jump.value
    }
    reportUndrawn('coda', jump, index, warnings)
    return undefined
  })
  const replays = measures.map(({ jump, number }, index) => {
    if (jump?.value.sound === 'dacapo') {
      return { settled: SETTLED.dacapo, ...replayEnd(measures, toCodas, START) }
    }
    if (jump?.value.sound !== 'dalsegno') return undefined
    const segno = destination('segno', { jump, index, label: number?.value })
    if (segno === 'undrawn') {
      reportUndrawn('segno', jump, index, warnings)
      return undefined
    }
    return { settled: SETTLED.dalsegno, ...replayEnd(measures, toCodas, segno) }
  })
  requireOneFine(measures, replays, path)

  // A sign drawn as part of its jump goes with the jump where the jump's
  // type carries it. Otherwise it stays a sign, unless the score's one coda
  // is needed elsewhere.
  const written = (kind: UndrawnSign['kind'], index: number, type: JumpType | undefined) => {
    const sign = measures[index]?.[kind]
    if (!sign || !drawn(kind, index)) return sign?.value
    if (type !== undefined && CARRIED[kind].includes(type)) return undefined
    if (kind === 'segno' || !toCodas.some((jump) => jump !== undefined)) return sign.value
    warnings.add(
      'unrepresentable:element',
      'This coda stands at the point of a D.C. or a D.S. that is not converted as al ' +
        'Coda. MNX states one coda in a score with a to-coda jump, and the coda the jump ' +
        'goes to is the one converted.',
      sign.context,
      sign.element,
    )
    return undefined
  }

  const settledSign = (kind: UndrawnSign['kind'], index: number, type: JumpType | undefined) => {
    const sign = written(kind, index, type)
    const first = measures[index]?.[kind]
    if (first) reportOtherSigns(kind, first, sign !== undefined, warnings)
    return sign && settledPlace(sign)
  }

  return measures.map(
    (
      {
        tempos,
        number,
        barline,
        repeatEnd,
        ending,
        fermata,
        fine,
        jump,
        multimeasureRest,
        ...measure
      },
      index,
    ) => {
      const replay = replays[index]
      const type = toCodas[index] ? 'toCoda' : replay?.settled[replay.end]
      return {
        ...measure,
        tempos: tempos.map(({ value: { graceIndex, ...tempo } }) => ({
          ...tempo,
          ...settleGraceIndex(graceIndex),
        })),
        // MNX numbers a measure by its position where it states no number.
        number: number?.value === index + 1 ? undefined : number?.value,
        barline: barline?.value,
        repeatEnd: repeatEnd?.value,
        ending: ending?.value,
        fermata: fermata?.value,
        segno: settledSign('segno', index, type),
        coda: settledSign('coda', index, type),
        fine: fine && settledPlace(fine.value),
        jump: jump &&
          type && {
            ...settledPlace({ location: jump.value.location, ...graceIndexOf(jump.value) }),
            type,
          },
        multimeasureRest: multimeasureRest?.value,
      }
    },
  )
}

/** The mark as the model states it, with no grace index before all the grace notes. */
function settledPlace<Mark extends NavigationMark>({
  graceIndex,
  ...mark
}: Mark): Omit<Mark, 'graceIndex'> & { readonly graceIndex?: number } {
  return { ...mark, ...settleGraceIndex(graceIndex) }
}

/** The jump types that draw a sign of each kind as part of themselves. */
const CARRIED: Readonly<Record<UndrawnSign['kind'], readonly JumpType[]>> = {
  segno: ['segno', 'dsAlFine', 'dsAlCoda'],
  coda: ['toCoda', 'dcAlCoda', 'dsAlCoda'],
}

const JUMP_NAMES: Readonly<Record<UndrawnSign['kind'], string>> = {
  segno: 'dal segno',
  coda: 'to-coda',
}

/** A jump, where it stands, and the label of its measure. */
interface PlacedJump {
  readonly jump: Stated<ReadJump>
  readonly index: number
  readonly label: number | undefined
}

/** The first jump that `matches` takes, in score order. */
function firstJump(
  measures: readonly ReadGlobalMeasure[],
  matches: (jump: ReadJump, index: number) => boolean,
): PlacedJump | undefined {
  return measures
    .flatMap(({ jump, number }, index) =>
      jump && matches(jump.value, index) ? [{ jump, index, label: number?.value }] : [],
    )
    .at(0)
}

/**
 * Where a jump to a segno or a coda goes: the one sign of that kind the score
 * draws. A score drawing none marks one for playback only, or has nowhere for
 * the jump to go.
 */
function onlySign(
  /** The sign of the kind each measure draws, if any. */
  signs: readonly (Stated<ReadSign> | undefined)[],
  kind: UndrawnSign['kind'],
  marked: boolean,
  placed: PlacedJump,
  path: DocumentPath,
): Destination {
  const drawn = signs.flatMap((sign, index) =>
    sign ? [{ index, location: sign.value.location, ...graceIndexOf(sign.value) }] : [],
  )
  const [only, ...others] = drawn
  if (only !== undefined && others.length === 0) return only
  if (only === undefined && marked) return 'undrawn'
  const name = JUMP_NAMES[kind]
  throw refusal(
    `The score has a ${name} jump and draws ${counted(drawn.length, kind)}. MNX requires ` +
      `exactly one ${kind} in a score with a ${name} jump.`,
    placed,
    path,
  )
}

/**
 * How a segno or a coda at the point of a jump belongs to it. A segno beside
 * a D.S. and a coda beside a to-coda jump draw the jump ("D.S.", "To Coda"),
 * and are not signs it goes to. A coda beside a D.C. or a D.S. can draw its
 * "al Coda", or be the coda the score goes on to. A sign with a grace note
 * between it and its jump can also be either.
 */
export function drawingOf(
  jump: ReadJump,
  kind: UndrawnSign['kind'],
  sign: ReadSign,
): 'jump' | 'either' | undefined {
  if (compareFractions(jump.location, sign.location) !== 0) return undefined
  if (kind === 'segno' && jump.sound !== 'dalsegno') return undefined
  if (kind === 'coda' && jump.sound !== 'tocoda') return 'either'
  return compareMarks(jump, sign) === 0 ? 'jump' : 'either'
}

/** Refuses a score whose replays stop at a Fine where it has more than one. */
function requireOneFine(
  measures: readonly ReadGlobalMeasure[],
  replays: readonly ({ end: ReplayEnd } | undefined)[],
  path: DocumentPath,
): void {
  const first = firstJump(measures, (_, index) => replays[index]?.end === 'fine')
  const fines = measures.filter((measure) => measure.fine !== undefined).length
  if (first === undefined || fines === 1) return
  throw refusal(
    `The score has an al Fine jump and ${counted(fines, 'Fine')}. MNX requires exactly ` +
      'one Fine in a score with an al Fine jump.',
    first,
    path,
  )
}

function counted(count: number, kind: string): string {
  return count === 0 ? `no ${kind}` : `${String(count)} ${kind}s`
}

function refusal(message: string, { jump, index, label }: PlacedJump, path: DocumentPath) {
  return new MusicXMLError(message, {
    path: [...path, `measure ${String(label ?? index + 1)}`],
    line: jump.element.line,
  })
}

/** Reports the signs that differ from the first stated on their measure or at their barline. */
function reportOtherSigns(
  kind: UndrawnSign['kind'],
  first: StatedSign,
  firstConverted: boolean,
  warnings: WarningCollector,
): void {
  const acrossParts =
    kind === 'segno' ? 'unrepresentable:cross-part-segno' : 'unrepresentable:cross-part-mark'
  for (const { element, context } of first.others) {
    const inPart = context.part === first.context.part
    const differ =
      `${inPart ? 'This part states' : 'The parts of this score state'} different ${kind}s ` +
      (context.measure === first.context.measure ? 'on this measure' : 'at one barline')
    const states = kind === 'segno' ? 'states one for the score' : 'states one there'
    warnings.add(
      inPart ? 'unrepresentable:element' : acrossParts,
      firstConverted
        ? `${differ}, and MNX ${states}. The first stated is the one converted.`
        : `${differ}. The first stated is at the point of a jump and is not converted, so ` +
            'neither is this one.',
      context,
      element,
    )
  }
}

function reportUndrawn(
  kind: UndrawnSign['kind'],
  jump: Stated<ReadJump>,
  index: number,
  warnings: WarningCollector,
): void {
  const goes = kind === 'segno' ? 'This dal segno jump returns to' : 'This to-coda jump goes on to'
  warnings.add(
    'unrepresentable:undrawn-destination',
    `${goes} a ${kind} the score marks only for playback, with <sound ${kind}>, and does ` +
      `not draw. MNX states a ${kind} only as a drawn sign, so the jump is not converted.`,
    { measure: index + 1 },
    jump.element,
    jump.value.sound,
  )
}

/**
 * The first Fine or to-coda jump a replay from `from` meets. A player going
 * back meets them in score order, starting at the sign itself, so a mark
 * earlier in the sign's measure is not met. A Fine written at the same point
 * as a to-coda jump ends the performance before the jump is taken. `toCodas`
 * holds the to-coda jump written on each measure.
 */
function replayEnd(
  measures: readonly ReadGlobalMeasure[],
  toCodas: readonly (ReadJump | undefined)[],
  from: Point,
): { end: ReplayEnd } {
  const met = (index: number, mark: NavigationMark): boolean =>
    index > from.index || compareMarks(mark, from) >= 0
  for (const [offset, { fine: written }] of measures.slice(from.index).entries()) {
    const index = from.index + offset
    const fine = written && met(index, written.value) ? written : undefined
    const jump = toCodas[index]
    const toCoda = jump && met(index, jump) ? jump : undefined
    if (fine && (!toCoda || compareMarks(fine.value, toCoda) <= 0)) {
      return { end: 'fine' }
    }
    if (toCoda) return { end: 'toCoda' }
  }
  return { end: 'none' }
}
