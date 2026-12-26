import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { directoryAt, entriesOn, place, sameEntry } from './paths.js'

// Set by a test to find an entry under its name in small letters, as a file
// system that ignores letter case does.
const ignoreCase = vi.hoisted(() => ({ value: false }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    lstatSync: ((path: string, options?: Parameters<typeof fs.lstatSync>[1]) =>
      fs.lstatSync(
        ignoreCase.value ? join(dirname(path), basename(path).toLowerCase()) : path,
        options,
      )) as typeof fs.lstatSync,
  }
})

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'musicxml-to-mnx-paths-')))
})
afterEach(() => {
  vi.restoreAllMocks()
  ignoreCase.value = false
  chmodSync(dir, 0o755)
  rmSync(dir, { recursive: true, force: true })
})

/** Whether the two names are one entry of dir. */
const same = (a: string, b: string) => sameEntry(join(dir, a), join(dir, b))

describe('two paths to one entry', () => {
  test('are the same path', () => {
    expect(same('new/a.json', 'new/a.json')).toBe(true)
  })

  test('are never two different names, whatever the file system', () => {
    ignoreCase.value = true

    expect(same('a.json', 'b.json')).toBe(false)
    expect(same('a/x.json', 'b/x.json')).toBe(false)
  })

  test('differ in case where the file system ignores it', () => {
    ignoreCase.value = true
    writeFileSync(join(dir, 'song.xml'), '')

    expect(same('X.json', 'x.json')).toBe(true)
    expect(same('New/a.json', 'new/A.json')).toBe(true)
  })

  test('do not differ in case where the file system tells it apart', () => {
    writeFileSync(join(dir, 'song.xml'), '')

    expect(same('X.json', 'x.json')).toBe(false)
    expect(same('New/a.json', 'new/a.json')).toBe(false)
    expect(same('new/A.json', 'new/a.json')).toBe(false)
  })

  test('may differ in how an accent is encoded', () => {
    ignoreCase.value = true
    writeFileSync(join(dir, 'song.xml'), '')

    expect(same('caf\u00e9.json', 'cafe\u0301.json')).toBe(true)
  })

  // A name with no Latin letter has no second form to look up.
  test('are told apart by a name that has letters', () => {
    for (const name of ['1', '2', 'song.xml']) writeFileSync(join(dir, name), '')

    expect(same('X.json', 'x.json')).toBe(false)
  })

  test('are told apart by a name in capitals', () => {
    writeFileSync(join(dir, 'SONG'), '')

    expect(same('X.json', 'x.json')).toBe(false)
  })

  test('are not two entries that exist side by side', () => {
    mkdirSync(join(dir, 'X'))
    mkdirSync(join(dir, 'x'))

    expect(same('X', 'x')).toBe(false)
  })

  test('can be one entry that exists', () => {
    ignoreCase.value = true
    mkdirSync(join(dir, 'x'))

    expect(same('X', 'x')).toBe(true)
  })

  test('may have letters with more than two case forms', () => {
    ignoreCase.value = true
    writeFileSync(join(dir, 'song.xml'), '')

    expect(same('\u03c2.json', '\u03c3.json')).toBe(true)
    expect(same('\u1e9e.json', '\u00df.json')).toBe(true)
  })

  test('are told apart by a name that has no twin in the other case', () => {
    for (const name of ['A', 'a', 'song.xml']) writeFileSync(join(dir, name), '')

    expect(same('X.json', 'x.json')).toBe(false)
  })
})

describe('two paths that differ in case', () => {
  test('count as one entry in an empty directory, which cannot tell', () => {
    expect(same('X.json', 'x.json')).toBe(true)
  })

  test.skipIf(process.getuid?.() === 0)(
    'count as one entry in a directory that cannot be read',
    () => {
      writeFileSync(join(dir, 'song.xml'), '')
      chmodSync(dir, 0o300)

      expect(same('X.json', 'x.json')).toBe(true)
    },
  )
})

describe('where a path leads', () => {
  beforeEach(() => {
    mkdirSync(join(dir, 'real', 'deeper'), { recursive: true })
    symlinkSync('real/deeper', join(dir, 'link'))
  })

  test.each([
    ['link', 'real/deeper'],
    ['link/..', 'real'],
    ['link/../..', '.'],
    ['./link//x/', 'real/deeper/x'],
    ['new/../link/../x', 'real/x'],
    ['link/new/../..', 'real'],
  ])('%s is %s', (given, expected) => {
    expect(place(`${dir}/${given}`).path).toBe(join(dir, expected))
    expect(place(`${relative(process.cwd(), dir)}/${given}`).path).toBe(join(dir, expected))
  })

  test('goes through an absolute link and a link to a link', () => {
    symlinkSync(join(dir, 'link'), join(dir, 'again'))

    expect(place(`${dir}/again/x`)).toEqual({
      path: join(dir, 'real', 'deeper', 'x'),
      links: [join(dir, 'again'), join(dir, 'link')],
    })
  })

  test('goes through a link to a directory not made yet', () => {
    symlinkSync('new/../real', join(dir, 'dangling'))

    expect(place(join(dir, 'dangling', 'x')).path).toBe(join(dir, 'real', 'x'))
  })

  test('ends for a link that leads to itself', () => {
    symlinkSync('loop', join(dir, 'loop'))

    const { path, links } = place(join(dir, 'loop', 'x'))

    expect(path).toBe(join(dir, 'loop', 'x'))
    expect(links).toHaveLength(40)
  })

  test('is read by text on Windows', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')

    expect(place(`${dir}/link/../x`).path).toBe(join(dir, 'x'))
    expect(place(`${dir}/link/x`).path).toBe(join(dir, 'real', 'deeper', 'x'))
    symlinkSync('link/../y', join(dir, 'other'))
    expect(place(join(dir, 'other')).path).toBe(join(dir, 'y'))
  })

  test('is written as it was given where that form leads there', () => {
    const near = relative(process.cwd(), dir)

    expect(directoryAt(`${near}/new/../out`)).toBe(join(near, 'out'))
    expect(directoryAt(`${near}/link/x`)).toBe(join(near, 'link', 'x'))
    expect(directoryAt(`${near}/link/../x`)).toBe(join(dir, 'real', 'x'))
  })

  test('has every link and directory on the way as an entry', () => {
    const entries = entriesOn(`${dir}/new/../link/x`)

    expect(entries.slice(0, 5)).toEqual([
      join(dir, 'link'),
      join(dir, 'real', 'deeper', 'x'),
      join(dir, 'real', 'deeper'),
      join(dir, 'real'),
      dir,
    ])
    expect(entries.at(-1)).toBe('/')
  })
})
