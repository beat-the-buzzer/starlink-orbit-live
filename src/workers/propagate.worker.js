import { twoline2satrec, propagate, gstime, eciToGeodetic } from 'satellite.js'

let satrecs = []
let total = 0

self.onmessage = (event) => {
  const msg = event.data

  if (msg.type === 'init') {
    satrecs = msg.satellites.map(([, , l1, l2]) => {
      try {
        return twoline2satrec(l1, l2)
      } catch {
        return null
      }
    })
    total = satrecs.length
    self.postMessage({ type: 'ready', count: total })
    return
  }

  if (msg.type === 'positions') {
    const date = new Date(msg.timeMs)
    const gmst = gstime(date)
    // 每颗卫星 3 个 float: lonDeg, latDeg, heightKm
    const out = new Float32Array(total * 3)

    for (let i = 0; i < total; i++) {
      const satrec = satrecs[i]
      const base = i * 3
      if (!satrec) {
        out[base] = NaN
        continue
      }
      try {
        const pv = propagate(satrec, date)
        if (!pv || !pv.position) {
          out[base] = NaN
          continue
        }
        const geo = eciToGeodetic(pv.position, gmst)
        out[base] = (geo.longitude * 180) / Math.PI
        out[base + 1] = (geo.latitude * 180) / Math.PI
        out[base + 2] = geo.height
      } catch {
        out[base] = NaN
      }
    }

    self.postMessage(
      { type: 'positions', buffer: out.buffer, requestId: msg.requestId, timeMs: msg.timeMs },
      [out.buffer],
    )
  }
}
