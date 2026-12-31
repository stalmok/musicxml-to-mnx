// The `musicxml-to-mnx` command, run in-process. run() returns an exit code,
// so a test can read the files it wrote and the lines it logged.

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { schemaErrors } from '../tests/support/schema.js'
import { run } from './run.js'

// Set by a test to fix the name of the temporary file a write goes through.
const fixedBytes = vi.hoisted(() => ({ value: undefined as Buffer | undefined }))
// Set by a test to make a write of the temporary file fail part way.
const failWrite = vi.hoisted(() => ({ value: false }))
// Set by a test to make the close of the temporary file fail with this code.
const failClose = vi.hoisted(() => ({ code: undefined as string | undefined }))
// Set by a test to make the removal of the temporary file fail with this code.
const failRemove = vi.hoisted(() => ({ code: undefined as string | undefined }))
// Set by a test to make a rename fail with this code.
const failRename = vi.hoisted(() => ({ code: undefined as string | undefined }))
// Set by a test to make a stat of one path fail.
const failStat = vi.hoisted(() => ({ path: undefined as string | undefined }))
// Set by a test to report an inode of 0 for every file, as some network and
// user-space file systems do.
const noInode = vi.hoisted(() => ({ value: false }))
// Set by a test to look names up as a file system that ignores letter case does.
const ignoreCase = vi.hoisted(() => ({ value: false }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const { dirname, basename, join } = await import('node:path')
  /** The entry that path reaches, under its name on disk where one matches. */
  const onDisk = (path: string): string => {
    if (!ignoreCase.value || fs.existsSync(path)) return path
    const parent = onDisk(dirname(path))
    const name = basename(path).toLowerCase()
    const names = fs.existsSync(parent) ? fs.readdirSync(parent) : []
    return join(parent, names.find((entry) => entry.toLowerCase() === name) ?? basename(path))
  }
  return {
    ...fs,
    existsSync: (path: string) => fs.existsSync(onDisk(path)),
    lstatSync: ((path: string, options?: Parameters<typeof fs.lstatSync>[1]) =>
      fs.lstatSync(onDisk(path), options)) as typeof fs.lstatSync,
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      fs.writeFileSync(...args)
      // The command writes its temporary file through a descriptor.
      if (failWrite.value && typeof args[0] === 'number') {
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
      }
    },
    closeSync: (fd: number) => {
      fs.closeSync(fd)
      if (failClose.code !== undefined) {
        throw Object.assign(new Error(`${failClose.code}: close failed`), { code: failClose.code })
      }
    },
    rmSync: (...args: Parameters<typeof fs.rmSync>) => {
      if (failRemove.code !== undefined) {
        throw Object.assign(new Error(`${failRemove.code}: remove failed`), {
          code: failRemove.code,
        })
      }
      fs.rmSync(...args)
    },
    renameSync: (...args: Parameters<typeof fs.renameSync>) => {
      if (failRename.code !== undefined) {
        throw Object.assign(new Error(`${failRename.code}: rename failed`), {
          code: failRename.code,
        })
      }
      fs.renameSync(...args)
    },
    statSync: ((...args: Parameters<typeof fs.statSync>) => {
      if (String(args[0]) === failStat.path) {
        throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' })
      }
      const stats = fs.statSync(onDisk(String(args[0])), args[1])
      return noInode.value
        ? Object.assign(stats as object, { ino: typeof stats?.ino === 'bigint' ? 0n : 0 })
        : stats
    }) as typeof fs.statSync,
  }
})
vi.mock('node:crypto', async (original) => {
  const crypto = await original<typeof import('node:crypto')>()
  return { ...crypto, randomBytes: (size: number) => fixedBytes.value ?? crypto.randomBytes(size) }
})

// A one-note score that converts with nothing lost.
const LOSSLESS =
  '<score-partwise><part-list><score-part id="P1"><part-name>P</part-name></score-part>' +
  '</part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions>' +
  '</attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration>' +
  '<type>quarter</type></note></measure></part></score-partwise>'

// The same, plus a <harmony>, which MNX cannot carry.
const LOSSY = LOSSLESS.replace('<note>', '<harmony/><note>')

let dir: string
const lines: string[] = []
const printed: string[] = []
const io = { log: (line: string) => lines.push(line), print: (line: string) => printed.push(line) }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'musicxml-to-mnx-cli-'))
  lines.length = 0
  printed.length = 0
})

afterEach(() => {
  fixedBytes.value = undefined
  failWrite.value = false
  failStat.path = undefined
  failRename.code = undefined
  failClose.code = undefined
  failRemove.code = undefined
  ignoreCase.value = false
  noInode.value = false
  rmSync(dir, { recursive: true, force: true })
})

function input(name: string, xml: string): string {
  const path = join(dir, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, xml)
  return path
}

describe('converting files', () => {
  test('writes a .mnx beside each input by default', async () => {
    const file = input('song.musicxml', LOSSLESS)

    const code = await run([file], io)

    expect(code).toBe(0)
    const mnx: unknown = JSON.parse(readFileSync(join(dir, 'song.mnx'), 'utf8'))
    expect(schemaErrors(mnx)).toEqual([])
    expect((mnx as { mnx: { version: number } }).mnx.version).toBe(1)
    expect(lines[0]).toBe(`${file} -> ${join(dir, 'song.mnx')}`)
  })

  test('converts the same way with an explicit to-mnx', async () => {
    const file = input('song.musicxml', LOSSLESS)

    const code = await run(['to-mnx', file], io)

    expect(code).toBe(0)
    const mnx: unknown = JSON.parse(readFileSync(join(dir, 'song.mnx'), 'utf8'))
    expect(schemaErrors(mnx)).toEqual([])
    expect((mnx as { mnx: { version: number } }).mnx.version).toBe(1)
  })

  test('writes into the directory --out names, creating it', async () => {
    const file = input('song.xml', LOSSLESS)
    const out = join(dir, 'built', 'nested')

    const code = await run(['to-mnx', file, '--out', out], io)

    expect(code).toBe(0)
    expect(() => readFileSync(join(out, 'song.mnx'))).not.toThrow()
  })

  test('takes -o as the short form of --out', async () => {
    const file = input('song.xml', LOSSLESS)
    const out = join(dir, 'out')

    await run(['to-mnx', file, '-o', out], io)

    expect(() => readFileSync(join(out, 'song.mnx'))).not.toThrow()
  })

  test('converts several files, and says how many', async () => {
    const a = input('a.xml', LOSSLESS)
    const b = input('b.xml', LOSSLESS)

    const code = await run(['to-mnx', a, b], io)

    expect(code).toBe(0)
    expect(lines.at(-1)).toBe('Converted 2 of 2.')
  })

  test('reads an .mxl package', async () => {
    const url = new URL('../tests/corpus/abbott-think-of-today.mxl', import.meta.url)
    const packed = join(dir, 'packed.mxl')
    writeFileSync(packed, readFileSync(url))

    const code = await run(['to-mnx', packed, '-o', dir], io)

    expect(code).toBe(0)
    expect(() => readFileSync(join(dir, 'packed.mnx'))).not.toThrow()
  })
})

