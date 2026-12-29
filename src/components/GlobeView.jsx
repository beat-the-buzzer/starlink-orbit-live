import { useEffect, useRef } from 'react'
import * as Cesium from 'cesium'
import { twoline2satrec, propagate, gstime, eciToGeodetic } from 'satellite.js'

Cesium.Ion.defaultAccessToken = ''

const BASE_COLOR = Cesium.Color.fromCssColorString('#4dd0e1')
const SELECTED_COLOR = Cesium.Color.fromCssColorString('#ff5a5f')

function meanAltitude(line2) {
  const n = parseFloat(line2.slice(52, 63))
  if (!Number.isFinite(n) || n <= 0) return 550
  const a = Math.cbrt(398600.4418 / Math.pow((n * 2 * Math.PI) / 86400, 2))
  return a - 6378.137
}

function colorForAltitude(alt) {
  if (alt < 380) return Cesium.Color.fromCssColorString('#ffab40')
  if (alt < 450) return BASE_COLOR
  if (alt < 520) return Cesium.Color.fromCssColorString('#6aa9ff')
  return Cesium.Color.fromCssColorString('#b388ff')
}

function buildOrbitPath(l1, l2, startMs) {
  const satrec = twoline2satrec(l1, l2)
  const n = parseFloat(l2.slice(52, 63))
  const periodMin = Number.isFinite(n) && n > 0 ? 1440 / n : 95
  const steps = 120
  // 整条惯性轨道统一用同一时刻的 GMST 转到地固系(ECEF)；
  // 若每个采样点各用 gstime(t)，会把地球自转叠加进轨道，导致一圈后首尾错位
  const gmst = gstime(new Date(startMs))
  const heights = []
  for (let i = 0; i <= steps; i++) {
    const t = new Date(startMs + (i / steps) * periodMin * 60000)
    try {
      const pv = propagate(satrec, t)
      if (!pv?.position) continue
      const geo = eciToGeodetic(pv.position, gmst)
      heights.push(
        Cesium.Math.toDegrees(geo.longitude),
        Cesium.Math.toDegrees(geo.latitude),
        geo.height * 1000,
      )
    } catch {
      // 跳过不可推演的时间点
    }
  }
  const positions = Cesium.Cartesian3.fromDegreesArrayHeights(heights)
  if (positions.length > 3) {
    positions[positions.length - 1] = Cesium.Cartesian3.clone(positions[0])
  }
  return positions
}

