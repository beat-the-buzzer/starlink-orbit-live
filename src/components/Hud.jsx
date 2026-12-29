import { useMemo, useState } from 'react'

const SPEEDS = [
  { label: '1倍', value: 1 },
  { label: '4倍', value: 4 },
  { label: '8倍', value: 8 },
  { label: '16倍', value: 16 },
]

function fmtTime(ms) {
  return `${new Date(ms).toISOString().replace('T', ' ').slice(0, 19)} UTC`
}

function satDetails(sat) {
  if (!sat) return null
  const [, name, l1, l2] = sat
  const inc = parseFloat(l2.slice(8, 16))
  const ecc = parseFloat(`0.${l2.slice(26, 33)}`)
  const n = parseFloat(l2.slice(52, 63))
  const period = n > 0 ? 1440 / n : 0
  const a = n > 0 ? Math.cbrt(398600.4418 / Math.pow((n * 2 * Math.PI) / 86400, 2)) : 0
  const alt = a - 6378.137
  const speed = a > 0 ? Math.sqrt(398600.4418 / a) : 0
  const epochYY = Number(l1.slice(18, 20))
  const epochDDD = Number(l1.slice(20, 32))
  const epochYear = epochYY < 57 ? 2000 + epochYY : 1900 + epochYY
  const epoch = new Date(Date.UTC(epochYear, 0, 1) + (epochDDD - 1) * 86400000)
  return { name, id: sat[0], inc, ecc, period, alt, speed, epoch }
}

export default function Hud({
  manifest,
  satellites,
  selectedIndex,
  onSelect,
  speed,
  onSpeedChange,
  onLive,
  simTimeMs,
}) {
  const [query, setQuery] = useState('')
  const selected = selectedIndex != null ? satDetails(satellites[selectedIndex]) : null

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (q.length < 2) return []
    const out = []
    for (let i = 0; i < satellites.length && out.length < 8; i++) {
      const sat = satellites[i]
      if (sat[1].toLowerCase().includes(q) || String(sat[0]).includes(q)) {
        out.push({ index: i, id: sat[0], name: sat[1] })
      }
    }
    return out
  }, [query, satellites])

  const dataAgeDays = manifest?.fetchedAt
    ? (Date.now() - Date.parse(manifest.fetchedAt)) / 86400000
    : 0

  return (
    <div className="hud">
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" />
          <span className="brand-title">Starlink 实时态势球</span>
          <span className="brand-sub">Cesium.js + SGP4</span>
        </div>
        <div className="topbar-right">
          <span className="pill">{satellites.length.toLocaleString()} 颗在轨</span>
          <span className={`pill ${dataAgeDays > 3 ? 'pill-warn' : 'pill-ok'}`}>
            {manifest ? `数据 ${dataAgeDays < 1 ? '今日' : `${dataAgeDays.toFixed(1)} 天前`}更新` : '未加载数据'}
          </span>
        </div>
      </header>

      <div className="panel panel-left">
        <div className="panel-title">轨道快照</div>
        {manifest ? (
          <>
            <div className="row"><span>来源</span><b>{manifest.source}</b></div>
            <div className="row"><span>采集时间</span><b>{fmtTime(Date.parse(manifest.fetchedAt))}</b></div>
            <div className="row"><span>卫星数量</span><b>{manifest.count.toLocaleString()}</b></div>
            <div className="note">颜色按轨道高度：橙 &lt;380km · 青 380–450km · 蓝 450–520km · 紫 &gt;520km</div>
          </>
        ) : (
          <div className="note">正在加载 TLE 数据…</div>
        )}
      </div>

      <div className="panel panel-right">
        <div className="panel-title">搜索卫星</div>
        <input
          className="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="输入名称或 NORAD ID"
        />
        {matches.length > 0 && (
          <div className="results">
            {matches.map((m) => (
              <button
                key={m.index}
                className="result-item"
                onClick={() => { onSelect(m.index); setQuery('') }}
              >
                <span>{m.name}</span>
                <em>#{m.id}</em>
              </button>
            ))}
          </div>
        )}
        {query.trim().length >= 2 && matches.length === 0 && (
          <div className="note">无匹配卫星</div>
        )}

        {selected && (
          <div className="selected-card">
            <div className="selected-head">
              <span>{selected.name}</span>
              <button className="close-btn" onClick={() => onSelect(null)}>取消选中</button>
            </div>
            <div className="row"><span>NORAD ID</span><b>{selected.id}</b></div>
            <div className="row"><span>平均高度</span><b>{selected.alt.toFixed(0)} km</b></div>
            <div className="row"><span>轨道速度</span><b>{selected.speed.toFixed(2)} km/s</b></div>
            <div className="row"><span>轨道周期</span><b>{selected.period.toFixed(1)} min</b></div>
            <div className="row"><span>倾角</span><b>{selected.inc.toFixed(2)}°</b></div>
            <div className="row"><span>偏心率</span><b>{selected.ecc.toFixed(5)}</b></div>
            <div className="row"><span>TLE 历元</span><b>{fmtTime(selected.epoch.getTime())}</b></div>
          </div>
        )}
      </div>

      <footer className="bottombar">
        <div className="clock">
          <span className="clock-label">模拟时间</span>
          <span className="clock-value">{fmtTime(simTimeMs || Date.now())}</span>
        </div>
        <div className="controls">
          <button className="btn btn-live" onClick={onLive}>回到实时</button>
          {SPEEDS.map((s) => (
            <button
              key={s.label}
              className={`btn ${speed === s.value ? 'btn-active' : ''}`}
              onClick={() => onSpeedChange(s.value)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="hint">左键拖拽旋转 · 滚轮缩放 · 点击卫星查看轨道并跟随</div>
      </footer>
    </div>
  )
}
