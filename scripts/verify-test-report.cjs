#!/usr/bin/env node
/**
 * Fails when the CI test run did less than it should (SCRUM-80):
 *   - any test was skipped or marked todo (e.g. PostgreSQL suites skipped without a database),
 *   - any *-postgres.test.ts file in server/tests ran no tests,
 *   - the report is missing or empty.
 * Runs after the backend suites in the root `npm run test:ci` (used by CircleCI and check:ci).
 */
const fs = require('node:fs');
const path = require('node:path');

const serverDir = path.join(__dirname, '..', 'server');
const reportPath = path.join(serverDir, 'test-results', 'jest', 'junit.xml');
const fail = (message) => {
  console.error(`Test report check failed: ${message}`);
  process.exit(1);
};

if (!fs.existsSync(reportPath))
  fail(`${path.relative(process.cwd(), reportPath)} was not written.`);
const xml = fs.readFileSync(reportPath, 'utf8');
const cases = [...xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)].map((m) => ({
  file: /\bfile="([^"]*)"/.exec(m[1])?.[1] ?? '',
  name: /\bname="([^"]*)"/.exec(m[1])?.[1] ?? '',
  skipped: /<skipped\b/.test(m[3] ?? ''),
}));
if (cases.length === 0) fail('the report contains no test cases.');

const skipped = cases.filter((c) => c.skipped);
if (skipped.length > 0) {
  const sample = skipped
    .slice(0, 5)
    .map((c) => `  - ${c.file}: ${c.name}`)
    .join('\n');
  fail(
    `${skipped.length} test(s) were skipped. CI must run every test, including PostgreSQL.\n${sample}`,
  );
}

const postgresSuites = fs
  .readdirSync(path.join(serverDir, 'tests'))
  .filter((name) => name.endsWith('-postgres.test.ts'));
const ran = new Set(cases.map((c) => path.basename(c.file)));
const missing = postgresSuites.filter((name) => !ran.has(name));
if (missing.length > 0) fail(`PostgreSQL suites with no executed tests: ${missing.join(', ')}`);

console.log(
  `Test report check passed: ${cases.length} tests ran, 0 skipped; ` +
    `${postgresSuites.length} PostgreSQL suites executed.`,
);