describe('a file the converter refuses', () => {
  test('is reported, the others still convert, and the run fails', async () => {
    const bad = input('bad.xml', '<not-a-score/>')
    const good = input('good.xml', LOSSLESS)

    const code = await run(['to-mnx', bad, good], io)

    expect(code).toBe(1)
    expect(lines.some((line) => line.includes('bad.xml') && line.includes('score-partwise'))).toBe(
      true,
    )
    expect(() => readFileSync(join(dir, 'good.mnx'))).not.toThrow()
    expect(lines.at(-1)).toBe('Converted 1 of 2, 1 refused.')
  })
})

describe('two inputs that would write to the same file', () => {
  test('are caught rather than one silently overwriting the other', async () => {
    // Same basename, different directories, into one --out.
    const a = input('one/song.xml', LOSSLESS)
    const b = input('two/song.xml', LOSSLESS.replace('<step>C</step>', '<step>D</step>'))
    const out = join(dir, 'merged')

    const code = await run(['to-mnx', a, b, '-o', out], io)

    expect(code).toBe(1)
    expect(lines.some((line) => line.includes('would overwrite'))).toBe(true)
    // The first write stands, and the second is skipped.
    const mnx = JSON.parse(readFileSync(join(out, 'song.mnx'), 'utf8')) as {
      parts: {
        measures: { sequences: { content: { notes?: { pitch: { step: string } }[] }[] }[] }[]
      }[]
    }
    expect(schemaErrors(mnx)).toEqual([])
    expect(mnx.parts[0]?.measures[0]?.sequences[0]?.content[0]?.notes?.[0]?.pitch.step).toBe('C')
  })
})

describe('an output that cannot be checked after it is written', () => {
  test('does not block the outputs after it', async () => {
    const a = input('a.xml', LOSSLESS)
    const b = input('b.xml', LOSSLESS)
    failStat.path = join(dir, 'a.mnx')

    const code = await run([a, b], io)

    expect(code).toBe(0)
    expect(() => readFileSync(join(dir, 'b.mnx'))).not.toThrow()
    expect(lines.at(-1)).toBe('Converted 2 of 2.')
  })
})

/** Every file under root, mapped to its bytes. Links are left out. */
function snapshot(root: string): Map<string, string> {
  const files = new Map<string, string>()
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory() || entry.isSymbolicLink()) continue
    const path = join(entry.parentPath, entry.name)
    files.set(path, readFileSync(path, 'latin1'))
  }
  return files
}

