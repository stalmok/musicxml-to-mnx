import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { ancestors, sameEntry } from './paths.js'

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
  dir = mkdtempSync(join(tmpdir(), 'musicxml-to-mnx-paths-'))
})
afterEach(() => {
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

  test('are not two entries that exist side by side', () => {
    mkdirSync(join(dir, 'X.json'))
    mkdirSync(join(dir, 'x.json'))

    expect(same('X.json', 'x.json')).toBe(false)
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

test('the ancestors of a path are the path and each directory above it', () => {
  expect(ancestors('/a/b')).toEqual(['/a/b', '/a', '/'])
})
