// The label and the language of each verse line, which MNX states once for the
// score and MusicXML writes on each lyric.

import { describe, expect, test } from 'vitest'
import { convertValid } from '../../../tests/support/convert.js'
import { QUARTER, score } from '../../../tests/support/musicxml.js'

const sing = (...lyrics: string[]) => QUARTER.replace('</note>', `${lyrics.join('')}</note>`)
const lyric = (text: string, attributes = '', lang?: string) =>
  `<lyric${attributes}><text${lang === undefined ? '' : ` xml:lang="${lang}"`}>${text}</text></lyric>`

function convert(notes: string, defaults = '', second?: string) {
  const part = (id: string, body: string) =>
    `<part id="${id}"><measure number="1"><attributes><divisions>4</divisions></attributes>` +
    `${body}</measure></part>`
  const { mnx, warnings } = convertValid(
    score(
      (defaults && `<defaults>${defaults}</defaults>`) +
        part('P1', notes) +
        (second === undefined ? '' : part('P2', second)),
    ),
  )
  return {
    lyrics: mnx.global.lyrics,
    lost: warnings.map((w) => [w.code, w.element, w.attribute, w.context.part]),
    messages: warnings.map(({ message }) => message),
  }
}

describe('the label of a verse line', () => {
  test('is the name its lyrics state', () => {
    const { lyrics, lost } = convert(
      sing(lyric('Are', ' number="1" name="verse"'), lyric('Oh', ' number="2" name="chorus"')),
    )

    expect(lyrics).toEqual({
      lineOrder: ['1', '2'],
      lineMetadata: { 1: { label: 'verse' }, 2: { label: 'chorus' } },
    })
    expect(lost).toEqual([])
  })

  test('is written for a single line, with its order', () => {
    expect(convert(sing(lyric('Are', ' name="verse"'))).lyrics).toEqual({
      lineOrder: ['1'],
      lineMetadata: { 1: { label: 'verse' } },
    })
  })

  test('stands where another lyric of the line states none', () => {
    const { lyrics, lost } = convert(sing(lyric('Are')) + sing(lyric('you', ' name="verse"')))

    expect(lyrics?.lineMetadata).toEqual({ 1: { label: 'verse' } })
    expect(lost).toEqual([])
  })

  test('is not written where the name is blank', () => {
    expect(convert(sing(lyric('Are', ' name=" "')))).toMatchObject({ lyrics: undefined, lost: [] })
  })

  test('is the first stated, and each other one is reported once', () => {
    const chorus = sing(lyric('Oh', ' name="chorus"'))
    const { lyrics, lost } = convert(
      sing(lyric('Are', ' name="verse"')) + chorus + chorus,
      '',
      chorus,
    )

    expect(lyrics?.lineMetadata).toEqual({ 1: { label: 'verse' } })
    expect(lost).toEqual([['unrepresentable:attribute', 'lyric', 'name', 'P1']])
  })

  test('is not written for a line no note sings', () => {
    const { lyrics, lost } = convert(
      sing(lyric('Are'), '<lyric number="2" name="verse"><extend type="stop"/></lyric>'),
    )

    expect(lyrics).toBeUndefined()
    expect(lost.map(([code]) => code)).toEqual(['unclosed:spanner'])
  })
})

