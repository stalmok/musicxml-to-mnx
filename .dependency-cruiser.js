// The import graph rules. They state the stage boundaries that
// docs/architecture.md explains. Crossing one is an architecture change, so
// amend that document first.
//
// These rules match resolved module paths, not the text of an import. They
// also catch what a per-file linter cannot: cycles, files nothing imports, and
// a dev-only dependency in the shipped library.

// The directories of the reader, and the other directories of it that each may
// import. Rules made from this table hold every module by its directory.
const READER_IMPORTS = {
  shared: [],
  notation: ['shared'],
  part: ['shared', 'notation'],
  measure: ['shared', 'notation', 'part'],
  notes: ['shared', 'notation', 'part', 'measure'],
  directions: ['shared', 'notation', 'part'],
  elements: ['shared', 'notation', 'part', 'measure', 'notes'],
  header: ['shared', 'notation', 'part'],
  score: ['shared', 'part'],
}

const readerDirectoryRules = Object.entries(READER_IMPORTS).map(([directory, imports]) => ({
  name: `reader-${directory}-imports`,
  comment: `A module in src/read/${directory}/ may import its own directory and ${
    imports.length > 0 ? imports.join(', ') : 'no other directory of the reader'
  }. READER_IMPORTS above states this for each directory.`,
  severity: 'error',
  from: { path: `^src/read/${directory}/`, pathNot: '\\.test\\.ts$' },
  to: { path: '^src/read/', pathNot: `^src/read/(${[directory, ...imports].join('|')})/` },
}))

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    // === Stage boundaries ===
    //
    // MusicXML knowledge stops at the reader and the MNX types start at the
    // writer. Both stages meet at the model, and neither knows the pipeline
    // that drives them.
    //
    // A unit test beside its source is held to the same stage boundaries as
    // the source, except the barrel rule.
    // A test that needs both stages is an end-to-end test and belongs in
    // tests/.
    //
    // The two rules below about what ships exempt tests, because a test
    // imports vitest, a devDependency, and reads fixtures through Node core
    // modules. Neither is shipped.
    {
      name: 'reader-knows-no-mnx',
      comment:
        'The reader produces the score model, so it must not know the MNX output shape, the pipeline, or the packaging layer.',
      severity: 'error',
      from: { path: '^src/read/' },
      to: { path: '^src/(write/|types/|convert\\.ts$|container\\.ts$)' },
    },
    {
      name: 'writer-knows-no-musicxml',
      comment:
        'The writer consumes the score model, so it must not know MusicXML, the XML layer, the pipeline, or the packaging layer.',
      severity: 'error',
      from: { path: '^src/write/' },
      to: { path: '^src/(read/|xml/|convert\\.ts$|container\\.ts$)' },
    },
    {
      name: 'model-is-a-boundary',
      comment:
        'The model depends on neither stage, the MNX types, nor the XML layer; that is what keeps it a boundary.',
      severity: 'error',
      from: { path: '^src/model/' },
      to: { path: '^src/(read/|write/|types/|xml/|convert\\.ts$|container\\.ts$)' },
    },
    {
      name: 'leaves-do-not-reach-back',
      comment:
        'The XML layer knows no music and the MNX types know only the wire format. Neither may import a stage or the model.',
      severity: 'error',
      from: { path: '^src/(xml|types)/' },
      to: { path: '^src/(read/|write/|model/|convert\\.ts$|container\\.ts$)' },
    },
    {
      name: 'shared-modules-stay-leaves',
      comment:
        'Errors, warnings, fractions, and ids are shared by both stages, so they must not import a stage, the model, the XML layer, the MNX types, or the pipeline.',
      severity: 'error',
      from: { path: '^src/(warnings|errors|fraction|ids)\\.ts$' },
      to: {
        path: '^src/(read/|write/|model/|types/|xml/|convert\\.ts$|container\\.ts$|index\\.ts$)',
      },
    },
    {
      name: 'stages-reach-no-barrel',
      comment:
        'The barrel re-exports the MNX types and the pipeline, so a stage reaching it crosses the same boundary by another door. A unit test beside its source may reach it: a test that asserts on converted MNX has to convert through the public API, which is what holds the output to the schema.',
      severity: 'error',
      from: { path: '^src/(read|write|model|xml|types)/', pathNot: '\\.test\\.ts$' },
      to: { path: '^src/index\\.ts$' },
    },
    {
      name: 'model-is-not-public-api',
      comment:
        'The model is internal and src/index.ts does not export it, so the public API must not name it.',
      severity: 'error',
      from: { path: '^src/index\\.ts$' },
      to: { path: '^src/model/' },
    },
    {
      name: 'cli-uses-public-api',
      comment:
        'The command is a consumer of the library, not a fourth stage: it goes through src/index.ts alone, like any other user of the package.',
      severity: 'error',
      from: { path: '^cli/' },
      to: { path: '^src/', pathNot: '^src/index\\.ts$' },
    },
    {
      name: 'library-does-not-import-the-command',
      comment:
        'The command depends on the library, so the library must not depend back on it. cli/ is a Node program and is not in the published bundle.',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: '^cli/' },
    },

    // === Inside the reader ===
    //
    // score.ts is the entry to the reader and stays above the directories. The
    // directories hold every other module, and READER_IMPORTS says which of them
    // each may import. No two directories import each other.
    //
    // Tests are exempt, because a test may read one element through the
    // module that reads it.
    ...readerDirectoryRules,
    {
      name: 'reader-modules-have-a-directory',
      comment:
        'A module outside the directories in READER_IMPORTS, or in a directory below one of them, would have no import rule.',
      severity: 'error',
      from: {},
      to: {
        path: '^src/read/',
        pathNot: [
          `^src/read/(${Object.keys(READER_IMPORTS).join('|')})/[^/]+$`,
          '^src/read/score\\.ts$',
        ],
      },
    },
    {
      name: 'reader-is-entered-through-score',
      comment:
        'score.ts is the entry to the reader. The pipeline also makes the collector that takes the warnings.',
      severity: 'error',
      from: { path: '^(src|cli)/', pathNot: ['^src/read/', '\\.(test|bench)\\.ts$'] },
      to: { path: '^src/read/', pathNot: '^src/read/(score|shared/collector)\\.ts$' },
    },
    {
      name: 'score-reader-enters-by-the-way-in',
      comment:
        'score.ts gives a note to notes.ts, a direction to directions.ts and the building of a measure to voices.ts. It also puts what the notes of a chord state together, reads a <sound> written outside a direction, and makes the RepeatedRests of a measure. The other modules of these directories are their inner parts.',
      severity: 'error',
      from: { path: '^src/read/score\\.ts$' },
      to: {
        path: '^src/read/(measure|notes|directions)/',
        pathNot:
          '^src/read/(measure/(voices|repeatedRests)|notes/(notes|chordNotes)|directions/(directions|sounds))\\.ts$',
      },
    },
    {
      name: 'score-reader-enters-element-readers',
      comment:
        'score.ts walks the document and gives each element to the module that reads it. Those modules do not import each other. A reader that needs one part of another element, such as a fermata or a pitch, imports the module that reads that part. The modules left out here are such parts of the others in their directory.',
      severity: 'error',
      from: { path: '^(src|cli)/', pathNot: ['^src/read/score\\.ts$', '\\.(test|bench)\\.ts$'] },
      to: {
        path: '^src/read/((elements|header|score)/|notes/notes\\.ts$|directions/directions\\.ts$)',
        pathNot:
          '^src/read/(elements/(attributes|measureWalk)|header/part-groups|score/(cutMarks|stretches))\\.ts$',
      },
    },
    {
      name: 'measure-builder-parts-stay-inside',
      comment:
        'The measure builder is voices.ts, and the other modules of its directory are its parts. Other readers go through the measure builder. voiceLine.ts has a rule of its own below, and the walk ahead of the reader also uses repeatedRests.ts.',
      severity: 'error',
      from: {
        path: '^(src|cli)/',
        pathNot: [
          '^src/read/measure/(finishedMeasure|voices|voiceLine)\\.ts$',
          '\\.(test|bench)\\.ts$',
        ],
      },
      to: {
        path: '^src/read/measure/',
        pathNot: '^src/read/measure/(voices|voiceLine|repeatedRests)\\.ts$',
      },
    },
    {
      name: 'voice-lines-stay-inside',
      comment:
        'Other readers may name a VoiceLine and the events the measure builder hands back. Only the measure builder reaches the sequence behind a line, or makes a line.',
      severity: 'error',
      from: {
        path: '^(src|cli)/',
        pathNot: ['^src/read/measure/voices\\.ts$', '\\.(test|bench)\\.ts$'],
      },
      to: { path: '^src/read/measure/voiceLine\\.ts$', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'direction-reader-parts-stay-inside',
      comment:
        'These modules read the parts of a <direction> for directions.ts. score.ts also reads a <sound> written outside a direction. Other readers go through directions.ts. The parts share directionPlace.ts, which reads where a direction is.',
      severity: 'error',
      from: {
        path: '^(src|cli)/',
        pathNot: ['^src/read/(directions/directions|score)\\.ts$', '\\.(test|bench)\\.ts$'],
      },
      to: {
        path: '^src/read/directions/',
        pathNot: '^src/read/directions/directionPlace\\.ts$',
      },
    },

    // === Inside the writer ===
    {
      name: 'writer-parts-stay-inside',
      comment:
        'mnx.ts writes the document, and the other modules write parts of it. The pipeline goes through mnx.ts.',
      severity: 'error',
      from: { path: '^(src|cli)/', pathNot: ['^src/write/', '\\.(test|bench)\\.ts$'] },
      to: { path: '^src/write/', pathNot: '^src/write/mnx\\.ts$' },
    },

    // === The isomorphic core ===
    //
    // tsconfig.json withholds Node's and the DOM's types from src, which
    // stops a global. This rule stops an `import` of a core module.
    {
      name: 'core-is-not-isomorphic',
      comment:
        'The library runs in a browser as well as in Node, so src must not import a Node core module. The command in cli/ is a Node program and may.',
      severity: 'error',
      from: { path: '^src/', pathNot: '\\.test\\.ts$' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'library-ships-no-dev-dependency',
      comment:
        'A devDependency is absent from an install of the package, so the shipped library must not import one. ajv is dev-only. It generates the schema validator at build and test time.',
      severity: 'error',
      from: { path: '^src/', pathNot: '\\.test\\.ts$' },
      to: { dependencyTypes: ['npm-dev'] },
    },
    {
      name: 'shipped-code-holds-no-test',
      comment: 'Tests and their helpers are not shipped, so nothing shipped may import one.',
      severity: 'error',
      from: { path: '^(src|cli)/', pathNot: '\\.(test|bench)\\.ts$' },
      to: { path: '(\\.(test|bench)\\.ts$|^tests/)' },
    },

    // === Graph health ===
    {
      name: 'no-circular',
      comment:
        'A cycle makes module initialisation order load-bearing and makes the two-stage split unreadable. Extract the shared part instead.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-orphans',
      comment:
        'A file nothing imports is either dead or a missing wire-up. Entry points, tests, and configuration are exempt because nothing is meant to import them.',
      severity: 'error',
      from: {
        orphan: true,
        pathNot: [
          '\\.(test|bench)\\.ts$',
          '^cli/main\\.ts$', // the command's entry point
          '^src/index\\.ts$', // the package's entry point
          '\\.d\\.ts$',
          '(^|/)\\.[^/]+\\.(js|cjs|mjs|ts)$', // dot-configuration, this file included
          '(^|/)[^/]+\\.config\\.(js|cjs|mjs|ts)$',
        ],
      },
      to: {},
    },
    {
      name: 'unreachable-from-entry',
      comment:
        'Every shipped file has to be reachable from the package entry point or the command, or nothing that installs this package can run it. Catches the dead file that no-orphans cannot see, the one that still imports something.',
      severity: 'error',
      from: { path: '^(src/index\\.ts|cli/main\\.ts)$' },
      to: {
        path: '^(src|cli)/',
        pathNot: ['\\.(test|bench)\\.ts$', '^(src/index\\.ts|cli/main\\.ts)$'],
        reachable: false,
      },
    },
    {
      name: 'not-to-unresolvable',
      comment: 'An import that does not resolve is a broken build waiting for the right entry.',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'not-in-package-json',
      comment:
        'Every package imported has to be declared in package.json. A backstop under pnpm rather than a live gate: pnpm hoists no transitive dependency to the top of node_modules, so an undeclared package does not resolve at all and not-to-unresolvable reports it first.',
      severity: 'error',
      from: {},
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },
    {
      name: 'no-duplicate-dep-types',
      comment:
        'A package listed under two dependency types leaves it ambiguous whether an install of this package gets it.',
      severity: 'error',
      from: {},
      to: { moreThanOneDependencyType: true, dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'no-deprecated-core',
      comment: 'A deprecated core module is removed in some later Node.',
      severity: 'error',
      from: {},
      to: {
        dependencyTypes: ['core'],
        path: '^(punycode|domain|constants|sys|_.*|assert/strict)$',
      },
    },
  ],

  options: {
    // Record what is imported from node_modules without walking into it.
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '^(dist|coverage)/' },

    // Source imports carry a `.js` extension that resolves to a `.ts` file
    // (moduleResolution: Bundler with verbatimModuleSyntax), so the resolver
    // needs the compiler's own view to follow them.
    tsConfig: { fileName: 'tsconfig.test.json' },
    // `import type` across a stage boundary counts as a crossing.
    tsPreCompilationDeps: true,

    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'types'],
      mainFields: ['module', 'main', 'types'],
    },

    reporterOptions: {
      dot: { collapsePattern: 'node_modules/(?:@[^/]+/[^/]+|[^/]+)' },
      archi: { collapsePattern: '^(src/[^/]+|cli|tests)' },
    },
  },
}
