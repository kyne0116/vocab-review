# 运行时地图

| 层 | 位置 | 责任 |
|---|---|---|
| 应用入口 | `app.js`、`app.json`、`app.wxss` | 全局启动和页面注册 |
| 页面 | `pages/index`、`new`、`study`、`review`、`spell`、`history`、`wrong`、`overview`、`photo`、`bank`、`guide`、`progress` | 用户交互（`progress` = R24 学习进度页：四格统计 + 并行批次十轮时间线） |
| 状态与持久化 | `utils/store.js` | 账号、批次、复习、统计、本地键 |
| 拍照链路 | `utils/llm.js`、`utils/ocr.js`、`utils/wordParser.js` | 识别和候选解析 |
| 词典与声音 | `utils/lookup.js`、`utils/tts.js` | 查义、拓展、朗读 |
| 静态数据 | `data/accounts.js`、`data/primary.js`、`data/junior.js` | 账号和教材 |
| 逻辑测试 | `test/test-logic.js` | Node 可运行的行为测试 |

页面文件约束：`app.json` 注册的每个页面须同时具备同名 `.js`、`.wxml`、`.json`（`.json` 按惯例设置 `navigationBarTitleText`）。缺 `.json` 时开发者工具报「页面 json 文件缺失 … 无法注册为页面」（2026-11-09，工具 2.02.2609250 实测）。

调试基础库约束：`project.config.json` 的 `libVersion` 用官方字段值 `"latest"`（最新非灰度基础库，2026-12-20 起）。此前锁定 2023 年的 2.32.3，与工具 2.02.2609250 内置的新版 Chromium 内核组合会在模拟器报渲染层红字「Listener added for a 'DOMNodeRemoved' mutation event …」（老基础库渲染层监听已被内核移除的废弃事件；属警告性质，不影响编译产物与真机——真机基础库由微信客户端下发，与本字段无关）。改 latest 后工具首次加载需联网拉取基础库（微信国内 CDN，直连可达）；在「详情 → 本地设置 → 调试基础库」手动切换会写回本字段。