describe('a --report that names a file the run reads or writes', () => {
  const JSON_NAME = /^--report .* must end in \.json\.$/
  const INPUT = /^--report .* would overwrite the input /
  const OUT = /^--report .* names the --out directory or one above it\.$/
  // Each case returns the command line, and the message that refuses it. The
  // run must refuse it before it writes anything. An output ends in .mnx, so
  // the .json rule keeps the report off every output.
  const cases: [string, () => string[], RegExp][] = [
    [
      'the output of its only input',
      () => [input('song.musicxml', LOSSLESS), '--report', join(dir, 'song.mnx')],
      JSON_NAME,
    ],
    [
      'the output of another input',
      () => [input('a.xml', LOSSLESS), input('b.xml', LOSSY), '--report', join(dir, 'a.mnx')],
      JSON_NAME,
    ],
    [
      'an output in the --out directory',
      () => [
        input('song.xml', LOSSLESS),
        '-o',
        join(dir, 'out'),
        '--report',
        join(dir, 'out', 'song.mnx'),
      ],
      JSON_NAME,
    ],
    // An input can be named anything, so these reach the input check.
    ['its input', () => [input('song.json', LOSSLESS), '--report', join(dir, 'song.json')], INPUT],
    [
      'an input by a relative path',
      () => {
        const file = input('song.json', LOSSLESS)
        return [file, '--report', relative(process.cwd(), file)]
      },
      INPUT,
    ],
    [
      'an input by a path with . and .. in it',
      () => {
        const file = input('song.json', LOSSLESS)
        mkdirSync(join(dir, 'sub'))
        return [file, '--report', `${dir}/./sub/../song.json`]
      },
      INPUT,
    ],
    [
      'an input through a symbolic link',
      () => {
        const file = input('song.xml', LOSSLESS)
        symlinkSync(file, join(dir, 'link.json'))
        return [file, '-o', join(dir, 'out'), '--report', join(dir, 'link.json')]
      },
      INPUT,
    ],
    [
      'an input through a hard link',
      () => {
        const file = input('song.xml', LOSSLESS)
        linkSync(file, join(dir, 'link.json'))
        return [file, '-o', join(dir, 'out'), '--report', join(dir, 'link.json')]
      },
      INPUT,
    ],
    [
      'an input through a linked directory',
      () => {
        const file = input('song.json', LOSSLESS)
        symlinkSync(dir, join(dir, 'alias'))
        return [file, '--report', join(dir, 'alias', 'song.json')]
      },
      INPUT,
    ],
    [
      'an input that the converter refuses',
      () => [input('bad.json', '<not-a-score/>'), '--report', join(dir, 'bad.json')],
      INPUT,
    ],
    [
      'an input by a path with .. through a directory not made yet',
      () => [input('song.json', LOSSLESS), '--report', `${dir}/new/../song.json`],
      INPUT,
    ],
    // parseArgs takes the word after --report as its value.
    [
      'a score that is not an input',
      () => [input('song.xml', LOSSLESS), '--report', input('other.mxl', 'a score')],
      JSON_NAME,
    ],
    ['empty', () => [input('song.xml', LOSSLESS), '--report='], /^--report needs a file name\.$/],
    [
      'a file with no extension',
      () => [input('song.xml', LOSSLESS), '--report', input('score', 'a score')],
      JSON_NAME,
    ],
    [
      'an output with a dot after it',
      () => [input('song.xml', LOSSLESS), '--report', `${dir}/song.mnx.`],
      JSON_NAME,
    ],
    [
      'a .json name with more after it',
      () => [input('song.xml', LOSSLESS), '--report', join(dir, 'r.json.txt')],
      JSON_NAME,
    ],
    [
      'a directory not made yet',
      () => [input('song.xml', LOSSLESS), '--report', `${dir}/new/`],
      JSON_NAME,
    ],
    [
      'an --out directory not made yet',
      () => [
        input('song.xml', LOSSLESS),
        '-o',
        join(dir, 'x.json'),
        '--report',
        join(dir, 'x.json'),
      ],
      OUT,
    ],
    [
      'a parent of an --out directory not made yet',
      () => [
        input('song.xml', LOSSLESS),
        '-o',
        join(dir, 'x.json', 'out'),
        '--report',
        join(dir, 'x.json'),
      ],
      OUT,
    ],
    [
      'an existing --out directory',
      () => {
        mkdirSync(join(dir, 'out.json'))
        return [
          input('song.xml', LOSSLESS),
          '-o',
          join(dir, 'out.json'),
          '--report',
          join(dir, 'out.json'),
        ]
      },
      /^--report .* is a directory\.$/,
    ],
    [
      'a directory',
      () => {
        mkdirSync(join(dir, 'report.json'))
        return [input('song.xml', LOSSLESS), '--report', join(dir, 'report.json')]
      },
      /^--report .* is a directory\.$/,
    ],
    [
      'given twice',
      () => [
        input('song.xml', LOSSLESS),
        '--report',
        join(dir, 'one.json'),
        '--report',
        join(dir, 'two.json'),
      ],
      /^--report is given more than once\.$/,
    ],
  ]

  test.each(cases)('is refused when it is %s, and nothing is written', async (_, argv, message) => {
    const args = argv()
    const before = snapshot(dir)

    const code = await run(args, io)

    expect(code).toBe(2)
    expect(snapshot(dir)).toEqual(before)
    expect(lines[0]).toMatch(message)
  })

  test('is written under a .json name in capitals', async () => {
    const reportPath = join(dir, 'REPORT.JSON')

    expect(await run([input('song.xml', LOSSLESS), '--report', reportPath], io)).toBe(0)
    expect(() => readFileSync(reportPath)).not.toThrow()
  })

  test('is written when it names an existing file the run does not touch', async () => {
    const file = input('song.xml', LOSSLESS)
    const reportPath = input('old-report.json', 'stale')

    expect(await run([file, '--report', reportPath], io)).toBe(0)
    expect(JSON.parse(readFileSync(reportPath, 'utf8'))).toEqual({ [file]: [] })
  })
})

describe('a --report and an --out that differ only in letter case', () => {
  const paths = () => ({ out: join(dir, 'X.json', 'out'), report: join(dir, 'x.json') })

  test('are refused where the file system ignores case, and nothing is written', async () => {
    ignoreCase.value = true
    const file = input('song.xml', LOSSLESS)
    const { out, report } = paths()
    const before = snapshot(dir)

    const code = await run([file, '-o', out, '--report', report], io)

    expect(code).toBe(2)
    expect(snapshot(dir)).toEqual(before)
    expect(lines).toEqual([
      `--report ${report} names the --out directory or one above it, in another letter case.`,
    ])
  })

  test('are both written where the file system tells the case apart', async () => {
    const file = input('song.xml', LOSSLESS)
    const { out, report } = paths()

    expect(await run([file, '-o', out, '--report', report], io)).toBe(0)
    expect(readdirSync(out)).toEqual(['song.mnx'])
    expect(JSON.parse(readFileSync(report, 'utf8'))).toEqual({ [file]: [] })
  })
})

describe('a --report whose path runs through an output', () => {
  test.each([
    ['beside its input', 'a.mnx/r.json', []],
    ['with more directories below it', 'a.mnx/new/r.json', []],
    ['through a link to it', 'link/r.json', []],
    ['of a later input', 'b.mnx/r.json', []],
    ['in --out', 'out/a.mnx/r.json', ['-o', 'out']],
    ['through .. after a directory not made yet', 'new/../a.mnx/r.json', []],
  ])('is refused, %s, and nothing is written', async (_, given, options) => {
    const files = [input('a.xml', LOSSLESS), input('b.xml', LOSSLESS)]
    symlinkSync('a.mnx', join(dir, 'link'))
    const report = `${dir}/${given}`
    const before = snapshot(dir)

    const code = await run(
      [...files, ...options.map((o) => (o === 'out' ? join(dir, o) : o)), '--report', report],
      io,
    )

    expect(code).toBe(2)
    expect(snapshot(dir)).toEqual(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^--report .* runs through the output .*[ab]\.mnx\.$/)
  })

  // The output replaces the link, so the report's path would then lead nowhere.
  test('is refused when the output replaces a link on the way', async () => {
    const file = input('a.xml', LOSSLESS)
    mkdirSync(join(dir, 'data'))
    symlinkSync('data', join(dir, 'a.mnx'))
    const report = join(dir, 'a.mnx', 'r.json')

    expect(await run([file, '--report', report], io)).toBe(2)
    expect(lines).toEqual([`--report ${report} runs through the output ${join(dir, 'a.mnx')}.`])
    expect(lstatSync(join(dir, 'a.mnx')).isSymbolicLink()).toBe(true)
  })

  test('is refused in another letter case where the file system ignores case', async () => {
    ignoreCase.value = true
    const file = input('a.xml', LOSSLESS)
    const before = snapshot(dir)

    expect(await run([file, '--report', join(dir, 'A.mnx', 'r.json')], io)).toBe(2)
    expect(snapshot(dir)).toEqual(before)
  })

  test('is written where the path only looks like one', async () => {
    const file = input('a.xml', LOSSLESS)

    for (const given of ['A.mnx/r.json', 'a.mnx.d/r.json', 'new/a.mnx/r.json', 'a.mnx/../r.json']) {
      expect(await run([file, '--report', `${dir}/${given}`], io)).toBe(0)
    }
    expect(readdirSync(dir).sort()).toEqual(['A.mnx', 'a.mnx', 'a.mnx.d', 'a.xml', 'new', 'r.json'])
  })
})

