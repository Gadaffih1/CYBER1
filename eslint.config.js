import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'windows-agent/**/*', 'database/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
