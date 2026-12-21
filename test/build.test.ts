import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))

describe('package build', () => {
  // Not `dist`: the build empties its output directory
  let outDir: string

  beforeAll(async () => {
    outDir = await mkdtemp(join(tmpdir(), 'nuxt-token-authentication-'))
    const cli = join(root, 'node_modules/@nuxt/module-builder/dist/cli.mjs')
    await promisify(execFile)(process.execPath, [
      cli,
      'build',
      '--outDir',
      relative(root, outDir),
    ], { cwd: root })
  }, 120_000)

  afterAll(() => rm(outDir, { recursive: true, force: true }))

  // With `outDir` in tsconfig.json the build writes empty declarations, without any warning
  it('writes the types of the runtime files', async () => {
    const runtime = join(outDir, 'runtime')
    const files = (await readdir(runtime, { recursive: true })).filter(file => file.endsWith('.d.ts'))
    expect(files).toContain(join('server', 'utils', 'auth.d.ts'))

    const contents = await Promise.all(files.map(file => readFile(join(runtime, file), 'utf8')))
    expect(files.filter((_, i) => !contents[i]?.trim())).toEqual([])
  })
})
