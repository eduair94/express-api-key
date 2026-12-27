// Compiles the panel's stylesheet and writes it as a module: a bundler finds a module, and not a file read from the disk.
//   node scripts/build-panel-css.mjs           writes src/panel/css.generated.ts
//   node scripts/build-panel-css.mjs --check   fails when that file is not what the sources give
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const TARGET = 'src/panel/css.generated.ts'
const steps = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900']
const folder = mkdtempSync(join(tmpdir(), 'panel-css-'))
try {
  const config = {
    content: ['src/panel/page.ts', 'src/dashboard/usageSection.ts', 'src/dashboard/purchaseHistory.ts', 'src/dashboard/keyAlert.ts', 'src/dashboard/html.ts'],
    darkMode: ['class', '[data-theme="dark"]'],
    theme: { extend: { colors: { indigo: Object.fromEntries(steps.map((step) => [step, `rgb(var(--brand-${step}) / <alpha-value>)`])) } } },
  }
  const configFile = join(folder, 'tailwind.config.cjs')
  const output = join(folder, 'panel.css')
  writeFileSync(configFile, `module.exports = ${JSON.stringify(config)}`)
  const cli = createRequire(import.meta.url).resolve('tailwindcss/lib/cli.js')
  execFileSync(process.execPath, [cli, '-c', configFile, '-i', 'src/panel/panel.css', '-o', output, '--minify'], { stdio: ['ignore', 'ignore', 'inherit'] })
  const css = readFileSync(output, 'utf8').trim()
  const wanted = `// Written by scripts/build-panel-css.mjs. Do not edit.\nexport const PANEL_CSS = ${JSON.stringify(css)}\n`
  if (process.argv.includes('--check')) {
    const now = readFileSync(TARGET, 'utf8').replaceAll('\r\n', '\n')
    if (now !== wanted) throw new Error(`${TARGET} is out of date: run npm run build:css`)
    console.log('PASS: panel css is up to date')
  } else writeFileSync(TARGET, wanted)
} finally {
  rmSync(folder, { recursive: true, force: true })
}
