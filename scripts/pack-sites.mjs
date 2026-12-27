// Packs src/sites alone, with no dependencies, for sites that do not use Express or MongoDB: the compiled modules its entry
// reaches, and nothing else. Writes key-api-sites-<version>.tgz in the folder given, or here.
//   node scripts/pack-sites.mjs [folder]
import { execSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix, resolve } from 'node:path'

const { version, license, repository } = JSON.parse(readFileSync('package.json', 'utf8'))
const reached = new Set()
/** Types may name packages the site does not have (express, mongoose): those files keep only what they need of them. */
function follow(file) {
  if (reached.has(file)) return
  reached.add(file)
  const source = readFileSync(join('dist', file), 'utf8')
  for (const [, name] of source.matchAll(/(?:require\(|from |import\()["']([^"']+)["']/g)) {
    if (name.startsWith('.')) {
      const target = posix.join(posix.dirname(file), name)
      const found = [`${target}${file.endsWith('.d.ts') ? '.d.ts' : '.js'}`, `${target}/index${file.endsWith('.d.ts') ? '.d.ts' : '.js'}`].find((one) => existsSync(join('dist', one)))
      if (!found) throw new Error(`${file} asks for ${name}, which is not in dist`)
      follow(found)
    } else if (!name.startsWith('node:') && file.endsWith('.js')) throw new Error(`${file} needs the package ${name}: this pack has none`)
  }
}
follow('sites/index.js')
follow('sites/index.d.ts')

const folder = mkdtempSync(join(tmpdir(), 'key-api-sites-'))
try {
  for (const file of reached) {
    mkdirSync(join(folder, 'dist', dirname(file)), { recursive: true })
    cpSync(join('dist', file), join(folder, 'dist', file))
  }
  const about = {
    name: 'key-api-sites',
    version,
    license,
    repository,
    private: true,
    description: 'The key counters and limits of express-api-key, for sites on any framework.',
    main: 'dist/sites/index.js',
    types: 'dist/sites/index.d.ts',
    engines: { node: '>=22.5' },
  }
  writeFileSync(join(folder, 'package.json'), `${JSON.stringify(about, null, 2)}\n`)
  cpSync('LICENSE', join(folder, 'LICENSE'))
  const to = resolve(process.argv[2] ?? '.')
  execSync(`npm pack --silent --pack-destination "${to}"`, { cwd: folder, stdio: 'ignore' })
  console.log(join(to, `key-api-sites-${version}.tgz`), `${reached.size} files`)
} finally {
  rmSync(folder, { recursive: true, force: true })
}
