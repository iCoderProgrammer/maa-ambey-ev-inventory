#!/usr/bin/env node
// Fails unless a Playwright JSON report shows at least one passed test and no
// failed, flaky or skipped test (CI-01: a mandatory run never counts a skip as
// a pass). Usage: node scripts/e2e/check-playwright-results.mjs <report.json>
// Writes a summary table to $GITHUB_STEP_SUMMARY when it is set.
import { appendFileSync, readFileSync } from 'node:fs'

const file = process.argv[2]
if (!file) {
  console.error('usage: check-playwright-results.mjs <report.json>')
  process.exit(2)
}
let report
try {
  report = JSON.parse(readFileSync(file, 'utf8'))
} catch (e) {
  console.error(`✗ cannot read Playwright report ${file}: ${e.message}`)
  process.exit(1)
}

const rows = []
const walk = (suite, path) => {
  for (const spec of suite.specs ?? []) {
    for (const t of spec.tests ?? []) {
      const last = t.results?.at(-1)
      const reason = t.annotations?.find((a) => a.type === 'skip')?.description ?? ''
      rows.push({
        title: [...path, spec.title].join(' › '),
        project: t.projectName,
        status: t.status, // expected | unexpected | flaky | skipped
        detail: t.status === 'skipped' ? reason : (last?.error?.message ?? '').split('\n')[0],
      })
    }
  }
  for (const s of suite.suites ?? []) walk(s, [...path, s.title].filter(Boolean))
}
for (const s of report.suites ?? []) walk(s, [s.title])

const count = (status) => rows.filter((r) => r.status === status).length
const passed = count('expected')
const failed = count('unexpected')
const flaky = count('flaky')
const skipped = count('skipped')
const line = `passed ${passed} · failed ${failed} · flaky ${flaky} · skipped ${skipped}`
console.log(`Playwright: ${line}`)
for (const r of rows.filter((x) => x.status !== 'expected'))
  console.log(
    `  ${r.status.toUpperCase()} [${r.project}] ${r.title}${r.detail ? ` — ${r.detail}` : ''}`,
  )

if (process.env.GITHUB_STEP_SUMMARY) {
  const md = [
    '### Mandatory browser tests (G-06, H-08, E-06)',
    '',
    `**${line}**`,
    '',
    '| Status | Project | Test |',
    '| --- | --- | --- |',
    ...rows.map((r) => `| ${r.status} | ${r.project} | ${r.title.replaceAll('|', '\\|')} |`),
    '',
  ].join('\n')
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, md)
}

if (passed === 0 || failed > 0 || flaky > 0 || skipped > 0) {
  console.error('✗ mandatory browser tests must all pass with none failed, flaky or skipped')
  process.exit(1)
}
console.log('✓ all mandatory browser tests passed; none skipped')
