# 四度空间·增强版手机版 v0.5.0

在线页面：<https://sandysun323.github.io/market-profile-mobile/>

![手机版首页](screenshots/mobile-v0.5-390-top.png)

手机版只有四个纵向栏目：WU长期价值区（月线P240/周线P60）、黄金分割表（月/周）、徐小明式六周期MACD结构、小明盘后。

## 小明盘后

文章来自微信公众号“红彤彤小圈子”的公开文章，当前展示 2026-12-30 20:46 发布的《小明261230总结》文字摘录。页面标明来源、作者、原文链接和抓取时间；属于第三方观点，不是本工具结论或投资建议。

微信每篇的短链独立，历史消息列表需要登录微信会话，公开网络没有稳定的免登录最新文章接口，因此不能保证无人值守自动发现新链接。更新方式：每个交易日18:00后，在本仓库 Issues 的“小明盘后 · 每日文章链接”下评论当天 https://mp.weixin.qq.com/s/... 链接。只有仓库拥有者的评论会被 Action 处理；Action 抓取正文→提交 data/xiaoming.json →GitHub Pages 自动重新发布。也可在 Actions → “更新小明盘后” → Run workflow 填链接。

![小明盘后](screenshots/mobile-v0.5-xiaoming-390.png)

- 更新器：`tools/update_xiaoming.py`（Python标准库，不保存凭据，失败不覆盖旧文）
- 工作流：`.github/workflows/update-xiaoming.yml`
- 数据：`data/xiaoming.json`
- 应用外壳缓存版本：sidu-mobile-0.5.0-r3；文章JSON网络优先、离线回退上次快照，并显示原文日期。

完整源码、桌面v0.3和各种测试/文档压缩包由作者本地交付；本仓库只发布纯静态运行时。

规则研究文字不构成投资建议；MACD为公开方法简化近似，不是徐小明官方原版。