describe('an output that would overwrite an input', () => {
  test('is skipped when it is the input itself', async () => {
    const file = input('song.mnx', LOSSLESS)

    const code = await run([file], io)

    expect(code).toBe(1)
    expect(readFileSync(file, 'utf8')).toBe(LOSSLESS)
    expect(lines[0]).toBe(`${file}: would overwrite the input ${file}; skipped.`)
    expect(lines.at(-1)).toBe('Converted 0 of 1, 1 skipped.')
  })

  test('is skipped when it is another input', async () => {
    const xml = input('song.xml', LOSSLESS)
    const mnx = input('song.mnx', LOSSY)

    // song.xml writes song.mnx beside it, which is the second input.
    const code = await run([xml, mnx], io)

    expect(code).toBe(1)
    expect(readFileSync(mnx, 'utf8')).toBe(LOSSY)
    expect(lines[0]).toBe(`${xml}: would overwrite the input ${mnx}; skipped.`)
  })

  test('is skipped when the input is named through a link', async () => {
    const file = input('song.xml', LOSSLESS)
    const out = join(dir, 'out')
    mkdirSync(out)
    symlinkSync(file, join(out, 'song.mnx'))

    const code = await run([file, '-o', out], io)

    expect(code).toBe(1)
    expect(readFileSync(file, 'utf8')).toBe(LOSSLESS)
  })
})

describe('a file system that reports an inode of 0 for every file', () => {
  beforeEach(() => {
    noInode.value = true
  })

  test('does not make a second run skip its outputs', async () => {
    const files = [input('a.xml', LOSSLESS), input('b.xml', LOSSY)]
    for (const name of ['a.mnx', 'b.mnx', 'r.json']) writeFileSync(join(dir, name), 'old')

    expect(await run([...files, '--report', join(dir, 'r.json')], io)).toBe(0)
    for (const name of ['a.mnx', 'b.mnx', 'r.json']) {
      expect(readFileSync(join(dir, name), 'utf8')).not.toBe('old')
    }
  })

  // Each case returns the command line, and the input that it must not write.
  test.each<[string, () => [string[], string]]>([
    [
      'itself',
      () => {
        const file = input('song.mnx', LOSSLESS)
        return [[file], file]
      },
    ],
    [
      'the second one',
      () => {
        const second = input('b.mnx', LOSSY)
        return [[input('a.xml', LOSSLESS), input('b.xml', LOSSLESS), second], second]
      },
    ],
    [
      'through a symbolic link',
      () => {
        const file = input('song.xml', LOSSLESS)
        mkdirSync(join(dir, 'out'))
        symlinkSync(file, join(dir, 'out', 'song.mnx'))
        return [[file, '-o', join(dir, 'out')], file]
      },
    ],
    [
      'through a hard link',
      () => {
        const file = input('song.xml', LOSSLESS)
        mkdirSync(join(dir, 'out'))
        linkSync(file, join(dir, 'out', 'song.mnx'))
        return [[file, '-o', join(dir, 'out')], file]
      },
    ],
    [
      'in another letter case',
      () => {
        ignoreCase.value = true
        const file = input('SONG.mnx', LOSSLESS)
        return [[file, input('song.xml', LOSSLESS)], file]
      },
    ],
  ])('does not let an output replace an input, %s', async (_, setUp) => {
    const [argv, kept] = setUp()
    const before = snapshot(dir)

    expect(await run(argv, io)).toBe(1)
    expect(lines.some((line) => line.endsWith(`would overwrite the input ${kept}; skipped.`))).toBe(
      true,
    )
    for (const [path, text] of before) expect(readFileSync(path, 'latin1')).toBe(text)
  })

  test('does not let a report replace an input', async () => {
    const file = input('song.json', LOSSLESS)
    symlinkSync(file, join(dir, 'link.json'))

    expect(await run([file, '--report', join(dir, 'link.json')], io)).toBe(2)
    expect(readFileSync(file, 'utf8')).toBe(LOSSLESS)
  })

  test('does not let an output replace an earlier one', async () => {
    const files = [input('one/song.xml', LOSSLESS), input('two/song.xml', LOSSY)]

    expect(await run([...files, '-o', join(dir, 'out')], io)).toBe(1)
    expect(lines.at(-1)).toBe('Converted 1 of 2, 1 skipped.')
  })
})

describe('a --report that reaches an input only once the outputs are written', () => {
  // The link dangles until the run makes the --out directory, and then leads
  // to the input's directory.
  test('is not written, and the run fails', async () => {
    const score = input('s.xml', LOSSLESS)
    const file = input('data/song.json', LOSSLESS)
    mkdirSync(join(dir, 'r'))
    symlinkSync('../new/../data', join(dir, 'r', 'D'))
    const reportPath = join(dir, 'r', 'D', 'song.json')

    const code = await run([score, file, '--out', join(dir, 'new'), '--report', reportPath], io)

    expect(code).toBe(1)
    expect(readFileSync(file, 'utf8')).toBe(LOSSLESS)
    expect(lines).toContain(
      `could not write the report ${reportPath}: it would overwrite the input ${file}.`,
    )
  })
})

