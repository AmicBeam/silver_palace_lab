import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createDefaultMemberBuild } from '../src'

const dir = mkdtempSync(join(tmpdir(), 'sp-rotation-cli-'))
const cli = join(dir, 'rotation-cli.cjs')
beforeAll(() => {
  buildSync({
    entryPoints: [fileURLToPath(new URL('../../../scripts/rotation-cli.ts', import.meta.url))],
    outfile: cli, bundle: true, platform: 'node', target: 'node20', format: 'cjs',
  })
}, 30000)
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function run(input: unknown, command: string, ...args: string[]) {
  return spawnSync(process.execPath, [cli, command, '-', ...args], {
    input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8',
  })
}
function ok(input: unknown, command: string, ...args: string[]) {
  const result = run(input, command, ...args)
  expect(result.status, result.stderr).toBe(0)
  return command === 'encode' ? result.stdout.trim() : JSON.parse(result.stdout)
}

const base = {
  team: [{ ...createDefaultMemberBuild(0, '1501'), constellation: 6, motiveRefinement: 5 },
    ...[1, 2, 3].map(slot => ({ slot, characterId: null }))],
  enemyId: 'brainstorm_6_upper', steps: [],
  rotationSettings: { mode: 'single', stopAtKill: true, offensiveAssist: true },
}

it.each(['quick', 'deep'])('preserves assist through %s search, replay and a kill share', mode => {
  const seed = mode === 'quick' ? base : { ...base, rotationSettings: { mode: 'single', stopAtKill: true } }
  const candidate = ok(seed, 'search', mode, ...(mode === 'deep' ? ['--policy', 'assist'] : []))
  expect(candidate.rotationSettings).toMatchObject(base.rotationSettings)
  const replay = ok(candidate, 'replay')
  expect(replay).toMatchObject({ offensiveAssist: true, assistIssue: null, warnings: [] })
  expect(replay.kill.tick).not.toBeNull()
  expect(replay.actions.some((item: { actionId: string }) => item.actionId.endsWith('_Ultimate'))).toBe(true)
  const decoded = ok(ok(candidate, 'encode'), 'decode')
  expect(decoded.rotationSettings).toMatchObject(base.rotationSettings)
  expect(ok(decoded, 'replay').totalDamage).toBe(replay.totalDamage)
}, 90000)

it('diagnoses the first wrong A/E and prevents packing or sharing it as assisted', () => {
  const bad = { ...base, rotationSettings: { mode: 'repeatable', offensiveAssist: true },
    steps: [{ id: 'wrong', actionId: '1501_15011011_BasicAttack', slot: 0, startTick: 0, timeBasis: 'display' }] }
  const report = ok(bad, 'replay')
  expect(report.assistIssue).toMatchObject({ stepId: 'wrong', expectedActionId: '1501_15014102_ChargeAttack' })
  expect(report.warnings[0].message).toContain('进攻辅助')
  expect(report.sustainable).toBe(false)
  for (const command of ['pack', 'encode']) {
    const result = run(bad, command)
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain(report.assistIssue.expectedActionId)
  }
  const standard = ok(bad, 'replay', '--policy', 'standard')
  expect(standard.warnings).toEqual([])
  expect(report.totalDamage / standard.totalDamage).toBeCloseTo(0.96, 2)
  const fixed = ok({ ...bad, steps: [{ ...bad.steps[0], actionId: report.assistIssue.expectedActionId }] }, 'pack')
  expect(ok(ok(fixed, 'encode'), 'decode').rotationSettings.offensiveAssist).toBe(true)
  expect(run(bad, 'search', '--policy', 'unknown').status).toBe(1)
}, 60000)
