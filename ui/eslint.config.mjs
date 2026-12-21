import nextConfig from 'eslint-config-next';

const eslintConfig = [
  ...nextConfig,
  {
    ignores: ['**/.next/**', '**/out/**', 'dist/**', 'node_modules/**'],
  },
  {
    rules: {
      'react/no-danger': 'error',
    },
  },
];

export default eslintConfig;
