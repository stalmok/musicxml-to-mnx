// Builders for tuplet and two-note tremolo reader tests. measure() states 12
// divisions to the quarter. measures() states none.

export const DIVISIONS = '<attributes><divisions>12</divisions></attributes>'

/** A <tuplet> marker of the type given, numbered where a number is given. */
export function marker(bracket: string, number?: string): string {
  const numbered = number === undefined ? '' : ` number="${number}"`
  return `<notations><tuplet type="${bracket}"${numbered}/></notations>`
}

/**
 * A note lasting `units` divisions, written as `type`, inside a 3:2 tuplet.
 * `bracket` places the start or stop marker.
 */
export function tupletNote(
  step: string,
  units: number,
  type: string,
  bracket = '',
  number?: string,
): string {
  return (
    `<note><pitch><step>${step}</step><octave>4</octave></pitch>` +
    `<duration>${String(units)}</duration><type>${type}</type>` +
    '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes>' +
    '</time-modification>' +
    (bracket ? marker(bracket, number) : '') +
    '</note>'
  )
}

/** A quarter outside any ratio, carrying only the bracket marker given. */
export function bracketedNote(step: string, bracket = '', number?: string): string {
  return (
    `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>12</duration>` +
    '<type>quarter</type>' +
    (bracket ? marker(bracket, number) : '') +
    '</note>'
  )
}

/**
 * One note of a two-note tremolo: written as a half, lasting a quarter of
 * the measure (12 divisions), with the pair's 2:1 ratio.
 */
export function tremoloNote(step: string, type: string, marks = '3'): string {
  return (
    `<note><pitch><step>${step}</step><octave>4</octave></pitch>` +
    '<duration>12</duration><type>half</type>' +
    '<time-modification><actual-notes>2</actual-notes><normal-notes>1</normal-notes>' +
    '</time-modification>' +
    `<notations><ornaments><tremolo type="${type}">${marks}</tremolo></ornaments></notations>` +
    '</note>'
  )
}

/** Three eighths in the time of two, which together fill one quarter. */
export const TRIPLET =
  tupletNote('C', 4, 'eighth', 'start') +
  tupletNote('D', 4, 'eighth') +
  tupletNote('E', 4, 'eighth', 'stop')

export function measure(body: string): string {
  return measures(DIVISIONS + body)
}

/** A score of one part, each body its own measure. */
export function measures(...bodies: string[]): string {
  const inner = bodies
    .map((body, index) => `<measure number="${String(index + 1)}">${body}</measure>`)
    .join('')
  return `<score-partwise><part id="P1">${inner}</part></score-partwise>`
}

/** Numbers from 0 up to, and not including, `below`, the same ones for each `seed`. */
function seededNumbers(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31
    return Math.floor((state / 2 ** 31) * below)
  }
}

const VALUES = ['16th', 'eighth', 'quarter'] as const
const RATIOS = [
  { played: 3, space: 2 },
  { played: 5, space: 4 },
  { played: 3, space: 4 },
] as const

/** With more open, the counts of the ratio pass the 1,000 the reader allows. */
const MOST_OPEN = 4

/**
 * The content of `count` measures of tuplets that nest and cross at random,
 * the same for each `seed`. Up to three tuplets start on one note. The markers
 * are on any note of a chord. The notes state no <duration>, and state a ratio
 * only where a tuplet starts, so where each stands depends on how the tuplets
 * nest. A measure needs a <divisions>, which the <forward>s count in.
 */
export function randomTuplets(seed: number, count: number): string[] {
  const below = seededNumbers(seed)
  const oneOf = <T>(choices: readonly T[]): T => choices[below(choices.length)] as T

  const measureOf = (): string => {
    let open: { number: number; played: number; space: number }[] = []
    let next = 1
    const start = (): string => {
      if (open.length === MOST_OPEN) return ''
      const { played, space } = oneOf(RATIOS)
      const value = oneOf(VALUES)
      const portion = (name: string, multiple: number) =>
        `<tuplet-${name}><tuplet-number>${String(multiple)}</tuplet-number>` +
        `<tuplet-type>${value}</tuplet-type></tuplet-${name}>`
      const number = next++
      open.push({ number, played, space })
      return (
        `<tuplet type="start" number="${String(number)}">` +
        `${portion('actual', played)}${portion('normal', space)}</tuplet>`
      )
    }
    const noteOf = (first: boolean): string => {
      const starting = first ? 1 + below(3) : below(6) === 0 ? 1 + below(2) : 0
      const stopping = open.filter(() => below(4) === 0)
      open = open.filter((tuplet) => !stopping.includes(tuplet))
      const starts = Array.from({ length: starting }, start).join('')
      const product = (of: 'played' | 'space') =>
        String(open.reduce((total, tuplet) => total * tuplet[of], 1))
      const ratio = starts
        ? `<time-modification><actual-notes>${product('played')}</actual-notes>` +
          `<normal-notes>${product('space')}</normal-notes></time-modification>`
        : ''
      const stops = stopping
        .map(({ number }) => `<tuplet type="stop" number="${String(number)}"/>`)
        .join('')
      const written = oneOf(VALUES)
      const note = (step: string, chord: string, stated: string, markers: string) =>
        `<note>${chord}<pitch><step>${step}</step><octave>4</octave></pitch><voice>1</voice>` +
        `<type>${written}</type>${stated}<notations>${markers}</notations></note>`
      const [onFirst, ...onLater] = oneOf([
        [stops],
        [stops, stops],
        ['', stops],
        ['', stops, stops],
      ])
      const startsLater = onLater.length > 0 && below(6) === 0 ? start() : ''
      const skip = below(8) === 0 ? '<forward><duration>1</duration></forward>' : ''
      return (
        (first ? '' : skip) +
        note('C', '', ratio, onFirst + starts) +
        onLater.map((markers) => note('E', '<chord/>', '', markers + startsLater)).join('')
      )
    }
    return Array.from({ length: 3 + below(8) }, (_, index) => noteOf(index === 0)).join('')
  }
  return Array.from({ length: count }, measureOf)
}
