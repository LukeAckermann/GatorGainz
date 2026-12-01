module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  clearMocks: true,
  collectCoverageFrom: ['src/**/*.ts', '!src/index.ts'],
  // Enforced on every coverage run (npm run test:ci, npm run test:scoring). SCRUM-80.
  coverageThreshold: {
    './src/scoring/': { statements: 90, branches: 90, functions: 90, lines: 90 },
  },
};
