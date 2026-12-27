import nextConfig from 'eslint-config-next';

const eslintConfig = [
  ...nextConfig,
  {
    ignores: [
      '**/.next/**',
      '**/out/**',
      'dist/**',
      'node_modules/**',
      'e2e/test-results/**',
      'e2e/playwright-report/**',
      // The old UI's vendored QR encoder, byte for byte (Plan 9g).
      'apps/vpn/vendor/qrcode-generator.js',
    ],
  },
  {
    rules: {
      'react/no-danger': 'error',
    },
  },
];

export default eslintConfig;
