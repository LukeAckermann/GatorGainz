/**
 * Fast local check of the scoring module alone (no database needed):
 *   npm run test:scoring
 * Runs the scoring and XP unit tests and enforces the scoring coverage threshold.
 * PostgreSQL scoring tests run in npm run test:ci.
 */
module.exports = {
  ...require('./jest.config.cjs'),
  testMatch: ['<rootDir>/tests/scoring*.test.ts', '<rootDir>/tests/leveling.test.ts'],
  testPathIgnorePatterns: ['-postgres\\.test\\.ts$'],
  collectCoverageFrom: ['src/scoring/**/*.ts'],
  coverageDirectory: '<rootDir>/coverage/scoring',
};
