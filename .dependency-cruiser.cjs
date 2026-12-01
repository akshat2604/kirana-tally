// Architecture boundaries for Kiran (ADR 0001). `npm run lint:arch` fails on any NEW violation.
// Violations that already existed when a rule was added are listed in
// .dependency-cruiser-known-violations.json and only reported as warnings; fix them as you touch
// that code, then run `npm run lint:arch:baseline` to shrink the list. Never grow the list to
// make a new violation pass: change the code, or change the rule with an ADR.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Import cycles make modules impossible to understand or extract on their own.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'shared-is-the-bottom',
      severity: 'error',
      comment: '@kirana/shared is pure rules used by phone and server: it imports nothing of ours.',
      from: { path: '^packages/shared/src' },
      to: { path: '^(apps|services|packages/tally-xml)/' },
    },
    {
      name: 'tally-xml-only-uses-shared',
      severity: 'error',
      from: { path: '^packages/tally-xml/src' },
      to: { path: '^(apps|services)/' },
    },
    {
      name: 'knowledge-does-not-know-the-apps',
      severity: 'error',
      comment: 'services/knowledge is meant to move to its own repo; it talks to the API through ports.ts.',
      from: { path: '^services/knowledge/src' },
      to: { path: '^apps/' },
    },
    {
      name: 'apps-do-not-import-each-other',
      severity: 'error',
      comment: 'Phone, admin and API share code only through packages/*.',
      from: { path: '^apps/([^/]+)/' },
      to: { path: '^apps/', pathNot: '^apps/$1/' },
    },
    {
      name: 'api-routes-use-services-not-storage',
      severity: 'error',
      comment: 'Routes parse input and call a service or ctx.repo; they never reach into a storage implementation or the schema.',
      from: { path: '^apps/api/src/routes/' },
      to: { path: '^apps/api/src/db/(postgres-repository|memory-repository|schema|adminStore)\\.ts$' },
    },
    {
      name: 'api-services-do-not-import-routes',
      severity: 'error',
      from: { path: '^apps/api/src/(services|db|tally)/' },
      to: { path: '^apps/api/src/routes/' },
    },
    {
      name: 'api-domain-folders-talk-through-their-entry',
      severity: 'error',
      comment: 'A domain folder (billing/, voice/, whatsapp/...) may use another domain only through that domain\'s index.ts.',
      from: { path: '^apps/api/src/services/([^/]+)/' },
      to: {
        path: '^apps/api/src/services/[^/]+/',
        pathNot: ['^apps/api/src/services/$1/', '^apps/api/src/services/[^/]+/index\\.ts$'],
      },
    },
    {
      name: 'mobile-ui-goes-through-the-store',
      severity: 'error',
      comment: 'Screens and components call store actions; only the store talks to the API client, storage and sync.',
      from: { path: '^apps/mobile/(src/(screens|components)/|App\\.tsx)' },
      to: { path: '^apps/mobile/src/(services/(api|sync)|db/)' },
    },
    {
      name: 'mobile-store-has-no-ui',
      severity: 'error',
      from: { path: '^apps/mobile/src/store/' },
      to: { path: '^apps/mobile/src/(screens|components)/' },
    },
    {
      name: 'source-never-imports-tests',
      severity: 'error',
      from: { path: '^(apps|packages|services)/[^/]+/src/' },
      to: { path: '/tests/' },
    },
  ],
  options: {
    doNotFollow: { path: ['node_modules', '/dist/'] },
    exclude: { path: ['node_modules', '/dist/', '/tests/', '\\.test\\.tsx?$', '/drizzle/'] },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
