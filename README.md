# 桂林字牌 · 离线单机版

一人对两名电脑的桂林字牌简化原型，使用文字牌面，无图片、无外部依赖。支持离线游玩、普通摸牌明示、自摸暗起、按来源区分暗扫与明开舵、破扫胡、下火、本局禁吃、整局禁碰与过扫、亮一张暗两张的过扫、遵循扫穿／扫先于胡、胡先于开舵的优先级、起手两扫穿补张、过碰三张不计胡息、有胡必胡、手动拖动理牌、移动动画与仅在胡牌者牌区播放的烟花。

## 开始游玩

下载仓库后，用 Edge、Chrome 或 Firefox 打开 **[桂林字牌.html](桂林字牌.html)**。这是独立单文件版，可以单独复制使用；无需安装、账号、网络或本地服务器。

核心动作按[黄金岛八一字牌官方规则](https://www.80166.com/guide/rule/byzp.html)核对；本项目仍未包含翻醒和完整输赢结算。具体操作、已实现规则与限制见 **[说明.md](说明.md)**。

## 开发与验证

源码入口为 `index.html`，同目录需保留 `styles.css`、`game.js`、`hand-layout.js` 和 `app.js`。

以下命令需要 Node.js，日常游玩不需要：

```powershell
node --test tests.cjs tests.layout.cjs
node build.cjs
```

`build.cjs` 将源码重新打包为 `桂林字牌.html`。可选的浏览器交互验证需要 Node.js 22+ 和本地 Chrome/Edge：

```powershell
node tests.browser.cjs "C:\path\to\chrome.exe" "桂林字牌.html"
```