describe('a path with .. in it', () => {
  // other/link leads to real/deeper, so other/link/.. is real.
  beforeEach(() => {
    mkdirSync(join(dir, 'real', 'deeper'), { recursive: true })
    mkdirSync(join(dir, 'other'))
    symlinkSync(join(dir, 'real', 'deeper'), join(dir, 'other', 'link'))
  })

  test('after a link puts the output beside the input that was read', async () => {
    input('real/song.xml', LOSSLESS)
    const old = input('other/song.mnx', 'old')
    const file = `${dir}/other/link/../song.xml`

    expect(await run([file], io)).toBe(0)
    expect(lines[0]).toBe(`${file} -> ${join(dir, 'real', 'song.mnx')}`)
    expect(readdirSync(join(dir, 'real')).sort()).toEqual(['deeper', 'song.mnx', 'song.xml'])
    expect(readFileSync(old, 'utf8')).toBe('old')
  })

  test('after a link does not let an output overwrite an input', async () => {
    const file = input('real/song.mnx', LOSSLESS)

    expect(await run([`${dir}/other/link/../song.mnx`], io)).toBe(1)
    expect(readFileSync(file, 'utf8')).toBe(LOSSLESS)
    expect(lines[0]).toMatch(/would overwrite the input/)
  })

  test('after a link in --out selects the directory above the link target', async () => {
    const file = input('song.xml', LOSSLESS)

    expect(await run([file, '-o', `${dir}/other/link/../out`], io)).toBe(0)
    expect(readdirSync(join(dir, 'real', 'out'))).toEqual(['song.mnx'])
    expect(readdirSync(join(dir, 'other'))).toEqual(['link'])
  })

  test('after a directory not made yet in --out does not make that directory', async () => {
    const file = input('song.xml', LOSSLESS)

    expect(await run([file, '-o', `${dir}/new/../out`], io)).toBe(0)
    expect(lines[0]).toBe(`${file} -> ${join(dir, 'out', 'song.mnx')}`)
    expect(readdirSync(dir).sort()).toEqual(['other', 'out', 'real', 'song.xml'])
  })

  const reports = [
    ['after a link', 'other/link/../'],
    ['after a link and a directory not made yet', 'other/link/../new/../'],
    ['after a directory not made yet and then a link', 'other/new/../link/../'],
  ] as const

  test.each(reports)('in --report, %s, writes above the link target', async (_, given) => {
    const file = input('real/song.json', LOSSLESS)

    expect(await run([file, '--report', `${dir}/${given}report.json`], io)).toBe(0)
    expect(JSON.parse(readFileSync(join(dir, 'real', 'report.json'), 'utf8'))).toEqual({
      [file]: [],
    })
    expect(readdirSync(join(dir, 'other'))).toEqual(['link'])
  })

  test.each(reports)('in --report, %s, is refused when it names an input', async (_, given) => {
    const file = input('real/song.json', LOSSLESS)
    const before = snapshot(dir)

    expect(await run([file, '--report', `${dir}/${given}song.json`], io)).toBe(2)
    expect(snapshot(dir)).toEqual(before)
    expect(lines[0]).toMatch(/would overwrite the input/)
  })

  test('is refused in --out after a link that the report would replace', async () => {
    const file = input('song.xml', LOSSLESS)
    symlinkSync('gone', join(dir, 'link.json'))
    const report = join(dir, 'link.json')

    expect(await run([file, '-o', `${report}/out`, '--report', report], io)).toBe(2)
    expect(lines[0]).toBe(`--report ${report} names the --out directory or one above it.`)
  })

  test('is compared by the directories it leads to', async () => {
    const file = input('song.xml', LOSSLESS)
    const report = join(dir, 'real', 'x.json')
    const before = snapshot(dir)

    const code = await run([file, '-o', `${dir}/other/link/../x.json/out`, '--report', report], io)

    expect(code).toBe(2)
    expect(snapshot(dir)).toEqual(before)
    expect(lines[0]).toBe(`--report ${report} names the --out directory or one above it.`)
  })
})

describe('the temporary file a write goes through', () => {
  test('does not write through a link at its name', async () => {
    fixedBytes.value = Buffer.alloc(6)
    const a = input('a.xml', LOSSLESS)
    const b = input('b.xml', LOSSY)
    symlinkSync(b, join(dir, '.000000000000.partial'))

    const code = await run([a], io)

    expect(code).toBe(1)
    expect(readFileSync(b, 'utf8')).toBe(LOSSY)
    expect(lines[0]).toMatch(/could not write .*EEXIST/)
  })

  test('is never one that exists already', async () => {
    fixedBytes.value = Buffer.alloc(6)
    const file = input('song.xml', LOSSLESS)
    const taken = input('.000000000000.partial', 'taken')

    const code = await run([file], io)

    expect(code).toBe(1)
    expect(readFileSync(taken, 'utf8')).toBe('taken')
    expect(lines[0]).toMatch(/could not write .*EEXIST/)
  })

  test.skipIf(!existsSync('/proc/self/fd'))('is closed once it is written', async () => {
    const open = () => readdirSync('/proc/self/fd').length
    const files = ['a.xml', 'b.xml', 'c.xml'].map((name) => input(name, LOSSLESS))
    const before = open()

    expect(await run(files, io)).toBe(0)
    expect(open()).toBe(before)
  })

  test.skipIf(!existsSync('/proc/self/fd'))('is closed when the write fails', async () => {
    failWrite.value = true
    const file = input('song.xml', LOSSLESS)
    const before = readdirSync('/proc/self/fd').length

    expect(await run([file], io)).toBe(1)
    expect(readdirSync('/proc/self/fd')).toHaveLength(before)
  })

  test('is removed when the rename fails, whatever the error', async () => {
    failRename.code = 'EEXIST'
    const file = input('song.xml', LOSSLESS)

    const code = await run([file], io)

    expect(code).toBe(1)
    expect(lines[0]).toMatch(/could not write .*EEXIST/)
    expect(readdirSync(dir)).toEqual(['song.xml'])
  })

  test('is removed when the write fails part way', async () => {
    failWrite.value = true
    const file = input('song.xml', LOSSLESS)

    const code = await run([file], io)

    expect(code).toBe(1)
    expect(lines[0]).toMatch(/could not write .*ENOSPC/)
    expect(readdirSync(dir)).toEqual(['song.xml'])
  })

  test('is removed, and nothing is written, when the close fails', async () => {
    failClose.code = 'EIO'
    const file = input('song.xml', LOSSLESS)

    expect(await run([file], io)).toBe(1)
    expect(lines[0]).toMatch(/could not write .*EIO: close failed/)
    expect(readdirSync(dir)).toEqual(['song.xml'])
  })

  test('reports the write that failed, not the close after it', async () => {
    failWrite.value = true
    failClose.code = 'EIO'
    const file = input('song.xml', LOSSLESS)

    expect(await run([file], io)).toBe(1)
    expect(lines[0]).toMatch(/could not write .*ENOSPC/)
    expect(readdirSync(dir)).toEqual(['song.xml'])
  })

  test('reports the write that failed, not the removal after it', async () => {
    failWrite.value = true
    failRemove.code = 'EACCES'

    expect(await run([input('song.xml', LOSSLESS)], io)).toBe(1)
    expect(lines[0]).toMatch(/could not write .*ENOSPC/)
  })

  test('reports the rename that failed, not the removal after it', async () => {
    failRename.code = 'EBUSY'
    failRemove.code = 'EPERM'

    expect(await run([input('song.xml', LOSSLESS)], io)).toBe(1)
    expect(lines[0]).toMatch(/could not write .*EBUSY/)
  })

  test('reports why it could not be made', async () => {
    const file = input('song.xml', LOSSLESS)
    const out = join(dir, 'locked')
    mkdirSync(out, { mode: 0o555 })

    const code = await run([file, '-o', out], io)

    expect(code).toBe(1)
    expect(lines[0]).toMatch(/could not write .*EACCES/)
  })

  test('fits beside an output with a name as long as the system allows', async () => {
    const name = 'x'.repeat(250)
    const file = input(`${name}.xml`, LOSSLESS)
    const out = join(dir, 'out')

    expect(await run([file, '-o', out], io)).toBe(0)
    expect(readdirSync(out)).toEqual([`${name}.mnx`])
  })

  test('is not left behind', async () => {
    const file = input('song.xml', LOSSLESS)

    await run([file, '--report', join(dir, 'report.json')], io)

    expect(readdirSync(dir).sort()).toEqual(['report.json', 'song.mnx', 'song.xml'])
  })
})

