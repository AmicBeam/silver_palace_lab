#!/usr/bin/env node
/**
 * Silver Palace Lab — Lightweight Rotation Plaza Backend (Node 22 built-in HTTP + SQLite).
 * Zero external dependencies. Supports publishing immutable rotation snapshots (NTE-style dedupe),
 * ZZZ Analytics-style multi-dimensional leaderboard filtering, likes, and import counters.
 *
 * Run: node apps/server/server.mjs  (default port 8787, DB at apps/server/data/plaza.db)
 */

import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = path.join(__dirname, 'data')
fs.mkdirSync(DATA_DIR, { recursive: true })
const DB_PATH = process.env.PLAZA_DB_PATH || path.join(DATA_DIR, 'plaza.db')
const PORT = Number(process.env.PORT || 8787)
const characterGoldBanners = JSON.parse(fs.readFileSync(
  new URL('../../packages/engine/src/data/characterBanners.json', import.meta.url), 'utf8',
))
const motiveGoldBanners = JSON.parse(fs.readFileSync(
  new URL('../../packages/engine/src/data/motiveBanners.json', import.meta.url), 'utf8',
))
const standardGoldWaivers = JSON.parse(fs.readFileSync(
  new URL('../../packages/engine/src/data/standardGoldWaivers.json', import.meta.url), 'utf8',
))

function countPlazaGold(team) {
  const gold = { limited: 0, standard: 0 }
  const waivers = new Set(standardGoldWaivers)
  for (const member of team) {
    if (!member.characterId) continue
    const characterBanner = characterGoldBanners[member.characterId]
    if (characterBanner === 'limited' || characterBanner === 'standard') {
      gold[characterBanner] += 1 + Math.max(0, Math.trunc(Number(member.constellation) || 0))
        - Number(characterBanner === 'standard' && waivers.delete(member.characterId))
    }
    const motiveBanner = motiveGoldBanners[member.motiveId]
    if (motiveBanner === 'limited' || motiveBanner === 'standard') {
      gold[motiveBanner] += Math.max(1, Math.trunc(Number(member.motiveRefinement) || 0))
        - Number(motiveBanner === 'standard' && waivers.delete(member.motiveId))
    }
  }
  return { goldCost: gold.limited + gold.standard, limitedGold: gold.limited, standardGold: gold.standard }
}

const db = new DatabaseSync(DB_PATH)
db.exec(`
  CREATE TABLE IF NOT EXISTS plaza_rotations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    author_name TEXT NOT NULL DEFAULT '匿名侦探',
    tags_json TEXT NOT NULL DEFAULT '[]',
    enemy_id TEXT NOT NULL,
    enemy_name TEXT NOT NULL,
    team_json TEXT NOT NULL,
    steps_json TEXT NOT NULL,
    char_ids_json TEXT NOT NULL,
    elements_json TEXT NOT NULL,
    phase_transition INTEGER NOT NULL DEFAULT 0,
    gold_cost INTEGER NOT NULL DEFAULT 0,
    max_constellation INTEGER NOT NULL DEFAULT 0,
    dps INTEGER NOT NULL,
    total_damage INTEGER NOT NULL,
    direct_damage INTEGER NOT NULL,
    resonance_damage INTEGER NOT NULL,
    stun_window_damage INTEGER NOT NULL,
    total_seconds REAL NOT NULL,
    stun_count INTEGER NOT NULL,
    resonance_count INTEGER NOT NULL,
    slot_share_json TEXT NOT NULL,
    dedupe_hash TEXT UNIQUE NOT NULL,
    like_count INTEGER NOT NULL DEFAULT 0,
    import_count INTEGER NOT NULL DEFAULT 0,
    published_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_plaza_dps ON plaza_rotations(dps DESC);
  CREATE INDEX IF NOT EXISTS idx_plaza_enemy ON plaza_rotations(enemy_id);
  CREATE INDEX IF NOT EXISTS idx_plaza_gold ON plaza_rotations(gold_cost);
  CREATE TABLE IF NOT EXISTS rotation_shares (
    token TEXT PRIMARY KEY,
    owner_hash TEXT NOT NULL,
    source_plan_id TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    UNIQUE (owner_hash, source_plan_id)
  );
`)

