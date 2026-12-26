# 四度空间·增强版 v0.4.0 · iPhone 手机版

这是按已确认的静态效果图实现的 **Safari 主屏网页应用**，不是 IPA/APK，也没有上架 App Store。
它不需要电脑后台或 Python 服务：页面、计算和取数都在手机浏览器中进行。

**在线地址：** <https://sandySUN323.github.io/market-profile-mobile/>

## 只保留的三个模块

1. **WU 长期价值区**：固定月线 P240、周线 P60；显示 POC、VAL–VAH、现价、价值区内/上方/下方
   和周期组合。没有 TPO 轮廓图、字母串、参数、回看滑块。
2. **黄金分割表**：月线、周线各一张，各用近60根。表列：回撤位 / 对应价位 / 距现价 / 当前角色。
   橙色为上方压力，绿色为下方支撑；高亮最近压力/支撑，扩展位默认收起。
3. **徐小明式 MACD 背离结构**：固定60分钟、90分钟、120分钟、日线、周线、月线。
   当前信号 = 活钝化 / 75%结构形成 / 近5根内100%确认；其余周期只展示最近确认的根数/日期。

页面顶部只有品种输入、上证指数/深证成指/创业板指快捷按钮、刷新和三个分区跳转。
默认是上证指数 `sh000001`；可输入 `600004`、`sh600004`、`sz000001` 等代码。纯数字 `000001`
按深圳平安银行解释，上证指数请用 `sh000001` 或 `上证指数`。

![手机版首页](../artifacts/mobile-390-top.png)

更多截图见 [黄金分割表](../artifacts/mobile-390-fib.png)、
[MACD六周期](../artifacts/mobile-390-macd.png) 和
[600004月线当前信号](../artifacts/mobile-390-600004-macd.png)。

## 在 iPhone 上安装

1. 用 **Safari** 打开 <https://sandySUN323.github.io/market-profile-mobile/>（不要在微信内置浏览器操作）。
2. 等页面显示“截至 …… · 读取 ……”和行情数值。
3. 点 Safari 底部的分享按钮 → **添加到主屏幕** → 名称可填“四度空间” → 添加。
4. 从主屏幕图标打开。它使用独立窗口样式，需联网获取行情。

PWA 的图标、主题色、全屏样式由 `manifest.webmanifest` 和 Apple meta 提供；Service Worker 缓存
HTML/CSS/JS/图标等**应用外壳**，行情请求永远走网络，不会被缓存冒充成最新。离线可打开页面，
但会显示读取失败和“保留上一次成功结果”的提示（如果本次会话已有数据）。

> 静态网页技术上也可在安卓 Chrome 打开，但本轮只需按 iPhone 验收。
> GitHub Pages 或腾讯接口在某些手机网络下可能较慢/不可达，这是网络环境问题；网页本身无账号体系。

## 数据与规则

- 日/周/月线：腾讯 `proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get`（主），
  旧 `fqkline/get` 仅在主接口失败时回退。股票是前复权口径；指数是原始点位。
- 60分钟：腾讯 `ifzq.gtimg.cn/appstock/app/kline/mkline` 的 `m60`，取800根。
- 90/120分钟：同一 `m30` 数据按**完整交易日**分组，分别3根/4根合成；不是新浪或Python服务。
- 黄金分割：当前表用最近60根各自周期的最高/最低价及其先后方向计算。
- MACD：MACD(12,26,9)，只取收盘价；同色柱阶段比较价格和DIF极值，直接/隔峰背离，
  DIF从极值转向（两位有效数字截断）为结构形成75%，DIF穿越DEA为确认100%。
  这是对公开方法的简化近似，不是徐小明官方原版公式。

以上不是 WU2198 或徐小明本人观点，不构成投资建议。WU 月/周 P240/P60 是本工具参考参数，
不是其原话参数。

## 发布到 GitHub Pages

仓库固定为 `sandySUN323/market-profile-mobile`，站点地址
`https://sandySUN323.github.io/market-profile-mobile/`。GitHub Pages 从 `main` 分支根目录发布，
需使用公开仓库的 HTTPS；本项目所有 URL 都是相对路径，所以能在项目子路径正常工作。

手动更新时，把本目录里的以下运行时文件上传到仓库根目录（保持 `js/`、`icons/` 层级）：

```text
index.html  app.css  sw.js  manifest.webmanifest
js/app.js   js/data.js  js/engine.js
icons/apple-touch-icon.png  icons/icon-192.png
icons/icon-512.png  icons/icon-maskable-512.png
```

不需要上传 `tests/` 或本说明到 Pages；它们保留在源码包中用于验证。
Service Worker 的缓存名 `sidu-mobile-0.4.0-r5` 可在以后发版时递增，避免旧手机继续用旧脚本。

## 本地预览和测试

```powershell
cd D:\DeepseekWork\market_profile
python -m http.server 8765 --bind 127.0.0.1 --directory mobile
# 浏览器打开 http://127.0.0.1:8765/
node mobile\tests\engine.test.mjs
python -m unittest discover -s tests -v
```

`engine.test.mjs` 用 `tests/fixtures/mobile_sh000001_2026-12-25.json` 与 Python v0.3 结果对账：
POC/VAL/VAH、月周黄金分割、六周期 MACD 状态和最近确认根数/日期。浏览器中另验证了：
390/360/430px 无横向溢出、600004 实时切换后月线信号、锚点滚动、刷新重新请求、
`/market-profile-mobile/` 子路径、Service Worker 外壳全部11个资源、离线错误提示。

详细验收记录见 [VERIFICATION.md](../VERIFICATION.md) 的 v0.4.0 段。