describe('a --report that is a link', () => {
  test('to an output not written yet is replaced, not written through', async () => {
    const file = input('song.xml', LOSSLESS)
    const out = join(dir, 'out')
    const reportPath = join(dir, 'report.json')
    symlinkSync(join(out, 'song.mnx'), reportPath)

    const code = await run([file, '-o', out, '--report', reportPath], io)

    expect(code).toBe(0)
    expect(schemaErrors(JSON.parse(readFileSync(join(out, 'song.mnx'), 'utf8')))).toEqual([])
    expect(lstatSync(reportPath).isSymbolicLink()).toBe(false)
    expect(JSON.parse(readFileSync(reportPath, 'utf8'))).toEqual({ [file]: [] })
  })
})

describe('one input named twice', () => {
  test('in two path forms is written once, and the second is skipped', async () => {
    const file = input('song.xml', LOSSLESS)
    const again = relative(process.cwd(), file)

    const code = await run([file, again], io)

    expect(code).toBe(1)
    expect(lines.slice(0, 2)).toEqual([
      `${file} -> ${join(dir, 'song.mnx')}`,
      `${again}: would overwrite ${join(dirname(again), 'song.mnx')}, already written from ${file}; skipped.`,
    ])
    expect(readdirSync(dir).sort()).toEqual(['song.mnx', 'song.xml'])
  })

  test('is called by the first name it was given', async () => {
    const file = input('song.mnx', LOSSLESS)
    const again = relative(process.cwd(), file)

    const code = await run([file, again], io)

    expect(code).toBe(1)
    expect(lines.slice(0, 2)).toEqual([
      `${file}: would overwrite the input ${file}; skipped.`,
      `${again}: would overwrite the input ${file}; skipped.`,
    ])
  })
})

describe('any run', () => {
  // Every input either converts or is refused, and no input changes.
  test.each([
    ['beside the inputs', [] as string[]],
    ['into --out', ['-o', 'out']],
    ['with a report', ['--report', 'report.json']],
    [
      'with every option',
      ['-o', 'out', '--report', 'out/report.json', '--validate', '--fail-on-loss'],
    ],
  ])('leaves every input as it was, %s', async (_, options) => {
    const files = [
      input('a.musicxml', LOSSLESS),
      input('a.xml', LOSSY),
      input('b.mnx', LOSSLESS),
      input('nested/c.xml', LOSSLESS),
      input('bad.xml', '<not-a-score/>'),
    ]
    const resolved = options.map((option) => (option.startsWith('-') ? option : join(dir, option)))
    const before = snapshot(dir)

    await run([...files, ...resolved], io)

    const after = snapshot(dir)
    for (const file of files) expect(after.get(file)).toBe(before.get(file))
  })
})

describe('a report into a directory that does not exist', () => {
  test('is written rather than crashing after the outputs are', async () => {
    const file = input('song.xml', LOSSY)
    const reportPath = join(dir, 'new', 'nested', 'report.json')

    const code = await run(['to-mnx', file, '-o', dir, '--report', reportPath], io)

    expect(code).toBe(0)
    expect(() => readFileSync(reportPath)).not.toThrow()
  })
})

