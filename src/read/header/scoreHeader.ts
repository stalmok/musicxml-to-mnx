// Reading what the score states before its parts, apart from the part list:
// its <defaults> and its <identification>.

import type { XmlElement } from '../../xml/parse.js'
import { attribute, children, descendants } from '../../xml/tree.js'
import { reportUnreadAttributes, reportUnreadText } from '../shared/element.js'
import type { ElementReader } from '../shared/element.js'
import { LyricLines } from '../notation/lyricLines.js'
import type { ScoreContext } from '../shared/readingContext.js'
import { elementLoss } from '../shared/unrepresentable.js'

export interface ScoreDefaults {
  /** The font family the score is engraved in, where it names one. */
  musicFont: string | undefined
  /** Whether the score says it is drawn at concert pitch. */
  concertPitch: boolean
  /** The verse lines, with the languages the score states for them. */
  lyricLines: LyricLines
}

/**
 * <defaults> is page geometry with no home in MNX, except the elements
 * read here. Its <music-font>: the family names the SMuFL font the score is engraved in,
 * which is MNX's part.smuflFont. The family is carried, and anything else
 * in the element is reported as having no home. MusicXML allows one
 * <defaults> and one <music-font> in it.
 * A <lyric-language> has a home as well, on the verse lines, and may repeat.
 * <concert-score> says the score is drawn at concert pitch.
 */
export function readDefaults(reader: ElementReader, context: ScoreContext): ScoreDefaults {
  let musicFont: string | undefined
  let concertPitch = false
  const lyricLines = new LyricLines()
  for (const defaults of reader.children('defaults')) {
    reader.readWhole(defaults)
    for (const font of children(defaults, 'music-font')) {
      musicFont ??= attribute(font, 'font-family')
      reportUnreadAttributes(font, context)
      reportUnreadText(font, context)
    }
    const languages = new Set(
      children(defaults, 'lyric-language').filter((found) => lyricLines.takeDefault(found)),
    )
    for (const language of languages) {
      reportUnreadAttributes(language, context)
      reportUnreadText(language, context)
    }
    for (const concert of children(defaults, 'concert-score')) {
      concertPitch = true
      reportUnreadAttributes(concert, context)
      reportUnreadText(concert, context)
    }
    const isRead = (found: XmlElement) =>
      found.name === 'music-font' || found.name === 'concert-score' || languages.has(found)
    if (!defaults.children.every(isRead)) {
      const loss = elementLoss('defaults')
      context.report(loss.code, `<defaults> ${loss.ending}`, defaults)
    } else {
      reportUnreadText(defaults, context)
    }
  }
  return { musicFont, concertPitch, lyricLines }
}

/** What the source declares it states wherever it applies. */
export interface DeclaredSupport {
  declaresBeams: boolean
  declaresAccidentals: boolean
}

/**
 * <identification> holds the composer, the rights and the encoding notes,
 * and the schema has no header for any of them. The one part with a home
 * is <encoding><supports>: a whole "yes" for accidentals or beams is the
 * schema's support flag, and is carried. A "no", or a declaration narrowed
 * to one attribute, cannot be written, and is reported with the rest.
 * MusicXML allows one <encoding> and any number of <supports> in it.
 */
export function readIdentification(reader: ElementReader, context: ScoreContext): DeclaredSupport {
  let declaresBeams = false
  let declaresAccidentals = false
  for (const identification of reader.children('identification')) {
    reader.readWhole(identification)
    let rest = false
    for (const found of identification.children) {
      if (found.name !== 'encoding') {
        rest = true
        continue
      }
      for (const inner of found.children) {
        const whole =
          inner.name === 'supports' &&
          inner.attributes['type'] === 'yes' &&
          inner.attributes['attribute'] === undefined
        const element = inner.attributes['element']
        if (whole && element === 'beam') declaresBeams = true
        else if (whole && element === 'accidental') declaresAccidentals = true
        else rest = true
      }
    }
    if (rest) {
      const loss = elementLoss('identification')
      context.report(loss.code, `<identification> ${loss.ending}`, identification)
    } else {
      // Only <encoding> and its whole declarations are left, so text is all
      // that can be lost in them.
      for (const found of [identification, ...descendants(identification)]) {
        reportUnreadText(found, context)
      }
    }
  }
  return { declaresBeams, declaresAccidentals }
}