export default function GlobeView({ satellites, selectedIndex, onSelect, speed, liveToken, onTimeUpdate }) {
  const containerRef = useRef(null)
  const viewerRef = useRef(null)
  const pointsRef = useRef(null)
  const workerRef = useRef(null)
  const selectedIndexRef = useRef(selectedIndex)
  const selectedPosRef = useRef(null)
  const onSelectRef = useRef(onSelect)
  const onTimeUpdateRef = useRef(onTimeUpdate)
  const orbitCollectionRef = useRef(null)
  const orbitGmstRef = useRef(null)
  const workerReadyRef = useRef(false)
  const lastSelectedRef = useRef(null)

  onSelectRef.current = onSelect
  onTimeUpdateRef.current = onTimeUpdate
  selectedIndexRef.current = selectedIndex

  useEffect(() => {
    const container = containerRef.current
    if (!container) return undefined

    let viewer
    try {
      viewer = new Cesium.Viewer(container, {
        baseLayer: false,
        terrainProvider: new Cesium.EllipsoidTerrainProvider(),
        animation: false,
        timeline: false,
        baseLayerPicker: false,
        geocoder: false,
        homeButton: false,
        sceneModePicker: false,
        navigationHelpButton: false,
        fullscreenButton: false,
        infoBox: false,
        selectionIndicator: false,
        shouldAnimate: true,
        contextOptions: { webgl: { alpha: false } },
      })
    } catch (err) {
      container.innerHTML = `<div class="globe-error">WebGL 初始化失败：${err.message}</div>`
      return undefined
    }

    viewerRef.current = viewer
    viewer.scene.backgroundColor = Cesium.Color.fromCssColorString('#03060d')
    viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#0b2b4a')
    viewer.scene.globe.showGroundAtmosphere = true
    viewer.scene.globe.enableLighting = false
    viewer.imageryLayers.addImageryProvider(
      new Cesium.SingleTileImageryProvider({
        url: `${import.meta.env.BASE_URL}textures/earth.jpg`,
        // Cesium 1.148 dev 版会校验这两个参数，需与 earth.jpg 实际像素尺寸一致
        tileWidth: 2048,
        tileHeight: 1024,
      }),
    )
    viewer.scene.skyAtmosphere.show = true
    viewer.scene.fog.enabled = false
    viewer.clock.currentTime = Cesium.JulianDate.now()

    const credit = document.createElement('span')
    credit.textContent = '轨道数据：CelesTrak / TLE API · 渲染：Cesium.js + satellite.js'
    credit.style.marginLeft = '10px'
    viewer.cesiumWidget.creditContainer.appendChild(credit)

    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(110, 28, 22000000),
      orientation: {
        heading: 0,
        pitch: Cesium.Math.toRadians(-90),
        roll: 0,
      },
    })

    const points = new Cesium.PointPrimitiveCollection()
    viewer.scene.primitives.add(points)
    pointsRef.current = points

    // 轨道线顶点只生成一次；地球自转通过 modelMatrix 平滑旋转，避免重建几何体引起闪烁
    const orbitCollection = new Cesium.PolylineCollection()
    viewer.scene.primitives.add(orbitCollection)
    orbitCollectionRef.current = orbitCollection

    const worker = new Worker(new URL('../workers/propagate.worker.js', import.meta.url), {
      type: 'module',
    })
    workerRef.current = worker
    let inFlight = false
    let lastRequest = 0
    let lastClockReport = 0
    let requestId = 0

    worker.onmessage = (event) => {
      const msg = event.data
      if (msg.type === 'ready') {
        workerReadyRef.current = true
        return
      }
      if (msg.type !== 'positions') return
      inFlight = false
      const arr = new Float32Array(msg.buffer)
      const count = points.length
      const selected = selectedIndexRef.current
      for (let i = 0; i < count; i++) {
        const base = i * 3
        const lon = arr[base]
        const lat = arr[base + 1]
        const alt = arr[base + 2]
        const point = points.get(i)
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
          point.show = false
          continue
        }
        point.show = true
        point.position = Cesium.Cartesian3.fromDegrees(lon, lat, Math.max(alt, 0) * 1000)
        if (i === selected) selectedPosRef.current = point.position
      }
    }

    const onTick = () => {
      const now = performance.now()
      if (now - lastClockReport > 1000) {
        lastClockReport = now
        onTimeUpdateRef.current?.(Cesium.JulianDate.toDate(viewer.clock.currentTime).getTime())
      }
      if (orbitCollection.length > 0 && orbitGmstRef.current != null) {
        const simMs = Cesium.JulianDate.toDate(viewer.clock.currentTime).getTime()
        const angle = orbitGmstRef.current - gstime(new Date(simMs))
        orbitCollection.modelMatrix = Cesium.Matrix4.fromRotationTranslation(
          Cesium.Matrix3.fromRotationZ(angle),
        )
      }
      if (!workerReadyRef.current || inFlight || now - lastRequest < 120) return
      inFlight = true
      lastRequest = now
      const timeMs = Cesium.JulianDate.toDate(viewer.clock.currentTime).getTime()
      worker.postMessage({ type: 'positions', timeMs, requestId: ++requestId })
    }
    viewer.clock.onTick.addEventListener(onTick)

    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas)
    handler.setInputAction((movement) => {
      const picked = viewer.scene.pick(movement.position)
      let meta = picked?.id || picked?.primitive?.id
      if (!meta && typeof picked?.index === 'number') {
        meta = points.get(picked.index)?.id
      }
      onSelectRef.current(meta && typeof meta.index === 'number' ? meta.index : null)
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK)

    return () => {
      handler.destroy()
      viewer.clock.onTick.removeEventListener(onTick)
      worker.terminate()
      workerRef.current = null
      workerReadyRef.current = false
      viewer.scene.primitives.remove(orbitCollection)
      viewer.destroy()
      viewerRef.current = null
      pointsRef.current = null
      orbitCollectionRef.current = null
      orbitGmstRef.current = null
    }
  }, [])

  // 数据首次到达或变化时，初始化点集与推演 Worker
  useEffect(() => {
    const viewer = viewerRef.current
    const points = pointsRef.current
    const worker = workerRef.current
    if (!viewer || !points || !worker || !satellites.length) return

    points.removeAll()
    satellites.forEach((sat, index) => {
      const alt = meanAltitude(sat[3])
      points.add({
        position: Cesium.Cartesian3.fromDegrees(0, 0, 550000),
        color: colorForAltitude(alt),
        pixelSize: 2.5,
        id: { index, id: sat[0], name: sat[1] },
      })
    })
    worker.postMessage({ type: 'init', satellites })
  }, [satellites])

  // 倍速与暂停
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    viewer.clock.multiplier = speed
    viewer.clock.shouldAnimate = speed > 0
  }, [speed])

  // 回到实时
  useEffect(() => {
    if (!liveToken) return
    const viewer = viewerRef.current
    if (!viewer) return
    viewer.clock.currentTime = Cesium.JulianDate.now()
    viewer.clock.shouldAnimate = true
  }, [liveToken])

  // 选中高亮、轨道线与镜头跟随
  useEffect(() => {
    const viewer = viewerRef.current
    const points = pointsRef.current
    if (!viewer || !points) return

    const prevIdx = lastSelectedRef.current
    lastSelectedRef.current = selectedIndex
    if (prevIdx != null && prevIdx !== selectedIndex) {
      const prev = points.get(prevIdx)
      const sat = satellites[prevIdx]
      if (prev && sat) {
        prev.color = colorForAltitude(meanAltitude(sat[3]))
        prev.pixelSize = 2.5
        prev.outlineWidth = 0
      }
    }

    const orbitCollection = orbitCollectionRef.current
    orbitCollection.removeAll()
    orbitGmstRef.current = null

    if (selectedIndex == null || !satellites[selectedIndex]) {
      selectedPosRef.current = null
      return
    }

    const point = points.get(selectedIndex)
    if (point) {
      point.color = SELECTED_COLOR
      point.pixelSize = 8
      point.outlineColor = Cesium.Color.WHITE
      point.outlineWidth = 1.5
      selectedPosRef.current = point.position
    }

    const sat = satellites[selectedIndex]
    const startMs = Cesium.JulianDate.toDate(viewer.clock.currentTime).getTime()
    orbitGmstRef.current = gstime(new Date(startMs))
    orbitCollection.modelMatrix = Cesium.Matrix4.IDENTITY
    orbitCollection.add({
      positions: buildOrbitPath(sat[2], sat[3], startMs),
      arcType: Cesium.ArcType.NONE,
      width: 2,
      material: Cesium.Material.fromType('PolylineGlow', {
        glowPower: 0.25,
        color: Cesium.Color.fromCssColorString('#ff5a5f').withAlpha(0.9),
      }),
    })

    if (selectedPosRef.current) {
      const carto = Cesium.Cartographic.fromCartesian(selectedPosRef.current)
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(
          Cesium.Math.toDegrees(carto.longitude),
          Cesium.Math.toDegrees(carto.latitude),
          18000000,
        ),
        orientation: {
          heading: 0,
          pitch: Cesium.Math.toRadians(-90),
          roll: 0,
        },
        duration: 1.2,
      })
    }
  }, [selectedIndex, satellites])

  return <div ref={containerRef} className="globe-container" />
}