describe('an output that cannot be written', () => {
  test('is reported, the others still convert, and the run fails', async () => {
    const blocked = input('blocked.xml', LOSSLESS)
    const good = input('good.xml', LOSSLESS)
    // A directory where the output file would go.
    mkdirSync(join(dir, 'blocked.mnx'))

    const code = await run(['to-mnx', blocked, good, '--report', join(dir, 'report.json')], io)

    expect(code).toBe(1)
    expect(lines[0]).toMatch(/^.*blocked\.xml: could not write .*blocked\.mnx: .*EISDIR/)
    expect(() => readFileSync(join(dir, 'good.mnx'))).not.toThrow()
    expect(lines.at(-1)).toBe('Converted 1 of 2, 1 not written.')
    const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')) as object
    expect(Object.keys(report)).toEqual([good])
  })

  test('leaves nothing behind where it was to be written', async () => {
    const blocked = input('blocked.xml', LOSSLESS)
    mkdirSync(join(dir, 'blocked.mnx'))

    await run(['to-mnx', blocked], io)

    expect(readdirSync(dir).sort()).toEqual(['blocked.mnx', 'blocked.xml'])
  })

  // Nothing was written from the first, so the second is not a collision.
  test('does not block a later input with the same output', async () => {
    const one = input('one/song.xml', LOSSLESS)
    const two = input('two/song.xml', LOSSLESS)
    const out = join(dir, 'out')
    mkdirSync(join(out, 'song.mnx'), { recursive: true })

    await run(['to-mnx', one, two, '-o', out], io)

    expect(lines.filter((line) => line.includes('could not write'))).toHaveLength(2)
    expect(lines.some((line) => line.includes('would overwrite'))).toBe(false)
  })

  test('into an --out that cannot be made is reported for every file', async () => {
    const one = input('one.xml', LOSSLESS)
    const two = input('two.xml', LOSSLESS)
    const file = input('plain-file', '')

    const code = await run(['to-mnx', one, two, '-o', join(file, 'out')], io)

    expect(code).toBe(1)
    expect(lines.filter((line) => line.includes('could not write'))).toHaveLength(2)
    expect(lines.at(-1)).toBe('Converted 0 of 2, 2 not written.')
  })
})

describe('a --report whose path runs through a file', () => {
  test.each([
    ['directly below it', 'plain-file/report.json', 'plain-file'],
    ['with more directories below it', 'plain-file/new/report.json', 'plain-file'],
    ['through a link to it', 'link/report.json', 'link'],
    ['below an input', 'song.xml/report.json', 'song.xml'],
  ])('is refused, %s, and nothing is written', async (_, given, through) => {
    const file = input('song.xml', LOSSLESS)
    input('plain-file', '')
    symlinkSync('plain-file', join(dir, 'link'))
    const report = join(dir, given)
    const before = snapshot(dir)

    expect(await run([file, '--report', report], io)).toBe(2)
    expect(snapshot(dir)).toEqual(before)
    expect(lines).toEqual([`--report ${report} runs through the file ${join(dir, through)}.`])
  })
})

describe('a report that cannot be written', () => {
  test('is reported after the outputs are written, and the run fails', async () => {
    const file = input('song.xml', LOSSLESS)
    const reportPath = join(dir, `${'long'.repeat(100)}.json`)

    const code = await run(['to-mnx', file, '--report', reportPath], io)

    expect(code).toBe(1)
    expect(() => readFileSync(join(dir, 'song.mnx'))).not.toThrow()
    expect(lines).toContainEqual(
      expect.stringMatching(/^could not write the report .*ENAMETOOLONG/),
    )
  })
})

describe('an --out that is not one directory', () => {
  test.each([
    ['empty', ['--out=']],
    ['given twice', ['-o', 'one', '-o', 'two']],
  ])('is refused when it is %s, and nothing is written', async (_, options) => {
    const file = input('song.xml', LOSSLESS)
    const before = snapshot(dir)

    const code = await run([file, ...options], io)

    expect(code).toBe(2)
    expect(snapshot(dir)).toEqual(before)
    expect(lines[0]).toMatch(/^--out /)
  })
})

describe('file names', () => {
  test('takes a name after -- as a file, even one that starts with a dash', async () => {
    const file = input('-song.xml', LOSSLESS)

    const code = await run(['to-mnx', '-o', join(dir, 'out'), '--', file], io)

    expect(code).toBe(0)
    expect(() => readFileSync(join(dir, 'out', '-song.mnx'))).not.toThrow()
  })

  test('drops an extension in capitals', async () => {
    const url = new URL('../tests/corpus/abbott-think-of-today.mxl', import.meta.url)
    const packed = join(dir, 'SONG.MXL')
    writeFileSync(packed, readFileSync(url))

    expect(await run([packed], io)).toBe(0)
    expect(readdirSync(dir).sort()).toEqual(['SONG.MXL', 'SONG.mnx'])
  })

  test('replaces a .mnx from an earlier run', async () => {
    const file = input('song.xml', LOSSLESS)
    writeFileSync(join(dir, 'song.mnx'), 'old')

    expect(await run([file], io)).toBe(0)
    expect(schemaErrors(JSON.parse(readFileSync(join(dir, 'song.mnx'), 'utf8')))).toEqual([])
  })

  test('leaves a .mnx from an earlier run when the input is now refused', async () => {
    const file = input('song.xml', '<not-a-score/>')
    writeFileSync(join(dir, 'song.mnx'), 'old')

    expect(await run([file], io)).toBe(1)
    expect(readFileSync(join(dir, 'song.mnx'), 'utf8')).toBe('old')
  })
})

describe('the report', () => {
  test('holds every written file, keyed by its path as given', async () => {
    const lossless = input('lossless.xml', LOSSLESS)
    const lossy = input('lossy.xml', LOSSY)
    const refused = input('refused.xml', '<not-a-score/>')
    const blocked = input('blocked.xml', LOSSLESS)
    const self = input('self.mnx', LOSSLESS)
    const relativeLossy = relative(process.cwd(), lossy)
    mkdirSync(join(dir, 'blocked.mnx'))
    const reportPath = join(dir, 'report.json')

    await run([lossless, relativeLossy, refused, blocked, self, '--report', reportPath], io)

    const report = JSON.parse(readFileSync(reportPath, 'utf8')) as Record<
      string,
      { code: string }[]
    >
    expect(Object.keys(report)).toEqual([lossless, relativeLossy])
    expect(report[lossless]).toEqual([])
    expect(report[relativeLossy]?.map((warning) => warning.code)).toEqual([
      'unrepresentable:element',
    ])
  })

  test('is written when no file converts', async () => {
    const reportPath = join(dir, 'report.json')

    const code = await run([input('bad.xml', '<not-a-score/>'), '--report', reportPath], io)

    expect(code).toBe(1)
    expect(JSON.parse(readFileSync(reportPath, 'utf8'))).toEqual({})
  })
})

describe('the summary', () => {
  test('counts each outcome on its own', async () => {
    const files = [
      input('lossless.xml', LOSSLESS),
      input('lossy.xml', LOSSY),
      input('refused.xml', '<not-a-score/>'),
      input('blocked.xml', LOSSLESS),
      input('self.mnx', LOSSLESS),
    ]
    mkdirSync(join(dir, 'blocked.mnx'))

    const code = await run(files, io)

    expect(code).toBe(1)
    expect(lines.at(-1)).toBe(
      'Converted 2 of 5, 1 refused, 1 skipped, 1 not written, 1 with losses.',
    )
  })
})

