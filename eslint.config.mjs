import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'docs/**/*', 'node_modules/**/*', 'public/**/*', 'src/**/*', 'scripts/**/*', '*.test.ts']
  },
  firebaseRulesPlugin.configs['flat/recommended']
];
