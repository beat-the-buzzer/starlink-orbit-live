import fs from 'node:fs/promises'
import path from 'node:path'

const ROOT = process.cwd()
const DATA_DIR = path.join(ROOT, 'public', 'data')
const OUT_FILE = path.join(DATA_DIR, 'starlink.json')
const MANIFEST_FILE = path.join(DATA_DIR, 'manifest.json')

const MAX_EPOCH_AGE_DAYS = Number(process.env.MAX_EPOCH_AGE_DAYS || 21)
const MIN_SATS = Number(process.env.MIN_SATS || 500)
const IVAN_PAGE_SIZE = 100
const IVAN_MAX_PAGES = Number(process.env.IVAN_MAX_PAGES || 25)

const CelesTrak_URL = 'https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=tle'
const IVAN_API = 'https://tle.ivanstanojevic.me/api/tle/'

function parseEpoch(line1) {
  const yy = Number(line1.slice(18, 20))
  const ddd = Number(line1.slice(20, 32))
  const year = yy < 57 ? 2000 + yy : 1900 + yy
  return Date.UTC(year, 0, 1) + (ddd - 1) * 86400000
}

function norad(line) {
  return Number(line.slice(2, 7))
}

function validTle(l1, l2) {
  return (
    typeof l1 === 'string' && typeof l2 === 'string' &&
    l1.startsWith('1 ') && l2.startsWith('2 ') &&
    l1.length >= 68 && l2.length >= 68 &&
    norad(l1) === norad(l2) &&
    Number.isFinite(parseEpoch(l1))
  )
}

function isFresh(l1, now) {
  return (now - parseEpoch(l1)) / 86400000 <= MAX_EPOCH_AGE_DAYS
}

async function fetchCelesTrak(now) {
  const res = await fetch(CelesTrak_URL, {
    signal: AbortSignal.timeout(180000),
    headers: {
      'User-Agent': 'StarlinkOrbitLive/1.0 (+https://github.com/beat-the-buzzer/starlink-orbit-live)',
    },
  })
  const text = await res.text()
  if (!res.ok) {
    // CelesTrak 按出口 IP 限流：2 小时内重复下载同一 GROUP 会返回 403 纯文本
    if (text.includes('GP data has not updated')) {
      return { kind: 'not-modified' }
    }
    throw new Error(`CelesTrak HTTP ${res.status}: ${text.slice(0, 120)}`)
  }
  if (text.includes('GP data has not updated')) return { kind: 'not-modified' }

  const lines = text.split(/\r?\n/).map((s) => s.trimEnd()).filter(Boolean)
  const records = []
  for (let i = 0; i + 2 < lines.length; i += 3) {
    const name = lines[i].trim()
    const l1 = lines[i + 1]
    const l2 = lines[i + 2]
    if (!name.toUpperCase().includes('STARLINK')) continue
    if (!validTle(l1, l2) || !isFresh(l1, now)) continue
    records.push([norad(l1), name, l1, l2])
  }
  return { kind: 'ok', source: 'celestrak.org', records }
}

async function fetchIvanPage(page, signal) {
  const url = `${IVAN_API}?search=STARLINK&page=${page}&page-size=${IVAN_PAGE_SIZE}`
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`TLE API HTTP ${res.status} (page ${page})`)
  return res.json()
}

async function fetchFallback(now) {
  const first = await fetchIvanPage(1, AbortSignal.timeout(30000))
  const total = Number(first.totalItems || 0)
  const pages = Math.min(IVAN_MAX_PAGES, Math.ceil(total / IVAN_PAGE_SIZE))
  const responses = [first]
  const concurrency = 6

  for (let start = 2; start <= pages; start += concurrency) {
    const batch = []
    for (let p = start; p < Math.min(start + concurrency, pages + 1); p++) {
      batch.push(fetchIvanPage(p, AbortSignal.timeout(30000)))
    }
    responses.push(...(await Promise.all(batch)))
  }

  const seen = new Set()
  const records = []
  for (const body of responses) {
    for (const item of body.member || []) {
      if (!item.name || !item.name.toUpperCase().includes('STARLINK')) continue
      if (!validTle(item.line1, item.line2)) continue
      if (!isFresh(item.line1, now)) continue
      // 同一卫星可能在新旧分页重复，保留 epoch 较新的一条
      const key = item.satelliteId || norad(item.line1)
      if (seen.has(key)) continue
      seen.add(key)
      records.push([key, item.name.trim(), item.line1.trim(), item.line2.trim()])
    }
  }
  return { kind: 'ok', source: 'tle.ivanstanojevic.me', records }
}

async function writeAtomic(file, content) {
  const tmp = `${file}.tmp`
  await fs.writeFile(tmp, content, 'utf8')
  await fs.rename(tmp, file)
}

async function main() {
  const now = Date.now()
  await fs.mkdir(DATA_DIR, { recursive: true })

  let result = null
  if (!process.env.FORCE_FALLBACK) {
    try {
      result = await fetchCelesTrak(now)
    } catch (err) {
      console.warn(`[TLE] CelesTrak 失败：${err.message}，改用备用源`)
    }
  }

  let hasExisting = true
  try {
    await fs.access(OUT_FILE)
  } catch {
    hasExisting = false
  }

  if (result?.kind === 'not-modified' && hasExisting && !process.env.FORCE_FALLBACK) {
    console.log('[TLE] CelesTrak 无新数据（2 小时限流/未更新），保留现有快照')
    return
  }
  if (result?.kind === 'not-modified') {
    console.log('[TLE] CelesTrak 无新数据，改用备用源')
    result = null
  }
  if (!result || result.records.length < MIN_SATS) {
    console.log(`[TLE] 尝试备用源（CelesTrak 条数 ${result?.records?.length ?? 0} < ${MIN_SATS}）`)
    result = await fetchFallback(now)
  }

  if (result.records.length < MIN_SATS) {
    throw new Error(`有效卫星仅 ${result.records.length} 条，低于阈值 ${MIN_SATS}，不覆盖旧数据`)
  }

  const fetchedAt = new Date(now).toISOString()
  const payload = {
    fetchedAt,
    source: result.source,
    count: result.records.length,
    satellites: result.records,
  }
  await writeAtomic(OUT_FILE, JSON.stringify(payload))
  await writeAtomic(MANIFEST_FILE, JSON.stringify({
    fetchedAt,
    source: result.source,
    count: result.records.length,
    version: String(now),
  }, null, 2))

  const epochs = result.records.map((r) => parseEpoch(r[2]))
  const newest = new Date(Math.max(...epochs)).toISOString()
  const oldest = new Date(Math.min(...epochs)).toISOString()
  console.log(`[TLE] 已写入 ${result.records.length} 颗卫星，来源 ${result.source}`)
  console.log(`[TLE] EPOCH 范围 ${oldest} ~ ${newest}，采集于 ${fetchedAt}`)
}

main().catch((err) => {
  console.error('[TLE] 更新失败，保留现有快照：', err.message)
  process.exit(0)
})