const rotationColumns = new Set(db.prepare('PRAGMA table_info(plaza_rotations)').all().map((column) => column.name))
for (const column of ['owner_hash', 'source_plan_id', 'rotation_settings_json']) {
  if (!rotationColumns.has(column)) db.exec(`ALTER TABLE plaza_rotations ADD COLUMN ${column} TEXT`)
}
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_plaza_owner_plan ON plaza_rotations(owner_hash, source_plan_id)
  WHERE owner_hash IS NOT NULL AND source_plan_id IS NOT NULL`)

function requestOwnerHash(req) {
  const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '')?.[1]
  return token ? crypto.createHash('sha256').update(token).digest('hex') : null
}

function researchSignature(research) {
  const seen = new Set()
  return research.slice(0, 4).flatMap((entry) => {
    if (!entry || typeof entry.id !== 'string' || !Number.isInteger(entry.level) || seen.has(entry.id)) return []
    seen.add(entry.id)
    return [[entry.id, entry.level]]
  }).sort(([a], [b]) => a.localeCompare(b))
}

function insertPlazaRotation(body, id, publishedAt, ownerHash, sourcePlanId) {
  const mode = body.rotationSettings?.mode
  const resources = body.rotationSettings?.startResources
  const stopAtKill = body.rotationSettings?.stopAtKill === true
  const rotationSettings = mode === 'repeatable' || mode === 'cycle' || stopAtKill ? {
    mode: mode === 'repeatable' || mode === 'cycle' ? mode : 'single',
    ...(stopAtKill && { stopAtKill }),
    ...(mode === 'cycle' && resources && { startResources: Object.fromEntries(
      [...new Set(body.team.map(({ characterId }) => characterId).filter((id) => typeof id === 'string'))].sort()
        .flatMap((id) => {
          const values = ['ultimate', 'reactor', 'primary', 'secondary', 'auxiliary'].flatMap((resource) => {
            const value = resources[id]?.[resource]
            return Number.isFinite(value) && value >= 0 ? [[resource, value]] : []
          })
          return values.length ? [[id, Object.fromEntries(values)]] : []
        }),
    ) }),
  } : null
  const dedupeSource = JSON.stringify({
    enemyId: body.enemyId,
    team: body.team.map((m) => ({
      c: m.characterId,
      lv: m.level,
      co: m.constellation,
      mo: m.motiveId,
      mr: m.motiveRefinement,
      su: m.suitId,
      rv: m.revelationId,
      ...(/^72[1-5]000\d{2}$/.test(m.revelationId ?? '') && { rf: m.revelationStudyLevels?.[0] ?? 0 }),
      ...(/^72[24678]05\d{3}$/.test(m.revelationId ?? '') && {
        rf: [0, 1, 2].map((slot) => m.revelationStudyLevels?.[slot] ?? 0),
      }),
      ...(Array.isArray(m.gearIds) ? { ge: [...m.gearIds].sort() } : {}),
      ...(Array.isArray(m.revelationResearch) && { rr: researchSignature(m.revelationResearch) }),
      ...(m.gearRefinements && { gr: Object.entries(m.gearRefinements).sort() }),
      ...(m.motiveLevel !== undefined && { ml: m.motiveLevel }),
      ...(m.motiveBreakStage !== undefined && { mb: m.motiveBreakStage }),
      ...(m.breakStage !== undefined && { cb: m.breakStage }),
      ...(Array.isArray(m.talentNodeIds) && { tn: [...m.talentNodeIds].sort((a, b) => a - b) }),
    })),
    steps: body.steps.map((s) => [s.slot, s.actionId, s.startTick, s.durationTicksOverride ?? null,
      ...(s.timeBasis === 'visual' || s.timeBasis === 'display' ? [s.timeBasis] : [])]),
    ...(rotationSettings && { rotationSettings, totalSeconds: Number(body.totalSeconds || 0) }),
  })
  const dedupeHash = crypto.createHash('sha256').update(dedupeSource).digest('hex')
  const columns = [
    'title', 'description', 'author_name', 'tags_json', 'enemy_id', 'enemy_name', 'team_json', 'steps_json',
    'char_ids_json', 'elements_json', 'phase_transition', 'gold_cost', 'max_constellation',
    'dps', 'total_damage', 'direct_damage', 'resonance_damage', 'stun_window_damage',
    'total_seconds', 'stun_count', 'resonance_count', 'slot_share_json', 'published_at', 'rotation_settings_json', 'dedupe_hash',
  ]
  if (db.prepare('SELECT id FROM plaza_rotations WHERE dedupe_hash = ? AND id <> ?').get(dedupeHash, id)) {
    return false
  }
  const stmt = db.prepare(`
    INSERT INTO plaza_rotations (
      id, title, description, author_name, tags_json, enemy_id, enemy_name,
      team_json, steps_json, char_ids_json, elements_json, phase_transition,
      gold_cost, max_constellation, dps, total_damage, direct_damage,
      resonance_damage, stun_window_damage, total_seconds, stun_count,
      resonance_count, slot_share_json, dedupe_hash, like_count, import_count, published_at, owner_hash, source_plan_id, rotation_settings_json
    ) VALUES (${Array(24).fill('?').join(', ')}, 0, 0, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET ${columns.map((column) => `${column} = excluded.${column}`).join(', ')}
  `)
  const { changes } = stmt.run(
    id,
    String(body.title || '').trim().slice(0, 60),
    String(body.description || '').trim().slice(0, 280),
    String(body.authorName || '匿名侦探').trim().slice(0, 24) || '匿名侦探',
    JSON.stringify(activePlazaTags(body.tags).slice(0, 6)),
    String(body.enemyId || 'thought_exp_max'),
    String(body.enemyName || '假想实验'),
    JSON.stringify(body.team),
    JSON.stringify(body.steps),
    JSON.stringify(body.charIds || []),
    JSON.stringify(body.elements || []),
    0,
    countPlazaGold(body.team).goldCost,
    Number(body.maxConstellation || 0),
    Math.round(Number(body.dps || 0)),
    Math.round(Number(body.totalDamage || 0)),
    Math.round(Number(body.directDamage || 0)),
    Math.round(Number(body.resonanceDamage || 0)),
    Math.round(Number(body.stunWindowDamage || 0)),
    Number(body.totalSeconds || 0),
    Math.round(Number(body.stunCount || 0)),
    Math.round(Number(body.resonanceCount || 0)),
    JSON.stringify(body.slotShare || {}),
    dedupeHash,
    publishedAt,
    ownerHash,
    sourcePlanId,
    rotationSettings && JSON.stringify(rotationSettings),
  )
  return changes > 0
}

const retiredSeeds = JSON.parse(fs.readFileSync(new URL('../plaza-seeds/retired.json', import.meta.url), 'utf8'))
db.prepare(`DELETE FROM plaza_rotations WHERE owner_hash IS NULL AND id IN (${retiredSeeds.map(() => '?').join(', ')})`)
  .run(...retiredSeeds)

function activePlazaTags(tags) {
  return Array.isArray(tags) ? tags.filter((tag) => tag !== '三色相变') : []
}

function shareSnapshot({ phaseTransition: _phase, sourcePlanId: _plan, ...snapshot }) {
  return { ...snapshot, ...countPlazaGold(snapshot.team ?? []), tags: activePlazaTags(snapshot.tags) }
}

function rowToDto(row, ownerHash = null) {
  const isOwner = Boolean(ownerHash && row.owner_hash === ownerHash && row.source_plan_id)
  const team = JSON.parse(row.team_json)
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    authorName: row.author_name,
    tags: activePlazaTags(JSON.parse(row.tags_json || '[]')),
    enemyId: row.enemy_id,
    enemyName: row.enemy_name,
    team,
    steps: JSON.parse(row.steps_json),
    ...(row.rotation_settings_json && { rotationSettings: JSON.parse(row.rotation_settings_json) }),
    charIds: JSON.parse(row.char_ids_json),
    elements: JSON.parse(row.elements_json),
    ...countPlazaGold(team),
    maxConstellation: row.max_constellation,
    dps: row.dps,
    totalDamage: row.total_damage,
    directDamage: row.direct_damage,
    resonanceDamage: row.resonance_damage,
    stunWindowDamage: row.stun_window_damage,
    totalSeconds: row.total_seconds,
    stunCount: row.stun_count,
    resonanceCount: row.resonance_count,
    slotShare: JSON.parse(row.slot_share_json || '{}'),
    likeCount: row.like_count,
    importCount: row.import_count,
    publishedAt: row.published_at,
    isCuratedSeed: row.id.startsWith('seed_'),
    isOwner,
    ...(isOwner ? { sourcePlanId: row.source_plan_id } : {}),
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  })
  res.end(body)
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (chunk) => {
      total += chunk.length
      if (total > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch {
        reject(new Error('Invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    })
    res.end()
    return
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const pathname = url.pathname

  try {
    if (req.method === 'GET' && pathname === '/api/health') {
      const countRow = db.prepare('SELECT COUNT(*) AS c FROM plaza_rotations').get()
      return sendJson(res, 200, { ok: true, mode: 'sqlite', count: countRow?.c ?? 0 })
    }

    if (req.method === 'POST' && pathname === '/api/plaza/shares') {
      const owner = requestOwnerHash(req)
      if (!owner) return sendJson(res, 401, { error: '请刷新页面后重试分享。' })
      const { sourcePlanId, snapshot } = await readJsonBody(req) ?? {}
      if (typeof sourcePlanId !== 'string' || !/^plan_[a-zA-Z0-9_-]{1,100}$/.test(sourcePlanId) ||
          !snapshot || typeof snapshot.title !== 'string' || !snapshot.title.trim() ||
          typeof snapshot.enemyId !== 'string' || !Number.isFinite(snapshot.totalSeconds) ||
          !Array.isArray(snapshot.team) || !snapshot.team.length || snapshot.team.length > 4 ||
          !snapshot.team.every((member) => member && Number.isInteger(member.slot)) ||
          !Array.isArray(snapshot.steps) || !snapshot.steps.length ||
          !snapshot.steps.every((step) => step && typeof step.actionId === 'string' && Number.isFinite(step.startTick))) {
        return sendJson(res, 400, { error: '请先保存要分享的排轴。' })
      }
      const token = crypto.randomBytes(18).toString('base64url')
      const saved = db.prepare(`INSERT INTO rotation_shares (token, owner_hash, source_plan_id, snapshot_json)
        VALUES (?, ?, ?, ?) ON CONFLICT (owner_hash, source_plan_id) DO UPDATE
        SET snapshot_json = excluded.snapshot_json RETURNING token`)
        .get(token, owner, sourcePlanId, JSON.stringify(shareSnapshot(snapshot)))
      return sendJson(res, 200, { token: saved.token })
    }

    const shareMatch = /^\/api\/plaza\/shares\/([A-Za-z0-9_-]{24})$/.exec(pathname)
    if (req.method === 'GET' && shareMatch) {
      const token = shareMatch[1]
      const saved = db.prepare('SELECT snapshot_json FROM rotation_shares WHERE token = ?').get(token)
      if (!saved) return sendJson(res, 404, { error: '分享链接无效。' })
      const snapshot = shareSnapshot(JSON.parse(saved.snapshot_json))
      return sendJson(res, 200, {
        item: { ...snapshot, id: `share_${token}`, isOwner: false, likeCount: 0, importCount: 0 },
      })
    }

    if (req.method === 'GET' && pathname === '/api/plaza/rotations') {
      if (url.searchParams.get('summary') === '1') {
        const rows = db.prepare(`SELECT id, title, description, author_name AS authorName,
          enemy_name AS enemyName, tags_json, dps, total_seconds AS totalSeconds
          FROM plaza_rotations ORDER BY dps DESC, like_count DESC, published_at DESC LIMIT 40`).all()
        const items = rows.map(({ tags_json, ...row }) => ({ ...row, tags: activePlazaTags(JSON.parse(tags_json || '[]')) }))
        const { total } = db.prepare('SELECT COUNT(*) AS total FROM plaza_rotations').get()
        return sendJson(res, 200, { items, total, mode: 'sqlite' })
      }

      const ownerHash = requestOwnerHash(req)
      const rows = db.prepare('SELECT * FROM plaza_rotations ORDER BY dps DESC, published_at DESC LIMIT 300').all()
      if (ownerHash) {
        const listedIds = new Set(rows.map((row) => row.id))
        const owned = db.prepare('SELECT * FROM plaza_rotations WHERE owner_hash = ?').all(ownerHash)
        rows.push(...owned.filter((row) => !listedIds.has(row.id)))
      }
      let items = rows.map((row) => rowToDto(row, ownerHash))

      const charIdsParam = (url.searchParams.get('charIds') || '').split(',').map((s) => s.trim()).filter(Boolean)
      const enemyId = (url.searchParams.get('enemyId') || '').trim()
      const element = (url.searchParams.get('element') || '').trim()
      const tag = (url.searchParams.get('tag') || '').trim()
      const q = (url.searchParams.get('q') || '').trim().toLowerCase()
      const maxGold = Number(url.searchParams.get('maxGold') || '0')
      const maxConst = url.searchParams.get('maxConst')
      const sort = url.searchParams.get('sort') || 'dps'

      if (charIdsParam.length) {
        const norm = (id) => (id === '1002' ? '1001' : id)
        items = items.filter((it) => {
          const teamNorm = it.charIds.map(norm)
          return charIdsParam.every((cid) => teamNorm.includes(norm(cid)))
        })
      }
      if (enemyId) items = items.filter((it) => it.enemyId === enemyId)
      if (element) items = items.filter((it) => it.elements.includes(element))
      if (tag) items = items.filter((it) => it.tags.includes(tag))
      if (maxGold > 0) items = items.filter((it) => it.goldCost <= maxGold)
      if (maxConst !== null && maxConst !== '' && Number.isFinite(Number(maxConst))) {
        items = items.filter((it) => it.maxConstellation <= Number(maxConst))
      }
      if (q) {
        items = items.filter(
          (it) =>
            it.title.toLowerCase().includes(q) ||
            it.description.toLowerCase().includes(q) ||
            it.authorName.toLowerCase().includes(q) ||
            it.tags.some((t) => t.toLowerCase().includes(q)),
        )
      }

      if (sort === 'likes') items.sort((a, b) => b.likeCount - a.likeCount || b.dps - a.dps)
      else if (sort === 'imports') items.sort((a, b) => b.importCount - a.importCount || b.dps - a.dps)
      else if (sort === 'newest') items.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
      else items.sort((a, b) => b.dps - a.dps || b.likeCount - a.likeCount)

      return sendJson(res, 200, { items, total: items.length, mode: 'sqlite' })
    }

    if (req.method === 'POST' && pathname === '/api/plaza/rotations') {
      const ownerHash = requestOwnerHash(req)
      if (!ownerHash) return sendJson(res, 401, { error: '请刷新页面后重新上传。' })
      const body = await readJsonBody(req)
      if (!body || typeof body !== 'object') return sendJson(res, 400, { error: '排轴内容无效。' })
      const sourcePlanId = body.sourcePlanId
      if (typeof sourcePlanId !== 'string' || !/^plan_[a-zA-Z0-9_-]{1,100}$/.test(sourcePlanId)) {
        return sendJson(res, 400, { error: '缺少本地原轴，请先保存。' })
      }
      const title = String(body.title || '').trim().slice(0, 60)
      if (!title) return sendJson(res, 400, { error: '请填写轴标题' })
      if (!Array.isArray(body.team) || !Array.isArray(body.steps) || body.steps.length === 0) {
        return sendJson(res, 400, { error: '队伍与动作轴不能为空' })
      }
      const existing = db.prepare('SELECT id FROM plaza_rotations WHERE owner_hash = ? AND source_plan_id = ?')
        .get(ownerHash, sourcePlanId)
      const id = existing?.id ?? `plaza_${crypto.randomUUID()}`
      if (!insertPlazaRotation(body, id, new Date().toISOString(), ownerHash, sourcePlanId)) {
        return sendJson(res, 409, { error: '广场中已存在相同配装与动作轴的公开快照，请修改后再发布。' })
      }
      const created = db.prepare('SELECT * FROM plaza_rotations WHERE id = ?').get(id)
      return sendJson(res, existing ? 200 : 201, { item: rowToDto(created, ownerHash) })
    }

    const likeMatch = pathname.match(/^\/api\/plaza\/rotations\/([^/]+)\/like$/)
    if (req.method === 'POST' && likeMatch) {
      const id = decodeURIComponent(likeMatch[1])
      db.prepare('UPDATE plaza_rotations SET like_count = like_count + 1 WHERE id = ?').run(id)
      const row = db.prepare('SELECT * FROM plaza_rotations WHERE id = ?').get(id)
      if (!row) return sendJson(res, 404, { error: 'Not found' })
      return sendJson(res, 200, { item: rowToDto(row) })
    }

    const importMatch = pathname.match(/^\/api\/plaza\/rotations\/([^/]+)\/import$/)
    if (req.method === 'POST' && importMatch) {
      const id = decodeURIComponent(importMatch[1])
      db.prepare('UPDATE plaza_rotations SET import_count = import_count + 1 WHERE id = ?').run(id)
      const row = db.prepare('SELECT * FROM plaza_rotations WHERE id = ?').get(id)
      if (!row) return sendJson(res, 404, { error: 'Not found' })
      return sendJson(res, 200, { item: rowToDto(row) })
    }

    const delMatch = pathname.match(/^\/api\/plaza\/rotations\/([^/]+)\/unpublish$/)
    if (req.method === 'POST' && delMatch) {
      const ownerHash = requestOwnerHash(req)
      if (!ownerHash) return sendJson(res, 401, { error: '请在发布时使用的浏览器下架。' })
      const id = decodeURIComponent(delMatch[1])
      const row = db.prepare('SELECT owner_hash FROM plaza_rotations WHERE id = ?').get(id)
      if (row && row.owner_hash !== ownerHash) return sendJson(res, 403, { error: '只能下架自己上传的排轴。' })
      db.prepare('DELETE FROM plaza_rotations WHERE id = ? AND owner_hash = ?').run(id, ownerHash)
      return sendJson(res, 200, { ok: true })
    }

    sendJson(res, 404, { error: 'Not found' })
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
  }
})

server.listen(PORT, () => {
  console.log(`[Silver Palace Plaza Server] SQLite at ${DB_PATH} listening on http://localhost:${PORT}`)
})