describe('a file that cannot be read', () => {
  test('is reported like a refused one, not thrown', async () => {
    const code = await run(['to-mnx', join(dir, 'missing.xml')], io)

    expect(code).toBe(1)
    expect(lines[0]).toContain('missing.xml')
  })

  // A missing input has no file to match, so nothing collides with it.
  test('does not block the files after it', async () => {
    const good = input('good.xml', LOSSLESS)

    const code = await run([join(dir, 'missing.xml'), good], io)

    expect(code).toBe(1)
    expect(lines.at(-1)).toBe('Converted 1 of 2, 1 refused.')
  })

  test('does not block a new report', async () => {
    const reportPath = join(dir, 'report.json')

    const code = await run([join(dir, 'missing.xml'), '--report', reportPath], io)

    expect(code).toBe(1)
    expect(JSON.parse(readFileSync(reportPath, 'utf8'))).toEqual({})
  })
})

describe('reporting losses', () => {
  test('--report writes every file’s warnings as JSON', async () => {
    const file = input('song.xml', LOSSY)
    const reportPath = join(dir, 'report.json')

    await run(['to-mnx', file, '-o', dir, '--report', reportPath], io)

    const report = JSON.parse(readFileSync(reportPath, 'utf8')) as Record<
      string,
      { code: string }[]
    >
    expect(report[file]?.[0]?.code).toBe('unrepresentable:element')
  })

  test('--fail-on-loss returns 3 when a file loses notation', async () => {
    const file = input('song.xml', LOSSY)

    const code = await run(['to-mnx', file, '-o', dir, '--fail-on-loss'], io)

    expect(code).toBe(3)
    expect(lines[0]).toBe(`${file} -> ${join(dir, 'song.mnx')} (1 lost)`)
    expect(lines.at(-1)).toBe('Converted 1 of 1, 1 with losses.')
  })

  test('--fail-on-loss returns zero when nothing is lost', async () => {
    const file = input('song.xml', LOSSLESS)

    expect(await run(['to-mnx', file, '-o', dir, '--fail-on-loss'], io)).toBe(0)
  })

  test('--fail-on-loss returns 1 when another file is refused', async () => {
    const lossy = input('lossy.xml', LOSSY)
    const refused = input('refused.xml', '<not-a-score/>')

    expect(await run(['to-mnx', lossy, refused, '-o', dir, '--fail-on-loss'], io)).toBe(1)
  })

  test('--fail-on-loss returns 1 when the lossy output is not valid MNX', async () => {
    const file = input('song.xml', LOSSY)
    const reject = () => ['/parts: must be an array']

    const code = await run(['to-mnx', file, '-o', dir, '--fail-on-loss', '--validate'], io, reject)

    expect(code).toBe(1)
  })
})

describe('checking the output against the schema', () => {
  test('--validate passes on a real conversion', async () => {
    const file = input('song.xml', LOSSY)

    const code = await run(['to-mnx', file, '-o', dir, '--validate'], io)

    expect(code).toBe(0)
    expect(lines.some((line) => line.includes('not valid MNX'))).toBe(false)
  })

  // A conversion never produces invalid MNX, so this test uses a check that
  // rejects.
  test('--validate reports every error and fails the run', async () => {
    const file = input('song.xml', LOSSLESS)
    const reject = () => ['/parts: must be an array', '/global: must be an object']

    const code = await run(['to-mnx', file, '-o', dir, '--validate'], io, reject)

    expect(code).toBe(1)
    expect(lines).toEqual([
      `${file}: the output is not valid MNX:`,
      '  /parts: must be an array',
      '  /global: must be an object',
      `${file} -> ${join(dir, 'song.mnx')}`,
      'Converted 1 of 1, 1 not valid MNX.',
    ])
  })

  test('the validator accepts a real document and rejects a broken one', async () => {
    const file = input('song.xml', LOSSLESS)
    await run(['to-mnx', file, '-o', dir], io)
    const mnx: unknown = JSON.parse(readFileSync(join(dir, 'song.mnx'), 'utf8'))

    expect(schemaErrors(mnx)).toEqual([])

    const errors = schemaErrors({ mnx: { version: 1 } })
    expect(errors).toEqual([
      "<root>: must have required property 'global'",
      "<root>: must have required property 'parts'",
    ])
  })
})

describe('the command line itself', () => {
  test('prints help as output and succeeds for --help', async () => {
    expect(await run(['--help'], io)).toBe(0)
    expect(printed[0]).toContain('Usage: musicxml-to-mnx <files...>')
    expect(lines).toEqual([])
  })

  test('prints the package version as output for --version', async () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version: string
    }

    expect(await run(['--version'], io)).toBe(0)
    expect(printed).toEqual([pkg.version])
    expect(lines).toEqual([])
  })

  test('writes nothing as output while converting', async () => {
    await run([input('song.xml', LOSSY), '--report', join(dir, 'report.json')], io)

    expect(printed).toEqual([])
  })

  test('reserves to-musicxml for the reverse direction', async () => {
    expect(await run(['to-musicxml', 'song.xml'], io)).toBe(2)
    expect(lines[0]).toContain('not available yet')
  })

  test('takes a name that is not a direction as a file', async () => {
    expect(await run(['sideways'], io)).toBe(1)
    expect(lines[0]).toContain('sideways')
  })

  test('shows help when nothing is given', async () => {
    expect(await run([], io)).toBe(2)
    expect(lines[0]).toContain('Usage')
  })

  test('refuses to run with to-mnx but no files', async () => {
    expect(await run(['to-mnx'], io)).toBe(2)
    expect(lines[0]).toContain('No input files')
    expect(lines[1]).toContain('Usage')
  })

  test('reports an unknown option', async () => {
    const code = await run(['to-mnx', '--wat'], io)

    expect(code).toBe(2)
    expect(String(lines[0]).toLowerCase()).toContain('unknown option')
    expect(lines[1]).toContain('Usage')
  })
})
