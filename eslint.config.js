import neostandard, { resolveIgnoresFromGitignore } from 'neostandard'

export default [
  ...neostandard({
    ts: true,
    env: ['node', 'browser'],
    ignores: [
      ...resolveIgnoresFromGitignore(),
      '**/dist/**',
      '**/node_modules/**',
      'coverage/**'
    ]
  }),
  {
    files: ['**/*.{js,mjs,cjs,ts}'],
    rules: {
      'no-warning-comments': ['warn', { terms: ['todo', 'fixme'], location: 'start' }]
    }
  }
]