describe('the language of a verse line', () => {
  test('is the one its words state', () => {
    const { lyrics, lost } = convert(
      sing(lyric('Du', ' number="1"', 'de'), lyric('You', ' number="2"', 'en')),
    )

    expect(lyrics?.lineMetadata).toEqual({ 1: { lang: 'de' }, 2: { lang: 'en' } })
    expect(lost).toEqual([])
  })

  test('is stated without the spaces around it', () => {
    expect(convert(sing(lyric('Du', '', ' de '))).lyrics?.lineMetadata).toEqual({
      1: { lang: 'de' },
    })
  })

  test('is the first stated, and another one is reported', () => {
    const { lyrics, lost } = convert(
      sing(lyric('Du', '', 'de')) + sing(lyric('bist', '', 'de')) + sing(lyric('Rex', '', 'la')),
    )

    expect(lyrics?.lineMetadata).toEqual({ 1: { lang: 'de' } })
    expect(lost).toEqual([['unrepresentable:attribute', 'text', 'xml:lang', 'P1']])
  })

  test('is the score’s, where its words state none', () => {
    const { lyrics, lost } = convert(
      sing(lyric('Du', ' number="1"'), lyric('You', ' number="2"')),
      '<lyric-language number="2" xml:lang="en"/><lyric-language xml:lang="de"/>',
    )

    expect(lyrics?.lineMetadata).toEqual({ 1: { lang: 'de' }, 2: { lang: 'en' } })
    expect(lost).toEqual([])
  })

  test('is the one every word states, over the score’s', () => {
    const { lyrics, lost } = convert(
      sing(lyric('Rex', '', 'la')) + sing(lyric('tuus', '', 'la')),
      '<lyric-language xml:lang="de"/>',
    )

    expect(lyrics?.lineMetadata).toEqual({ 1: { lang: 'la' } })
    expect(lost).toEqual([])
  })

  test('is reported where some of the words leave the score’s language', () => {
    const { lyrics, lost } = convert(
      sing(lyric('Rex', '', 'la')) + sing(lyric('und')),
      '<lyric-language xml:lang="de"/>',
    )

    expect(lyrics?.lineMetadata).toEqual({ 1: { lang: 'de' } })
    expect(lost).toEqual([['unrepresentable:attribute', 'text', 'xml:lang', 'P1']])
  })

  test('is reported once, where it is first stated, where some of the words state none', () => {
    const { lyrics, lost } = convert(
      sing(lyric('Du')) + sing(lyric('Rex', '', 'la')),
      '',
      sing(lyric('tuus', '', 'la')),
    )

    expect(lyrics?.lineMetadata).toStrictEqual({ 1: { lang: 'la' } })
    expect(lost).toEqual([['unrepresentable:attribute', 'text', 'xml:lang', 'P1']])
  })

  test('is not reported where the words that state one state the score’s', () => {
    const { lyrics, lost } = convert(
      sing(lyric('Du')) + sing(lyric('bist', '', 'de')),
      '<lyric-language xml:lang="de"/>',
    )

    expect(lyrics?.lineMetadata).toEqual({ 1: { lang: 'de' } })
    expect(lost).toEqual([])
  })

  test('is told from another one where some of the words state none', () => {
    const { messages } = convert(
      sing(lyric('Du')) + sing(lyric('Rex', '', 'la')) + sing(lyric('amor', '', 'it')),
    )

    expect(messages).toEqual([
      expect.stringContaining('"la" and others state none'),
      expect.stringContaining('"it" and others in "la"'),
    ])
  })

  test('loses nothing where the score states it twice', () => {
    const { lost } = convert(
      sing(lyric('Du')),
      '<lyric-language xml:lang="de"/><lyric-language xml:lang="de"/>',
    )

    expect(lost).toEqual([])
  })

  test('is the first of two the score states for the same lyrics', () => {
    const { lyrics, lost } = convert(
      sing(lyric('Du')),
      '<lyric-language xml:lang="de"/><lyric-language xml:lang="de"/>' +
        '<lyric-language xml:lang="en"/>',
    )

    expect(lyrics?.lineMetadata).toEqual({ 1: { lang: 'de' } })
    expect(lost).toEqual([['unrepresentable:element', 'defaults', undefined, undefined]])
  })

  test('is read without the space around it, and not where it is blank', () => {
    const { lyrics, lost } = convert(
      sing(lyric('Du')),
      '<lyric-language xml:lang=" "/><lyric-language xml:lang=" de "/>',
    )

    expect(lyrics?.lineMetadata).toEqual({ 1: { lang: 'de' } })
    expect(lost).toEqual([])
  })

  test('reports anything else the score states beside it', () => {
    const { lost } = convert(
      sing(lyric('Du')),
      '<lyric-language xml:lang="de" size="2">x</lyric-language>',
    )

    expect(lost.map(([, element, attribute]) => [element, attribute])).toEqual([
      ['lyric-language', 'size'],
      ['lyric-language', undefined],
    ])
  })

  // A name picks out lyrics, not a line.
  test('is not read from a language stated for a name', () => {
    const { lyrics, lost } = convert(
      sing(lyric('Du')),
      '<lyric-language name="verse" xml:lang="de"/>',
    )

    expect(lyrics).toBeUndefined()
    expect(lost).toEqual([['unrepresentable:element', 'defaults', undefined, undefined]])
  })
})
