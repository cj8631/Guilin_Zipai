// 生成可单独复制的离线 HTML；游玩不需要运行此脚本。
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const scripts = ['game.js', 'hand-layout.js', 'app.js'].map(name => '<script>\n' + read(name).replace(/<\/script/gi, '<\\/script') + '\n</script>').join('\n');
const html = read('index.html')
  .replace('<link rel="stylesheet" href="styles.css">', '<style>\n' + read('styles.css') + '\n</style>')
  .replace(/  <script src="(?:game|hand-layout|app)\.js" defer><\/script>\r?\n/g, '')
  .replace('</body>', scripts + '\n</body>');
fs.writeFileSync(path.join(__dirname, '桂林字牌.html'), html, 'utf8');
console.log('已生成 桂林字牌.html（独立离线文件）');
