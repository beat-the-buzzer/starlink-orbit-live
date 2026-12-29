import { useEffect, useState } from 'react'
import GlobeView from './components/GlobeView'
import Hud from './components/Hud'

const DATA_BASE = `${import.meta.env.BASE_URL}data/`

export default function App() {
  const [manifest, setManifest] = useState(null)
  const [satellites, setSatellites] = useState([])
  const [selectedIndex, setSelectedIndex] = useState(null)
  const [speed, setSpeed] = useState(1)
  const [liveToken, setLiveToken] = useState(0)
  const [simTimeMs, setSimTimeMs] = useState(Date.now())
  const [error, setError] = useState('')
  const [textureReady, setTextureReady] = useState(false)

  useEffect(() => {
    const img = new Image()
    img.onload = img.onerror = () => setTextureReady(true)
    img.src = `${import.meta.env.BASE_URL}textures/earth.jpg`
  }, [])

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const mRes = await fetch(`${DATA_BASE}manifest.json`, { cache: 'no-store' })
        if (!mRes.ok) throw new Error(`manifest HTTP ${mRes.status}`)
        const m = await mRes.json()
        const dRes = await fetch(
          `${DATA_BASE}starlink.json?v=${encodeURIComponent(m.version || m.fetchedAt)}`,
        )
        if (!dRes.ok) throw new Error(`starlink.json HTTP ${dRes.status}`)
        const data = await dRes.json()
        if (!cancelled) {
          setManifest(m)
          setSatellites(data.satellites || [])
        }
      } catch (err) {
        if (!cancelled) setError(`数据加载失败：${err.message}。请先运行 npm run update:tle`)
      }
    }
    load()
    return () => { cancelled = true }
  }, [])

  return (
    <div className="app">
      {textureReady && (
        <GlobeView
          satellites={satellites}
          selectedIndex={selectedIndex}
          onSelect={setSelectedIndex}
          speed={speed}
          liveToken={liveToken}
          onTimeUpdate={setSimTimeMs}
        />
      )}
      <Hud
        manifest={manifest}
        satellites={satellites}
        selectedIndex={selectedIndex}
        onSelect={setSelectedIndex}
        speed={speed}
        onSpeedChange={setSpeed}
        onLive={() => { setSpeed(1); setLiveToken((n) => n + 1) }}
        simTimeMs={simTimeMs}
      />
      {error && <div className="error-banner">{error}</div>}
    </div>
  )
}
