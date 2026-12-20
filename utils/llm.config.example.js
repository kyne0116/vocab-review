// 智谱开放平台 Key 配置模板（首次启用 AI 主路线时使用）：
//   复制本文件为同目录 llm.config.js，填入你的 apiKey。
//   llm.config.js 已被 .gitignore 排除，不会进入版本库（本仓库为公开仓库，Key 严禁直接写进代码）。
// 未创建 llm.config.js 时：AI 主路线自动停用，拍照收词走本机 VisionKit 识别，其他功能不受影响。
// 2026-12-20 起只走收费模型 glm-4.6v（按量计费/资源包额度）；额度用尽或欠费时页面会明确提示充值。
module.exports = {
  apiKey: '', // 收费模型 Key（glm-4.6v；open.bigmodel.cn 控制台创建，建议低额度便于撤换）
  model: 'glm-4.6v', // 识别/纠错唯一路线（2026-12-20 起取消免费主路线）
  baseUrl: 'https://open.bigmodel.cn', // v4 接口域名，以智谱官方文档为准
  // 冗余回退链（可选）：收费主 Key 欠费/限流时依次尝试，顺序靠前优先；建议用不同账号的 Key
  fallbacks: [
    // { apiKey: '', model: 'glm-4.6v' }
  ]
};
