# Starlink Orbit Live · 星链实时轨道态势

基于真实 TLE / 轨道根数的 Starlink 星座实时三维态势球，纯静态部署在 GitHub Pages。

- **仓库**：https://github.com/beat-the-buzzer/starlink-orbit-live
- **在线地址**：https://beat-the-buzzer.github.io/starlink-orbit-live/

## 功能

- Cesium 三维地球 + 本地地球纹理（无需 Cesium Ion Token）
- Web Worker 批量 SGP4 轨道推演，主线程不阻塞
- 按轨道高度分层着色，随 Cesium 时钟实时运动，地球自转与轨道同步
- 时间倍速：1倍 / 4倍 / 8倍 / 16倍，以及「回到实时」
- 点击卫星或搜索 NORAD ID / 名称，高亮选中并绘制**闭合轨道线**，展示高度、速度、周期、倾角、偏心率、TLE 历元等参数

## 技术栈

| 层次 | 选型 |
|---|---|
| 前端 | Vite 5 + React 18 + Cesium.js + satellite.js |
| 轨道计算 | Web Worker 内 `twoline2satrec` → `propagate` → `gstime` → `eciToGeodetic` |
| 数据更新 | GitHub Actions 定时抓取 + 精简 JSON 提交回仓库 |
| 托管 | GitHub Pages（纯静态，无后端） |

## 目录结构

```
.
├── .github/workflows/
│   ├── update-tle.yml        # 每 6 小时抓取并更新 TLE 数据
│   └── deploy.yml            # 构建并部署到 GitHub Pages
├── scripts/build-tle.mjs     # TLE 抓取、校验、裁剪、原子写入
├── public/
│   ├── data/starlink.json    # 精简 TLE 快照（固定文件名覆盖更新）
│   ├── data/manifest.json    # 采集时间、来源、版本
│   └── textures/earth.jpg    # 本地地球纹理
├── src/
│   ├── workers/propagate.worker.js  # 批量 SGP4 推演
│   ├── components/GlobeView.jsx     # Cesium 地球与卫星点/轨道线渲染
│   ├── components/Hud.jsx           # 统计、搜索、选星详情、倍速控制
│   └── App.jsx / main.jsx / styles.css
└── vite.config.js            # base: './'，兼容 Pages 子路径
```

## 本地运行

```bash
npm ci
npm run dev          # 开发模式，默认 http://localhost:5173
npm run build        # 生产构建，输出到 dist/
npm run preview      # 预览构建产物
npm run update:tle   # 手动抓取最新 TLE 并更新 public/data/
```

## 数据更新机制

`scripts/build-tle.mjs` 主源为 CelesTrak 的 Starlink GP/TLE 数据，校验卫星数量与 TLE 历元新鲜度（默认 21 天）后裁剪为精简 JSON；CelesTrak 限流或超时时回退到备用源 `tle.ivanstanojevic.me`，全部失败则保留上一份快照不覆盖。

`.github/workflows/update-tle.yml` 每 6 小时（UTC）自动执行一次，数据有变化才提交到 `main`，提交后触发 `deploy.yml` 重新发布站点。也可在 Actions 页面手动点击 `Update Starlink TLE` → `Run workflow` 立即刷新。

> 注意：CelesTrak 按出口 IP 限流，2 小时内重复请求可能返回 403；GitHub Actions 的海外 runner 抓取更稳定。

## 部署到 GitHub Pages

1. 仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。
2. **Settings → Actions → General → Workflow permissions** 设为 **Read and write permissions**，否则 `update-tle.yml` 提交数据会报 403。
3. 推送到 `master` 后 `deploy.yml` 自动构建发布；访问 https://beat-the-buzzer.github.io/starlink-orbit-live/ 。

前端使用相对路径 `base: './'` 与 `import.meta.env.BASE_URL` 加载资源，兼容仓库子路径与自定义域名。

## 数据来源与说明

- 轨道根数：CelesTrak（https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=tle），备用源 tle.ivanstanojevic.me
- TLE 是特定历元的轨道根数，前端按当前时间做 SGP4 外推；数据越旧精度越低，页面会显示快照采集时间与 TLE 时效
- 本项目仅用于轨道可视化学习与演示，非官方星链服务，不提供任何运营或导航用途
