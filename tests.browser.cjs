// 可选浏览器验证：node tests.browser.cjs "C:\path\to\chrome.exe"
// 不需要第三方包；Node.js 22+，使用 Chromium 的本地调试接口。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  const executable = process.argv[2];
  if (!executable) throw new Error('请提供 Chrome 或 Edge 可执行文件路径');
  const testSeed = Number(process.argv[4] || 232);
  if (!Number.isSafeInteger(testSeed) || testSeed < 0 || testSeed > 0xffffffff) throw new Error('无效测试种子');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'guilin-zipai-'));
  const child = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let socket;
  const timeout = setTimeout(() => { child.kill(); console.error('浏览器验证超过45秒'); process.exit(1); }, 45000);
  try {
    const endpoint = await new Promise((resolve, reject) => {
      let text = '';
      const t = setTimeout(() => reject(new Error('浏览器启动超时：' + text.slice(-1000))), 15000);
      child.stderr.on('data', data => {
        text += data;
        const match = text.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match) { clearTimeout(t); resolve(match[1]); }
      });
      child.on('error', reject);
      child.on('exit', code => { clearTimeout(t); reject(new Error('浏览器提前退出：' + code + ' ' + text.slice(-1000))); });
    });
    console.log('本地无界面浏览器已启动');
    const origin = new URL(endpoint).origin.replace('ws:', 'http:');
    const targets = await (await fetch(origin + '/json/list')).json();
    const target = targets.find(t => t.type === 'page');
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    let id = 0, interceptedDrag = null;
    const requests = new Map(), errors = [], external = [];
    socket.addEventListener('message', event => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const pending = requests.get(msg.id);
        if (!pending) return;
        requests.delete(msg.id);
        clearTimeout(pending.timeout);
        if (msg.error) pending.reject(new Error(JSON.stringify(msg.error)));
        else pending.resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails);
      else if (msg.method === 'Input.dragIntercepted') interceptedDrag = msg.params.data;
      else if (msg.method === 'Network.requestWillBeSent' && /^https?:/.test(msg.params.request.url)) external.push(msg.params.request.url);
    });
    function send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const key = ++id;
        const t = setTimeout(() => { requests.delete(key); reject(new Error('调试命令超时：' + method)); }, 10000);
        requests.set(key, { resolve, reject, timeout: t });
        socket.send(JSON.stringify({ id: key, method, params }));
      });
    }
    async function evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    }
    async function nativeDrag(sourceSelector, targetSelector) {
      const point = async selector => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('找不到拖动目标'); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      const source = await point(sourceSelector), target = await point(targetSelector);
      interceptedDrag = null;
      await send('Input.setInterceptDrags', { enabled: true });
      try {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...source });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...source, button: 'left', buttons: 1, clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: source.x + 16, y: source.y + 12, button: 'left', buttons: 1 });
        for (let i = 0; i < 20 && !interceptedDrag; i++) await delay(10);
        assert.ok(interceptedDrag, '鼠标操作应触发浏览器原生拖动');
        for (const type of ['dragEnter', 'dragOver', 'drop']) await send('Input.dispatchDragEvent', { type, ...target, data: interceptedDrag });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...target, button: 'left', buttons: 0, clickCount: 1 });
      } finally { await send('Input.setInterceptDrags', { enabled: false }); }
      await delay(20);
    }
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'let zipaiTestSeed=' + testSeed + '; Math.random=()=>{zipaiTestSeed=(Math.imul(zipaiTestSeed,1664525)+1013904223)>>>0;return zipaiTestSeed/4294967296;};' });
    // 仅在测试页面捕获引擎实例，用真实引擎动作构造过牌与过扫场景。
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(window, 'Zipai', { configurable:true, set(api) { const Original = api.Game; api.Game = class extends Original { constructor(options) { super(options); window.zipaiTestGame = this; } }; Object.defineProperty(window, 'Zipai', { value:api, writable:true, configurable:true }); } });` });
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: pathToFileURL(path.join(__dirname, process.argv[3] || 'index.html')).href });
    for (let i = 0; i < 100; i++) {
      if (await evaluate("!!document.querySelector('#hand button')")) break;
      await delay(30);
    }
    const initial = await evaluate(`(() => ({ title: document.title, hand: document.querySelectorAll('#hand button').length, deck: document.getElementById('deck-count').textContent, hint: document.getElementById('hint').textContent, hidden: Array.from(document.querySelectorAll('.opponent .meld')).filter(m => m.querySelector('.hidden-tile')).every(m => !m.querySelector('.suit')) }))()`);
    assert.ok(initial.title.includes('桂林字牌'));
    assert.ok(initial.hand > 0);
    assert.ok(Number(initial.deck) <= 19);
    assert.equal(initial.hidden, true);
    const arranged = await evaluate(`(() => {
      const values = () => Array.from(document.querySelectorAll('#hand button')).map(b => Number(b.dataset.card)).sort((a,b)=>a-b).join();
      const before = values();
      document.getElementById('sort-groups').click();
      return { before, after: values(), groups: document.querySelectorAll('#hand .hand-group').length, faces: Array.from(document.querySelectorAll('#hand button')).every(b => b.querySelector('.num').textContent === Zipai.face(Number(b.dataset.card))) };
    })()`);
    assert.equal(arranged.before, arranged.after, '理牌不能丢失或增加手牌');
    assert.ok(arranged.groups > 0);
    assert.equal(arranged.faces, true);
    const beforeDrag = await evaluate(`(() => ({ cards: Array.from(document.querySelectorAll('#hand button')).map(b=>b.dataset.card).sort().join(), score: document.getElementById('self-score').textContent, groupIds: Array.from(document.querySelectorAll('#hand .hand-group')).map(g=>g.dataset.groupId) }))()`);
    await nativeDrag('#hand .hand-group:nth-child(2) .hand-group-label', '#hand .hand-group:first-child .hand-group-label');
    assert.equal(await evaluate("document.querySelector('#hand .hand-group').dataset.groupId"), beforeDrag.groupIds[1], '拖动组名应移动整组');
    const movingId = await evaluate("document.querySelector('#hand .hand-group:first-child .hand-card').dataset.layoutId");
    await nativeDrag('#hand .hand-group:first-child .hand-card', '#hand-dropzone');
    assert.equal(await evaluate("document.querySelector('#hand .hand-group:last-child .hand-card').dataset.layoutId"), movingId, '拖出手牌应创建新组合');
    assert.equal(await evaluate("document.querySelector('#hand .hand-group:last-child').querySelectorAll('.hand-card').length"), 1);
    await nativeDrag('#hand .hand-group:last-child .hand-card', '#hand .hand-group:first-child .hand-group-label');
    const dragResult = await evaluate(`(() => ({ cards: Array.from(document.querySelectorAll('#hand button')).map(b=>b.dataset.card).sort().join(), score: document.getElementById('self-score').textContent, manual: document.getElementById('sort-manual').getAttribute('aria-pressed'), lastInFirst: document.querySelector('#hand .hand-group:first-child .hand-card:last-child').dataset.layoutId, groups: Array.from(document.querySelectorAll('#hand .hand-group')).map(g => ({id:g.dataset.groupId, ids:Array.from(g.querySelectorAll('.hand-card')).map(c=>c.dataset.layoutId)})) }))()`);
    assert.equal(dragResult.cards, beforeDrag.cards, '拖动组合不能改牌');
    assert.equal(dragResult.score, beforeDrag.score, '拖动组合不能变成实际下牌');
    assert.equal(dragResult.manual, 'true');
    assert.equal(dragResult.lastInFirst, movingId, '拖牌到组合应合入目标组合');
    await delay(270);
    // 选择牌后按钮与 aria-pressed 应同步，双击可直接出牌。
    const selected = await evaluate(`(() => { const hand = Array.from(document.querySelectorAll('#hand button')); const card = Zipai.chooseDiscard(hand.map(b => Number(b.dataset.card)).sort((a,b)=>a-b)); const b = hand.find(b => Number(b.dataset.card) === card); b.click(); return { card, cardId:b.dataset.layoutId, pressed: b.getAttribute('aria-pressed'), text: document.querySelector('#actions button').textContent }; })()`);
    assert.equal(selected.pressed, 'true');
    assert.ok(selected.text.startsWith('打出'));
    await evaluate(`document.querySelector('#hand button[aria-pressed="true"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    const after = await evaluate(`document.querySelectorAll('#hand button').length`);
    assert.equal(after, initial.hand - 1);
    const retainedLayout = await evaluate("Array.from(document.querySelectorAll('#hand .hand-group')).map(g=>({id:g.dataset.groupId,ids:Array.from(g.querySelectorAll('.hand-card')).map(c=>c.dataset.layoutId)}))");
    assert.deepEqual(retainedLayout, dragResult.groups.map(g => ({ id:g.id, ids:g.ids.filter(id=>id!==selected.cardId) })).filter(g=>g.ids.length), '出牌后应保留其他手动组合');
    const piles = await evaluate(`(() => ({ count: document.querySelectorAll('[data-discards-for]').length, selfCard: Number(document.querySelector('#self-discards [data-discard-card]').dataset.discardCard), nearPlayers: [1,2].every(who => !!document.querySelector('#player-' + who + ' [data-discards-for="' + who + '"]')) }))()`);
    assert.equal(piles.count, 3, '每家应有独立的出牌记录');
    assert.equal(piles.selfCard, selected.card);
    assert.equal(piles.nearPlayers, true, '电脑出牌记录应在各自牌区');
    const localPlay = await evaluate(`(() => ({ centerCards: document.querySelectorAll('.center .tile').length, selfCurrent: Number(document.querySelector('.self .player-current .tile').dataset.value), flying: document.querySelector('.flying-card')?.dataset.motion, locked: document.querySelector('.table').getAttribute('aria-busy') }))()`);
    assert.equal(localPlay.centerCards, 0, '桌面中央不应再显示牌面');
    assert.equal(localPlay.selfCurrent, selected.card, '当前出牌应留在出牌者自家');
    assert.equal(localPlay.flying, 'discard', '打出手牌应有移动动画');
    assert.equal(localPlay.locked, 'true', '移动中不应重复接牌或出牌');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: false });
    await delay(35);
    assert.equal(await evaluate("!!document.querySelector('.flying-card')"), false, '改变窗口后应清理旧动画');
    assert.equal(await evaluate("document.querySelector('.table').getAttribute('aria-busy')"), 'false');
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
    const waitingLayout = await evaluate("({disabled:document.querySelector('#hand button').disabled, deck:document.getElementById('deck-count').textContent, blocked:document.getElementById('passed-cards').textContent, count:document.querySelectorAll('#hand button').length})");
    assert.equal(waitingLayout.disabled, true, '应在电脑行动前验证不能出牌时的拖动');
    await nativeDrag('#hand .hand-group:first-child .hand-card', '#hand-dropzone');
    assert.deepEqual(await evaluate("({disabled:document.querySelector('#hand button').disabled, deck:document.getElementById('deck-count').textContent, blocked:document.getElementById('passed-cards').textContent, count:document.querySelectorAll('#hand button').length})"), waitingLayout, '等待电脑时可拖牌，不能改变牌局或解除过牌限制');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: false });
    await evaluate(`(() => { const s = document.getElementById('speed'); s.add(new Option('测试', '1')); s.value = '1'; s.dispatchEvent(new Event('change')); })()`);
    let ended = false, rejected = 0, kept = 0;
    for (let step = 0; step < 500; step++) {
      const phase = await evaluate(`(() => {
        const ghost = document.querySelector('.flying-card');
        if (ghost) {
          const animation = ghost.getAnimations()[0];
          if (!animation) throw new Error('移动字牌必须有实际动画');
          if (ghost.dataset.motion === 'claim' && !window.zipaiClaimMotionChecked) {
            animation.pause();
            const duration = animation.effect.getTiming().duration;
            animation.currentTime = 0;
            const start = ghost.getBoundingClientRect();
            animation.currentTime = duration / 2;
            const middle = ghost.getBoundingClientRect();
            animation.currentTime = duration * 0.95;
            const end = ghost.getBoundingClientRect();
            if (Math.hypot(start.x - end.x, start.y - end.y) < 8 || Math.hypot(start.x - middle.x, start.y - middle.y) < 4) throw new Error('吃碰动画必须真的从出牌者移动到接牌者');
            if (ghost.dataset.from === ghost.dataset.to) throw new Error('接牌动画的来源和接牌者应不同');
            if (document.querySelector('#actions button:not(:disabled)')) throw new Error('动画中不得再次操作');
            window.zipaiClaimMotionChecked = { from: ghost.dataset.from, to: ghost.dataset.to, action: ghost.dataset.action, moved: Math.round(Math.hypot(start.x-end.x,start.y-end.y)) };
            animation.playbackRate = 40;
            animation.play();
          } else animation.playbackRate = 40;
          return 'animation';
        }
        if (!document.getElementById('result').hidden) return 'over';
        for (const area of document.querySelectorAll('.player-current[data-event="draw"]')) {
          if(area.dataset.public==='false') {
            if(area.dataset.currentPlayer!=='0' && !area.querySelector('.hidden-tile')) throw new Error('电脑暗摸的免开扫待胡牌必须隐藏');
          } else {
            if (area.querySelector('.hidden-tile')) throw new Error('待处理的普通摸牌必须明示，不能当作暗起藏牌');
            window.zipaiPublicDrawSeen = true;
          }
        }
        if (document.querySelector('.center .tile')) throw new Error('出牌不应回到桌子中央');
        const current = document.querySelector('.player-current[data-event="discard"]');
        if (current && !current.closest(current.dataset.currentPlayer === '0' ? '.self' : '#player-' + current.dataset.currentPlayer)) throw new Error('当前牌必须位于出牌者自家');
        if (document.documentElement.scrollWidth > window.innerWidth) throw new Error('对局中的牌与下火按钮不应溢出窄窗口');
        const restriction = document.getElementById('passed-cards');
        if (!restriction.hidden && !window.zipaiRestrictionChecked) {
          const text = restriction.textContent;
          document.getElementById('sort-size').click();
          document.getElementById('sort-groups').click();
          if (document.getElementById('passed-cards').textContent !== text) throw new Error('理牌不得解除过牌限制');
          window.zipaiRestrictionChecked = true;
        }
        for (const meld of document.querySelectorAll('.opponent [data-meld="sao"]')) {
          const guosao = meld.dataset.guosao === 'true';
          if (meld.querySelectorAll('.tile').length !== 3 || meld.querySelectorAll('.hidden-tile').length !== (guosao ? 2 : 3) || meld.querySelectorAll('.suit').length !== (guosao ? 1 : 0)) throw new Error('电脑暗起须全暗，过扫须亮一张、暗两张');
        }
        for (const meld of document.querySelectorAll('#self-melds [data-meld="sao"]')) {
          if (meld.querySelectorAll('.tile').length !== 3 || meld.querySelector('.hidden-tile')) throw new Error('自己的暗起应下三张可见牌');
        }
        for (const meld of document.querySelectorAll('[data-meld="chi"][data-source="draw"]')) {
          if (meld.querySelectorAll('.tile').length !== 3 || meld.querySelector('.hidden-tile')) throw new Error('自摸吃牌必须明示三张');
        }
        for (const meld of document.querySelectorAll('[data-meld="chi"][data-lead-card]')) {
          if (meld.querySelector('.tile').dataset.value !== meld.dataset.leadCard) throw new Error('吃进的牌必须排在明示组合最前面');
        }
        const buttons = Array.from(document.querySelectorAll('#actions button:not(:disabled)'));
        if (buttons.some(b => /^收下/.test(b.textContent))) throw new Error('不得出现自由收下散牌入口');
        const hu = buttons.find(b => /^胡/.test(b.textContent));
        if (hu) { hu.click(); return 'action'; }
        const keep = buttons.find(b => /^吃并下牌/.test(b.textContent));
        if (keep) {
          const count = document.querySelectorAll('#hand button').length;
          const before = document.querySelectorAll('#self-melds [data-source="draw"]').length;
          const groups = Number(keep.dataset.fireCount) + 1;
          keep.click();
          if (document.querySelectorAll('#hand button').length !== count - (3 * groups - 1)) throw new Error('自摸吃牌与下火消耗张数不正确');
          if (document.querySelectorAll('#self-melds [data-source="draw"]').length !== before + groups) throw new Error('自摸吃牌和下火必须全部明示下牌');
          return 'keep';
        }
        const reject = buttons.find(b => /^不要/.test(b.textContent));
        if (reject) {
          const before = Array.from(document.querySelectorAll('#hand button')).map(b => b.dataset.card).sort().join();
          reject.click();
          const after = Array.from(document.querySelectorAll('#hand button')).map(b => b.dataset.card).sort().join();
          if (before !== after) throw new Error('直接打出摸牌后原手牌发生变化');
          return 'reject';
        }
        const claim = buttons.find(b => /^(明开舵|开舵|碰|吃|摸一张|结算流局)/.test(b.textContent));
        if (claim) {
          const count = document.querySelectorAll('#hand button').length;
          const before = document.querySelectorAll('#self-melds .meld').length;
          const chi = /^吃 /.test(claim.textContent), groups = Number(claim.dataset.fireCount || 0) + 1;
          claim.click();
          if (chi && (document.querySelectorAll('#hand button').length !== count - (3 * groups - 1) || document.querySelectorAll('#self-melds .meld').length !== before + groups)) throw new Error('接牌吃与连续下火应同时全部下牌');
          return 'action';
        }
        const hand = Array.from(document.querySelectorAll('#hand button:not(:disabled)'));
        if (hand.length) {
          const card = Zipai.chooseDiscard(hand.map(b => Number(b.dataset.card)).sort((a,b)=>a-b));
          hand.find(b => Number(b.dataset.card) === card).click();
          document.querySelector('#actions button').click();
          return 'discard';
        }
        return 'waiting';
      })()`);
      if (phase === 'over') { ended = true; break; }
      if (phase === 'reject') rejected++;
      if (phase === 'keep') kept++;
      await delay(12);
    }
    assert.equal(ended, true, '应能经界面操作完成整局');
    const settledWinner = await evaluate(`(() => {
      const g=window.zipaiTestGame, who=g.result.winner, root=who===0?document.querySelector('.self'):document.getElementById('player-'+who);
      return {groups:root.querySelectorAll('.meld').length, finalGroups:root.querySelectorAll('[data-winning-group]').length, expected:g.result.groupMelds.length};
    })()`);
    assert.equal(settledWinner.groups,7,'赢家本家牌区应展开全部七组');
    assert.equal(settledWinner.finalGroups,settledWinner.expected,'剩余手牌应按实际胡牌分组归位');
    assert.equal(await evaluate('window.zipaiPublicDrawSeen'), true, '应验证普通摸牌亮牌');
    await delay(360);
    const fireworks = await evaluate(`(() => { const c=document.getElementById('fireworks'); const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let pixels=0; for(let i=3;i<data.length;i+=4) if(data[i]) pixels++; return { running:c.dataset.running, winner:c.dataset.winner, pixels, passThrough:getComputedStyle(c).pointerEvents, banner:document.getElementById('win-celebration').textContent, button:!!document.querySelector('#actions button') }; })()`);
    assert.equal(fireworks.running, 'true', '胡牌应播放烟花');
    assert.ok(fireworks.pixels > 200, '烟花画布必须实际画出展开的粒子');
    assert.ok(/胡牌|破扫胡/.test(fireworks.banner));
    if (process.argv[5]) {
      assert.ok(fireworks.banner.includes(process.argv[5]), '胡牌横幅应标明指定胡法');
      assert.equal(await evaluate('document.querySelector("#result h2").textContent.includes(' + JSON.stringify(process.argv[5]) + ')'), true);
      assert.equal(await evaluate('document.querySelector("#logs li").textContent.includes(' + JSON.stringify(process.argv[5]) + ')'), true);
    }
    assert.equal(fireworks.passThrough, 'none');
    assert.equal(fireworks.button, true, '庆祝特效不应挡住下一局');
    const localCelebration = await evaluate(`(() => {
      window.zipaiLocalCelebration = () => {
        const canvas=document.getElementById('fireworks'), banner=document.getElementById('win-celebration');
        const winner=Number(canvas.dataset.winner), root=winner===0?document.querySelector('.self'):document.getElementById('player-'+winner);
        const host=canvas.closest('.player-celebration'), box=root.getBoundingClientRect(), c=canvas.getBoundingClientRect(), b=banner.getBoundingClientRect();
        const inside=r=>r.left>=box.left-1 && r.top>=box.top-1 && r.right<=box.right+1 && r.bottom<=box.bottom+1;
        return {winner, attached:host?.parentNode===root, count:document.querySelectorAll('.player-celebration').length, clipped:host&&getComputedStyle(host).overflow==='hidden', canvasInside:inside(c), bannerInside:inside(b), running:canvas.dataset.running==='true', width:c.width, height:c.height, dx:c.left-box.left, dy:c.top-box.top};
      };
      return window.zipaiLocalCelebration();
    })()`);
    assert.equal(localCelebration.attached, true, '烟花必须附着于胡牌者自家');
    assert.equal(localCelebration.count, 1);
    assert.equal(localCelebration.clipped, true, '烟花必须裁剪在赢家牌区');
    assert.equal(localCelebration.canvasInside, true);
    assert.equal(localCelebration.bannerInside, true, '胡牌提示同样不能覆盖全局');
    await evaluate('window.scrollBy(0, 70)');
    const scrolledCelebration = await evaluate('window.zipaiLocalCelebration()');
    assert.equal(scrolledCelebration.canvasInside && scrolledCelebration.bannerInside && scrolledCelebration.running, true, '滚动时局部烟花应跟随赢家牌区');
    assert.equal(scrolledCelebration.dy, localCelebration.dy);
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
    await delay(50);
    const resizedCelebration = await evaluate('window.zipaiLocalCelebration()');
    assert.equal(resizedCelebration.canvasInside && resizedCelebration.bannerInside && resizedCelebration.running, true, '窗口变化后仍须限定在赢家区域');
    await evaluate("document.getElementById('sort-manual').click()");
    assert.equal(await evaluate('window.zipaiLocalCelebration().attached && window.zipaiLocalCelebration().running'), true, '重绘牌区不能丢失或全局化烟花');
    if (process.env.ZIPAI_SCREENSHOT) {
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(path.join(path.dirname(process.env.ZIPAI_SCREENSHOT), 'guilin-zipai-fireworks.png'), Buffer.from(shot.data, 'base64'));
    }
    const drawnDiscards = await evaluate("window.zipaiTestGame.players[0].discardHistory.filter(entry => entry.source === 'draw').length");
    assert.ok(drawnDiscards > 0 && kept > 0, '应覆盖摸牌直接打出与自摸吃牌明示下牌两种操作');
    const fireGroups = await evaluate("document.querySelectorAll('#self-melds [data-fire=\"true\"]').length");
    assert.equal(await evaluate('window.zipaiRestrictionChecked'), true, '应验证过牌提示及理牌不解除限制');
    const claimedDiscards = await evaluate("document.querySelectorAll('.player-discards .tile.claimed').length");
    assert.ok(claimedDiscards > 0, '被吃碰取走的出牌也应留在各家历史中并标记');
    const claimMotion = await evaluate('window.zipaiClaimMotionChecked');
    assert.ok(claimMotion && ['chi', 'peng', 'kaiduo', 'hu'].includes(claimMotion.action), '应验证实际接牌移动动画');
    assert.equal(await evaluate("document.querySelector('.table').getAttribute('aria-busy')"), 'false', '动画结束后必须恢复操作');
    assert.ok(await evaluate("document.getElementById('result').textContent.includes('最终手牌')"));
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, '结局公开四张牌时窄窗口不应溢出');
    await evaluate("document.querySelector('#actions button').click()");
    assert.equal(await evaluate("document.getElementById('fireworks').hidden && document.getElementById('win-celebration').hidden"), true, '新一局必须清理烟花和横幅');
    await evaluate("document.getElementById('motion').value = 'auto'");
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await delay(60);
    assert.equal(await evaluate("document.getElementById('dealer-label').textContent"), ['你', '电脑甲', '电脑乙'][Number(fireworks.winner)] + '坐庄');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, '窄窗口不应横向溢出');
    assert.equal(await evaluate("!!document.querySelector('.flying-card')"), false, '减少动态效果时应直接就位');
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
    const screenshot = process.env.ZIPAI_SCREENSHOT;
    if (screenshot) {
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(screenshot, Buffer.from(shot.data, 'base64'));
    }
    await send('Emulation.setDeviceMetricsOverride', { width:390, height:900, deviceScaleFactor:1, mobile:false });
    const passRuleScenarios = await evaluate(`(() => {
      const g = window.zipaiTestGame;
      document.getElementById('motion').value = 'off';
      document.getElementById('motion').dispatchEvent(new Event('change'));
      function reset() {
        g.players.forEach(p => { p.hand=[]; p.melds=[]; p.discards=[]; p.discardHistory=[]; p.passedChi={}; p.passedPeng={}; p.closed=false; g.changed(g.players.indexOf(p)); });
        g.pending=null; g.drawn=null; g.last=null; g.lastDraw=null; g.result=null; g.phase='discard'; g.active=0; g.logs=[]; g.minimum=10;
      }
      const refresh = () => document.getElementById('sort-size').click();
      reset();
      g.players[0].hand=[0,2,8,12]; g.players[1].hand=[1,18]; g.active=1; g.discard(1);
      g.phase='draw'; g.active=0; g.deck = [0, 1]; g.draw(); refresh();
      const canEatAfterDownstreamDiscard = !g.isBlocked(0,1,'hu') && Array.from(document.querySelectorAll('#actions button')).some(b=>b.textContent.startsWith('吃并下牌')) && !document.getElementById('passed-cards').textContent.includes('暂不能胡');
      const beforeSort=document.getElementById('passed-cards').textContent;
      document.getElementById('sort-groups').click();
      const sortPreserves = document.getElementById('passed-cards').textContent===beforeSort;
      g.rejectDraw(); g.phase='draw'; g.active=0; g.deck = [0, 1]; g.draw(); refresh();
      const realChiPass = document.getElementById('hint').textContent.includes('本局不能再吃') && !Array.from(document.querySelectorAll('#actions button')).some(b=>b.textContent.startsWith('吃并下牌'));
      g.rejectDraw(); g.phase='discard'; g.active=0; g.discard(8);
      g.phase='draw'; g.active=0; g.deck = [0, 1]; g.draw(); refresh();
      const chiBanSurvivesChange=Zipai.chiPlans(g.players[0].hand,1).length>0 && document.getElementById('hint').textContent.includes('手牌变化也不解除') && !Array.from(document.querySelectorAll('#actions button')).some(b=>b.textContent.startsWith('吃并下牌'));
      reset();
      g.players[1].hand=[7,7,0,1,12]; g.players[2].hand=[7,19]; g.active=2; g.discard(7); g.respond('pass');
      g.phase='draw'; g.active=1; g.deck = [0, 7]; g.draw(); g.phase='discard'; g.active=0; refresh();
      const meld = document.querySelector('#player-1 [data-guosao="true"]');
      const opponentGuosao = !!meld && meld.textContent.includes('过扫') && meld.querySelectorAll('.hidden-tile').length===2 && meld.querySelectorAll('.tile[data-value="7"]').length===1 && !meld.querySelector('.hidden-tile[data-value]');
      const ownMeld = g.players[1].melds.pop(); g.players[0].melds.push(ownMeld); refresh();
      const own = document.querySelector('#self-melds [data-guosao="true"]');
      const selfGuosao = !!own && own.querySelectorAll('.tile[data-value="7"]').length===3 && !own.querySelector('.hidden-tile');
      reset();
      g.players[0].hand=[1,1,0,2,2,3,6,9,8]; g.players[2].hand=[1,18]; g.active=2; g.discard(1); g.respond('pass');
      const plan = g.offer().options.findIndex(p=>p.groups.length===3);
      g.respond('chi', plan); refresh();
      const continuousFire = document.querySelectorAll('#self-melds [data-fire="true"]').length===2;
      const groups = () => [[3,4,5],[6,7,8],[10,11,12],[13,14,15],[16,17,18],[9,9,9]].map((cards,i)=>({cards, type:i===5?'sao':'chi'}));
      const onlyHu = () => { const buttons=Array.from(document.querySelectorAll('#actions button')); return buttons.length===1 && buttons[0].textContent.startsWith('胡') && document.getElementById('hint').textContent.includes('必须胡'); };
      reset(); g.players[0].hand=[1,2]; g.players[0].melds=groups(); g.players[1].hand=[0,18]; g.active=1; g.discard(0); refresh();
      const forceDiscardHu = onlyHu() && !g.respond('pass');
      reset(); g.players[0].hand=[1,2]; g.players[0].melds=groups(); g.phase='draw'; g.deck = [0, 0]; g.draw(); refresh();
      const forceSelfHu = onlyHu() && !g.respond('pass') && !g.rejectDraw();
      reset(); g.players[0].hand=[0,1,2]; g.players[0].melds=groups(); refresh();
      const forceInitialHu = onlyHu() && !g.discard(0);
      reset();
      g.players[2].hand=[9,19,5]; g.players[0].hand=[19,19,2,3];
      g.active=2; g.phase='draw'; g.deck = [0, 19]; g.draw(); refresh();
      const pengButton = Array.from(document.querySelectorAll('#actions button')).find(b=>b.textContent==='碰 大拾');
      const pengBeforeDrawChi = !!pengButton && document.getElementById('hint').textContent.includes('碰牌优先于吃牌') && !g.keepDraw() && !g.rejectDraw() && !!document.querySelector('#player-2 .player-current .tile[data-value="19"]');
      pengButton?.click();
      const pengTakesFreshDraw = document.querySelectorAll('#self-melds [data-meld="peng"] .tile[data-value="19"]').length===3 && !g.drawn && g.active===0 && g.players[2].discardHistory.length===0 && g.players[2].melds.length===0;
      reset();
      g.players[0].hand=[9,19,5]; g.players[1].hand=[19,19,2,3];
      g.phase='draw'; g.deck = [0, 19]; g.draw(); refresh();
      const noChiBeforePengPass = !Array.from(document.querySelectorAll('#actions button')).some(b=>b.textContent.startsWith('吃并下牌'));
      g.respond('pass'); refresh();
      const selfChiAfterPengPass = noChiBeforePengPass && Array.from(document.querySelectorAll('#actions button')).some(b=>b.textContent.startsWith('吃并下牌'));
      reset();
      const freshFiveFixture=() => {
        g.players[0].hand=[4,7,8,9,12,13,14,14,16,17,19];
        g.players[0].melds=[{type:'chi',cards:[0,1,2]},{type:'chi',cards:[0,1,2],fire:true},{type:'peng',cards:[15,15,15]}];
        g.players[2].hand=[13,15,7,8];g.players[2].discards=[8];g.players[2].discardHistory=[{card:8,source:'hand',claimed:false}];
        g.active=2;g.phase='draw';g.deck = [0, 14];
      };
      freshFiveFixture();g.draw();refresh();
      const fiveChiButtons=Array.from(document.querySelectorAll('#actions button')).filter(b=>b.textContent.startsWith('吃 '));
      const fivePlan=g.claimChiOptions().findIndex(p=>JSON.stringify(p.groups)==='[[12,13,14],[4,14,14]]');
      const freshFiveChiChoice=g.offer()?.type==='peng' && !!Array.from(document.querySelectorAll('#actions button')).find(b=>b.textContent==='碰 大伍') && fiveChiButtons.length===2 && fivePlan>=0 && fiveChiButtons[fivePlan].dataset.fireCount==='1';
      document.getElementById('motion').value='on';fiveChiButtons[fivePlan]?.click();
      const freshFiveChiMotion=!!document.querySelector('.flying-card[data-action="chi"][data-from="2"][data-to="0"]') && !!document.querySelector('#self-melds [data-lead-card="14"] .incoming-tile[data-value="14"]');
      document.getElementById('motion').value='off';document.getElementById('motion').dispatchEvent(new Event('change'));
      const fiveGroups=Array.from(document.querySelectorAll('#self-melds [data-lead-card="14"]')).map(m=>Array.from(m.querySelectorAll('.tile')).map(t=>Number(t.dataset.value)));
      const freshFiveChiWithFire=JSON.stringify(fiveGroups)==='[[14,12,13],[14,4,14]]' && g.active===0 && g.players[0].hand.length===6 && g.players[2].melds.length===0 && g.players[2].discardHistory.length===1 && !g.players[2].discardHistory[0].claimed && !g.drawn && g.last?.origin==='draw';
      reset();freshFiveFixture();g.draw();g.respond('pass');refresh();
      const freshFivePassPengCanChi=g.offer()?.type==='chi' && Array.from(document.querySelectorAll('#actions button')).some(b=>b.textContent.startsWith('吃 '));
      g.respond('pass');refresh();
      const freshFiveBothPass=g.phase==='drawChoice' && g.active===2 && g.isBlocked(0,14,'chi');
      const sweepChecks = [];
      for (const from of [0,1]) for (const kind of ['sao','saochuan','guosao']) {
        reset();
        const who=(from+1)%3, own=g.players[from], other=g.players[who];
        other.hand=[16,17]; other.melds=groups().map(m=>m.cards.includes(18)?{type:'chi', cards:[0,1,2]}:m);
        if (!Zipai.winningOnCard(other,18,10,'draw')) throw new Error('截胡复现场景须先确认别家牌型能胡');
        own.hand=Array.from({length:20},(_,c)=>c).filter(c=>c!==18).slice(0,kind==='saochuan'?17:18);
        if (kind==='saochuan') own.melds=[{type:'sao',cards:[18,18,18]}];
        else own.hand.push(18,18);
        if (kind==='guosao') g.passOpportunity(from,18,'peng');
        g.active=from; g.phase='draw'; g.deck = [0, 18]; g.draw(); refresh();
        const root=from===0?document.getElementById('self-melds'):document.getElementById('player-'+from);
        const m=root.querySelector('[data-meld="'+(kind==='saochuan'?'saochuan':'sao')+'"]');
        const visibility=!!m && m.querySelectorAll('.tile').length===(kind==='saochuan'?4:3) && m.querySelectorAll('.hidden-tile').length===(from===0?0:(kind==='guosao'?2:(kind==='saochuan'?4:3)));
        const noInterception=!g.result && !g.pending && !g.drawn && !g.last && g.active===from && g.lastDraw.public===(kind==='guosao') && other.hand.join()==='16,17';
        const privateLog=from===0 || kind==='guosao' || !g.logs.some(line=>line.includes('大玖'));
        sweepChecks.push(visibility && noInterception && privateLog);
      }
      const selfSweepBeforeOthersHu=sweepChecks.length===6 && sweepChecks.every(Boolean);
      const fourthChecks=[];
      for(const from of [0,1]) for(const type of ['peng','sao']) for(const form of ['sequence','quad']) {
        reset();const own=g.players[from];own.hand=form==='sequence'?[5,6]:[13,13];
        own.melds=[[0,1,2],[1,6,9],[10,11,12],[11,16,19],[13,14,15]].map(cards=>({type:'chi',cards}));
        own.melds.push({type,cards:[7,7,7]});const original=JSON.stringify(own);
        g.active=from;g.phase='draw';g.deck = [0, 7];g.draw();refresh();
        const root=from===0?document.querySelector('.self'):document.getElementById('player-'+from);
        const hu=Array.from(document.querySelectorAll('#actions button')).find(b=>b.textContent.startsWith('胡'));
        if(type==='peng') {
          const before=g.offer()?.who===from && g.offer()?.win.skipOpen && JSON.stringify(own)===original && g.drawn.public;
          if(from===0){if(!document.getElementById('hint').textContent.includes('免开舵'))throw new Error('明碰第四张胡牌应提示免开舵');hu?.click();}else{g.stepBot();refresh();}
          fourthChecks.push(before && g.result?.winner===from && g.result.skipOpen && document.getElementById('result').textContent.includes('免开舵') && own.melds.at(-1).cards.length===(form==='sequence'?3:4));
        } else {
          const locked=!g.offer() && !g.drawn && own.melds.at(-1).type==='saochuan' && own.melds.at(-1).cards.length===4 && !!root.querySelector('[data-meld="saochuan"]');
          const hidden=from===0 || root.querySelectorAll('[data-meld="saochuan"] .hidden-tile').length===4;
          if(form==='sequence')fourthChecks.push(locked && hidden && !hu && !g.selfWin() && !g.hu());
          else {
            const before=!!g.selfWin() && (from!==0 || !!hu);
            if(from===0)hu?.click();else{g.stepBot();refresh();}
            fourthChecks.push(locked && hidden && before && g.result?.winner===from && !g.result.skipOpen && !document.getElementById('result').textContent.includes('免开舵') && g.logs.some(line=>line.includes('暗扫下牌')));
          }
        }
      }
      if(fourthChecks.length!==8 || !fourthChecks.every(Boolean))throw new Error('暗组第四张必须先扫穿，明碰第四张才适用胡优先于开舵');
      const thirdChecks=[];
      for(const from of [0,1]) for(const passed of [false,true]) for(const form of ['triple','pairSequence']) {
        reset();const own=g.players[from];
        if(form==='triple'){own.hand=[7,7];own.melds=groups().map(m=>m.cards.includes(7)?{type:'chi',cards:[0,1,2]}:m);}
        else{own.hand=[7,7,5,6];own.melds=[{type:'saochuan',cards:[14,14,14,14]},...[[0,1,2],[1,6,9],[10,11,12],[11,16,19]].map(cards=>({type:'chi',cards}))];}
        if(passed)g.passOpportunity(from,7,'peng');const fixed=own.melds.length;
        g.active=from;g.phase='draw';g.deck = [0, 7];g.draw();refresh();
        const root=from===0?document.querySelector('.self'):document.getElementById('player-'+from),last=own.melds.at(-1);
        const display=root.querySelector('[data-meld="sao"]'+(passed?'[data-guosao="true"]':''));
        const locked=!g.offer() && !g.drawn && own.melds.length===fixed+1 && last.type==='sao' && last.cards.join()==='7,7,7' && !!last.guosao===passed;
        const privacy=from===0 || display?.querySelectorAll('.hidden-tile').length===(passed?2:3);
        const hu=Array.from(document.querySelectorAll('#actions button')).find(b=>b.textContent.startsWith('胡'));
        if(form==='pairSequence')thirdChecks.push(locked && privacy && !hu && !g.selfWin() && !g.hu());
        else {
          const before=!!g.selfWin() && (from!==0 || (!!hu && document.getElementById('hint').textContent.includes('已完成强制扫')));
          if(from===0)hu?.click();else{g.stepBot();refresh();}
          thirdChecks.push(locked && privacy && before && g.result?.winner===from && !g.result.skipSao && (from===0?document.querySelector('.self'):document.getElementById('player-'+from)).querySelectorAll('.meld').length===7 && !document.getElementById('result').textContent.includes('免先暗起'));
        }
      }
      if(thirdChecks.length!==8 || !thirdChecks.every(Boolean))throw new Error('自摸第三张必须先扫或过扫，按锁定后的牌型判胡，不能拆扫凑顺子');
      reset();
      const smallTwoHand=[0,1,1,2,2,3,5,6,9,10,11,11,15,15,16,18];
      g.players[0].hand=smallTwoHand.slice(); g.players[0].melds=[{type:'kaiduo', cards:[19,19,19,19]}];
      g.players[2].hand=[1,8]; g.active=2; g.discard(1); refresh();
      const exactPlan=g.claimChiOptions().findIndex(p=>JSON.stringify(p.groups)==='[[1,2,3],[0,1,2],[1,6,9]]');
      const chiButtons=Array.from(document.querySelectorAll('#actions button')).filter(b=>b.textContent.startsWith('吃 '));
      const pengAndChiTogether=g.offer()?.type==='peng' && Array.from(document.querySelectorAll('#actions button')).some(b=>b.textContent==='碰 小2') && exactPlan>=0 && chiButtons[exactPlan]?.dataset.fireCount==='2';
      chiButtons[exactPlan]?.click();
      const groupsAfterChi=Array.from(document.querySelectorAll('#self-melds [data-meld="chi"]')).map(m=>Array.from(m.querySelectorAll('.tile')).map(c=>Number(c.dataset.value)));
      const smallTwoWithTwoFires=pengAndChiTogether && JSON.stringify(groupsAfterChi)==='[[1,2,3],[1,0,2],[1,6,9]]' && g.players[0].hand.length===8 && document.querySelectorAll('#self-melds [data-fire="true"]').length===2 && g.hasPassedPeng(0,1);
      reset();
      g.players[0].hand=smallTwoHand.slice(); g.players[0].melds=[{type:'kaiduo',cards:[19,19,19,19]}];
      g.phase='draw'; g.deck = [0, 1]; g.draw(); refresh();
      const selfSmallTwoMustSao=document.querySelectorAll('#self-melds [data-meld="sao"] .tile[data-value="1"]').length===3 && !Array.from(document.querySelectorAll('#actions button')).some(b=>/^吃/.test(b.textContent)) && !g.keepDraw();
      reset();
      g.players[0].hand=[0,1,2,8,18,19];
      g.players[0].melds=[[0,1,2],[1,6,9],[10,11,12],[11,16,19],[13,14,15]].map(cards=>({type:'chi',cards}));
      g.players[2].hand=[17,0,9]; g.discard(0);
      g.phase='discard'; g.active=2; g.discard(17);
      g.respond('chi',g.claimChiOptions().findIndex(p=>p.groups[0].join()==='17,18,19'));
      g.discard(8); g.phase='discard'; g.active=2; g.discard(0); refresh();
      const changedHandCanHuOwnDiscard=onlyHu() && g.isBlocked(0,0,'chi') && !g.respond('pass') && !g.rejectDraw() && document.getElementById('passed-cards').textContent.includes('不因此禁止合法胡牌');
      reset();
      const nineHuHand=[0,1,2,3,4,5,7,8,9,14,15,16,19,19,12,2,12];
      const nineHuFixture=() => {g.players[0].hand=nineHuHand.slice();g.players[0].melds=[{type:'peng',cards:[10,10,10]}];g.players[2].hand=[19,18];g.active=2;g.phase='discard';};
      nineHuFixture();g.discard(19);refresh();
      const externalTripletScoring=g.offer()?.type==='peng' && !Array.from(document.querySelectorAll('#actions button')).some(b=>b.textContent.startsWith('胡')) && Zipai.winningOnCard(g.players[0],19,0,'hand').hu===9;
      reset();g.minimum=0;nineHuFixture();g.discard(19);refresh();
      const nineHuButton=Array.from(document.querySelectorAll('#actions button')).find(b=>b.textContent==='胡 · 9胡');
      nineHuButton?.click();
      const totalLabels=Array.from(document.querySelectorAll('#result > .melds .meld-label')).map(el=>Number(el.textContent.match(/([0-9]+)胡/)?.[1]));
      const incomingPeng=Array.from(document.querySelectorAll('#result > .melds [data-meld="peng"]')).find(m=>m.querySelectorAll('.tile[data-value="19"]').length===3);
      const huBreakdownMatchesTotal=!!nineHuButton && g.result?.hu===9 && totalLabels.length===7 && totalLabels.reduce((n,x)=>n+x,0)===9 && !!incomingPeng && incomingPeng.querySelector('.meld-label').textContent.includes('3胡');
      reset();g.players[0].hand=nineHuHand.slice();g.players[0].melds=[{type:'peng',cards:[10,10,10]}];g.phase='draw';g.deck = [0, 19];g.draw();refresh();
      const selfThirdPending=!g.offer() && g.selfWin()?.hu===12 && g.players[0].melds.length===2 && g.players[0].melds.at(-1).type==='sao';
      Array.from(document.querySelectorAll('#actions button')).find(b=>b.textContent==='胡 · 12胡')?.click();
      const selfTripletStillSao=selfThirdPending && g.result?.hu===12 && document.querySelectorAll('#self-melds [data-meld="sao"] .tile[data-value="19"]').length===3;
      reset();
      const threeFixture=(winner=0) => {
        g.players[winner].hand=[2,2,12,12,18,17,16];
        g.players[winner].melds=[{type:'saochuan',cards:[0,0,0,0]},{type:'sao',cards:[6,6,6]},{type:'peng',cards:[7,7,7]},{type:'chi',cards:[4,4,14]}];
      };
      threeFixture();g.players[2].hand=[2,9];refresh();document.getElementById('sort-manual').click();
      g.active=2;g.phase='discard';g.discard(2);document.getElementById('sort-manual').click();
      document.getElementById('motion').value='on';
      Array.from(document.querySelectorAll('#actions button')).find(b=>b.textContent==='胡 · 14胡')?.click();
      const huFlight=document.querySelector('.flying-card[data-action="hu"][data-to="0"]');
      const huTarget=document.querySelector('#hand [data-winning-group][data-meld="peng"] .incoming-tile[data-value="2"]');
      const winningCardLandsInGroup=!!huFlight && !!huTarget && huTarget.parentElement.querySelectorAll('.tile[data-value="2"]').length===3;
      document.getElementById('motion').value='off';document.getElementById('motion').dispatchEvent(new Event('change'));
      const finalHand=()=>Array.from(document.querySelectorAll('#hand [data-winning-group]')).map(m=>Array.from(m.querySelectorAll('.tile')).map(t=>Number(t.dataset.value)));
      const tripleGroup=document.querySelector('#hand [data-winning-group][data-meld="peng"]');
      const winningThreeTogether=g.result?.hu===14 && !!tripleGroup && tripleGroup.querySelectorAll('.tile[data-value="2"]').length===3 && document.querySelectorAll('#hand .tile').length===8 && document.querySelectorAll('.self .meld').length===7 && !document.querySelector('#hand .hand-card') && document.getElementById('hand-dropzone').hidden && document.getElementById('self-score').textContent.includes('7/7');
      const finalCards=JSON.stringify(finalHand()), engineBeforeLayout=JSON.stringify(g.players[0]);
      for(const id of ['sort-size','sort-groups','sort-manual']) document.getElementById(id).click();
      const winningGroupsStayPlaced=JSON.stringify(finalHand())===finalCards && JSON.stringify(g.players[0])===engineBeforeLayout && !document.querySelector('#hand [draggable="true"]');
      if(document.documentElement.scrollWidth>window.innerWidth) throw new Error('胡牌后大牌分组不能溢出窄窗口');
      reset();threeFixture();g.phase='draw';g.deck = [0, 2];g.draw();refresh();
      Array.from(document.querySelectorAll('#actions button')).find(b=>b.textContent.startsWith('胡'))?.click();
      const selfDrawGroupsPlaced=g.result?.winner===0 && !g.result.skipSao && document.querySelectorAll('.self .meld').length===7 && document.querySelectorAll('#self-melds [data-meld="sao"] .tile[data-value="2"]').length===3 && document.querySelectorAll('#hand [data-winning-group][data-meld="jiang"]').length===1 && document.querySelectorAll('#hand .tile').length===5;
      reset();threeFixture(1);g.players[0].hand=[2,9];g.discard(2);g.respond('hu');refresh();
      const computerGroupsPlaced=g.result?.winner===1 && document.querySelectorAll('#player-1 .meld').length===7 && document.querySelectorAll('#player-1 [data-winning-group][data-meld="peng"] .tile[data-value="2"]').length===3 && !document.querySelector('#hand.winning-hand');
      const permanentPengChecks=[];
      for(const source of ['hand','draw']) for(const winning of [false,true]) {
        reset();
        g.players[0].hand=[11,16,19,10,0,0,17,17,15,5];
        g.players[0].melds=[{type:'saochuan',cards:[13,13,13,13]},{type:'peng',cards:[3,3,3]},{type:'kaiduo',cards:[8,8,8,8]}];
        g.players[2].hand=[0,14,0,17];g.active=2;g.discard(0);refresh();
        Array.from(document.querySelectorAll('#actions button')).find(b=>b.textContent==='过')?.click();
        g.active=2;g.phase='discard';g.discard(14);refresh();
        Array.from(document.querySelectorAll('#actions button')).find(b=>b.textContent.startsWith('吃 '))?.click();
        g.discard(10);refresh();
        const preserved=g.hasPassedPeng(0,0) && Zipai.counts(g.players[0].hand)[0]===2;
        if(winning){g.players[0].hand=[0,0,4,5,6,11,11];g.changed(0);}
        g.active=2;
        if(source==='hand'){g.phase='discard';g.discard(0);}
        else {g.players[2].hand.splice(g.players[2].hand.indexOf(0),1);g.phase='draw';g.deck = [0, 0];g.draw();}
        refresh();
        const text=document.getElementById('passed-cards').textContent;
        const permanentHint=text.includes('本局不能碰') && text.includes('手牌变化也不解除') && !text.includes('变化后解除');
        if(winning){
          const hu=Array.from(document.querySelectorAll('#actions button')).find(b=>b.textContent.startsWith('胡'));
          const allowed=!!hu && g.offer()?.type==='hu';hu?.click();
          permanentPengChecks.push(preserved && permanentHint && allowed && g.result?.winner===0 && g.result.hu===19);
        } else permanentPengChecks.push(preserved && permanentHint && g.offer()?.type!=='peng' && !Array.from(document.querySelectorAll('#actions button')).some(b=>b.textContent==='碰 小1') && !g.respond('peng'));
      }
      if(permanentPengChecks.length!==4 || !permanentPengChecks.every(Boolean)) throw new Error('过碰小1后即使吃牌出牌实际变手，本局仍不能碰，但合法胡牌必须正常提供');
      reset(); refresh();
      if(!freshFiveChiChoice || !freshFiveChiMotion || !freshFiveChiWithFire || !freshFivePassPengCanChi || !freshFiveBothPass) throw new Error('上家刚摸大伍时必须允许本家不碰改吃并完整下火，来牌须从摸牌区移入吃牌组合');
      if (!pengBeforeDrawChi || !pengTakesFreshDraw || !selfChiAfterPengPass) throw new Error('刚摸大拾必须先处理别家碰，再允许摸牌者自摸吃');
      return {canEatAfterDownstreamDiscard, sortPreserves, realChiPass, chiBanSurvivesChange, changedHandCanHuOwnDiscard, opponentGuosao, selfGuosao, continuousFire, forceDiscardHu, forceSelfHu, forceInitialHu, selfSweepBeforeOthersHu, smallTwoWithTwoFires, selfSmallTwoMustSao, externalTripletScoring, huBreakdownMatchesTotal, selfTripletStillSao, winningThreeTogether, winningGroupsStayPlaced, winningCardLandsInGroup, selfDrawGroupsPlaced, computerGroupsPlaced};
    })()`);
    assert.deepEqual(passRuleScenarios, {canEatAfterDownstreamDiscard:true, sortPreserves:true, realChiPass:true, chiBanSurvivesChange:true, changedHandCanHuOwnDiscard:true, opponentGuosao:true, selfGuosao:true, continuousFire:true, forceDiscardHu:true, forceSelfHu:true, forceInitialHu:true, selfSweepBeforeOthersHu:true, smallTwoWithTwoFires:true, selfSmallTwoMustSao:true, externalTripletScoring:true, huBreakdownMatchesTotal:true, selfTripletStillSao:true, winningThreeTogether:true, winningGroupsStayPlaced:true, winningCardLandsInGroup:true, selfDrawGroupsPlaced:true, computerGroupsPlaced:true});
    console.log('过牌与过扫界面场景通过', passRuleScenarios);
    const nextDealers = await evaluate(`(() => {
      document.getElementById('motion').value='off';
      const scenarios=[0,null,2,2,null,1,null], results=[];
      for (const winner of scenarios) {
        const g=window.zipaiTestGame, previousDealer=g.dealer;
        g.players.forEach((p,i)=>{p.hand=[];p.melds=[];p.discards=[];p.discardHistory=[];p.passedChi={};p.passedPeng={};p.closed=false;g.changed(i);});
        g.pending=null;g.drawn=null;g.last=null;g.lastDraw=null;g.result=null;g.logs=[];g.minimum=10;
        if(winner===null) {
          g.phase='draw';g.active=previousDealer;g.deck=[];g.draw();
        } else {
          const source=(winner+2)%3;
          g.players[winner].hand=[1,2];
          g.players[winner].melds=[[3,4,5],[6,7,8],[10,11,12],[13,14,15],[16,17,18],[9,9,9]].map((cards,i)=>({cards,type:i===5?'sao':'chi'}));
          g.players[source].hand=[0,18];g.phase='discard';g.active=source;g.deck = [0, 19];
          if(!g.discard(0) || g.offer()?.who!==winner || !g.respond('hu')) throw new Error('坐庄测试必须先实际胡牌');
        }
        if(g.phase!=='over' || g.result.winner!==winner) throw new Error('未正确完成坐庄测试本局');
        document.getElementById('sort-size').click();
        const expected=winner??previousDealer, label=Zipai.NAMES[expected]+'坐庄';
        const button=document.querySelector('#actions button');
        if(button?.textContent!=='下一局 · '+label) throw new Error('下一局应明确提示坐庄者');
        button.click();
        const next=window.zipaiTestGame;
        if(next===g || next.dealer!==expected || next.active!==expected || next.phase!=='discard' || document.getElementById('dealer-label').textContent!==label) throw new Error('胡牌者必须坐庄，流局必须保庄');
        if(!next.logs.some(log=>log.includes(Zipai.NAMES[expected]+'坐庄'))) throw new Error('开局日志应标明正确庄家');
        next.players.forEach((p,i)=>{if(Zipai.physicalSize(p)!==Zipai.waitingSize(p)+Number(i===expected)) throw new Error('新庄应多发一张牌');});
        if(next.players.some(p=>Object.keys(p.passedChi).length || Object.keys(p.passedPeng).length)) throw new Error('新一局应重置过牌记录');
        results.push(next.dealer);
      }
      return results;
    })()`);
    assert.deepEqual(nextDealers, [0,0,2,2,2,1,1], '应覆盖玩家坐庄、两家电脑坐庄、连庄和流局保庄');
    const automaticDrawChecks = await evaluate(`(async () => {
      const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
      const check=(condition,message)=>{if(!condition)throw new Error(message);};
      const speed=document.getElementById('speed');speed.add(new Option('自动出牌验证','200'));
      document.getElementById('motion').value='off';
      const refresh=()=>document.getElementById('sort-size').click();
      function setup(hand,card,blocked=false) {
        const g=window.zipaiTestGame;
        g.players.forEach((p,i)=>{p.hand=[];p.melds=[];p.discards=[];p.discardHistory=[];p.passedChi={};p.passedPeng={};p.closed=false;g.changed(i);});
        g.pending=null;g.drawn=null;g.last=null;g.lastDraw=null;g.result=null;g.logs=[];g.minimum=10;
        g.players[0].hand=hand.slice();if(blocked)g.players[0].passedChi[card]=0;
        g.active=0;g.phase='draw';g.deck = [0, card];g.draw();return g;
      }
      const waitFor=async(predicate,timeout=700)=>{const until=performance.now()+timeout;while(!predicate()&&performance.now()<until)await pause(10);check(predicate(),'摸牌未按时自动打出');};
      // 正常速度确实停留1.2～2.8秒，并实际通过计时器打出而非点击确认。
      let g=setup([0,3,6],19);speed.value='2000';
      const samples=[],originalTimeout=window.setTimeout;
      window.setTimeout=(handler,ms,...args)=>{samples.push(ms);return originalTimeout(handler,ms,...args);};
      try{refresh();}finally{window.setTimeout=originalTimeout;}
      check(samples.length===1&&samples[0]>=1200&&samples[0]<=2800,'自动打出应采用正常行动节奏');
      check(g.phase==='drawChoice'&&!!document.querySelector('#self-current .tile[data-value="19"]')&&!document.querySelector('#actions button'),'无选择摸牌只展示，不应再要求确认');
      await pause(80);check(g.players[0].discardHistory.length===0,'摸牌不能立即消失');
      await waitFor(()=>g.players[0].discardHistory.length===1,3100);
      check(g.players[0].hand.join()==='0,3,6'&&g.players[0].discardHistory[0].card===19&&g.players[0].discardHistory[0].source==='draw','自动出牌只打出该摸牌，原手牌及来源保持正确');
      // 禁吃和下火配不齐均没有选择；都应自动打出，并保留过牌记录。
      for(const blocked of [false,true]) {
        g=setup(blocked?[0,2,8]:[0,1,2],1,blocked);speed.value='200';refresh();
        check(g.drawChiOptions().length===0&&!g.selfWin(),'场景必须没有合法吃胡');
        await waitFor(()=>g.players[0].discardHistory.length===1);
        check(g.players[0].discardHistory[0].card===1&&g.players[0].hand.join()===(blocked?'0,2,8':'0,1,2'),'自动打出不能消耗原手牌');
        if(blocked)check(Object.hasOwn(g.players[0].passedChi,1),'自动处理不能解除本局禁吃');
      }
      // 有选择时不能代替玩家决定。
      g=setup([0,2,8],1);refresh();await pause(330);
      check(g.phase==='drawChoice'&&g.drawn.card===1&&!!document.querySelector('#actions button')&&Array.from(document.querySelectorAll('#actions button')).some(b=>b.textContent.startsWith('吃并下牌'))&&g.players[0].discardHistory.length===0,'可吃时须保留吃牌和拒收入口，不得超时打出');
      g=setup([1,2],0);g.players[0].melds=[[3,4,5],[6,7,8],[10,11,12],[13,14,15],[16,17,18],[9,9,9]].map((cards,i)=>({cards,type:i===5?'sao':'chi'}));
      // 重新经过draw，使胡牌从正常的回应流程产生。
      g.phase='draw';g.drawn=null;g.lastDraw=null;g.deck = [0, 0];g.draw();refresh();await pause(330);
      check(g.offer()?.type==='hu'&&Array.from(document.querySelectorAll('#actions button')).some(b=>b.textContent.startsWith('胡'))&&g.players[0].discardHistory.length===0,'合法可胡必须保留确认，不能自动打出');
      g=setup([1,1,8],19);g.drawn=null;g.phase='draw';g.active=2;g.deck = [0, 1];g.draw();refresh();await pause(330);
      check(g.offer()?.who===0&&g.offer()?.type==='peng'&&g.players[2].discardHistory.length===0,'别人摸出的碰牌响应不能被自动打出跳过');
      // 拖动暂停；结束后重新展示一段时间再打出。
      g=setup([0,3,6],19);refresh();
      const card=document.querySelector('#hand .hand-card');
      card.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:new DataTransfer()}));
      await pause(330);check(g.players[0].discardHistory.length===0,'拖动理牌期间不得自动出牌');
      card.dispatchEvent(new DragEvent('dragend',{bubbles:true}));
      await waitFor(()=>g.players[0].discardHistory.length===1);
      check(g.players[0].hand.join()==='0,3,6','拖动和自动打出应保留手牌');
      // 从正常速度切到快速验证节奏，旧计时应取消且只打出一次。
      g=setup([0,3,6],19);speed.value='2000';refresh();
      speed.value='200';speed.dispatchEvent(new Event('change'));
      await waitFor(()=>g.players[0].discardHistory.length===1);
      check(g.players[0].discardHistory.length===1,'切换速度后只能自动出一张');
      // 换局后旧计时不能再操作新局。
      const old=setup([0,3,6],19);old.dealer=0;refresh();const confirm=window.confirm;window.confirm=()=>true;
      document.getElementById('new-game').click();window.confirm=confirm;const next=window.zipaiTestGame;
      const initial=JSON.stringify({hand:next.players[0].hand,deck:next.deck,history:next.players[0].discardHistory});
      await pause(330);
      check(next!==old&&old.players[0].discardHistory.length===0&&JSON.stringify({hand:next.players[0].hand,deck:next.deck,history:next.players[0].discardHistory})===initial,'重新发牌必须取消旧局自动动作');
      return {normalDelay:samples[0],automaticDiscard:true,blockedChi:true,incompleteFire:true,chiWaits:true,huWaits:true,pengWaits:true,dragPauses:true,speedChange:true,newRoundCancels:true};
    })()`);
    assert.equal(automaticDrawChecks.automaticDiscard, true);
    console.log('摸牌停留后自动打出界面验证通过', automaticDrawChecks);
    const lastCardChecks = await evaluate(`(async () => {
      const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
      const check=(condition,message)=>{if(!condition)throw new Error(message);};
      document.getElementById('motion').value='off';document.getElementById('speed').value='200';
      const refresh=()=>document.getElementById('sort-size').click();
      function reset(from) {
        const g=window.zipaiTestGame;
        g.players.forEach((p,i)=>{p.hand=[];p.melds=[];p.discards=[];p.discardHistory=[];p.passedChi={};p.passedPeng={};p.closed=false;g.changed(i);});
        Object.assign(g,{active:from,phase:'draw',pending:null,drawn:null,last:null,lastDraw:null,result:null,logs:[],minimum:10});
        return g;
      }
      const fixed=()=>[[3,4,5],[6,7,8],[10,11,12],[13,14,15],[16,17,18],[9,9,9]].map((cards,i)=>({cards,type:i===5?'sao':'chi'}));
      let g;
      for(const from of [0,1,2]) {
        g=reset(from);g.dealer=2;
        g.players[from].hand=[3,4,5,14,15,16,19];
        g.players[from].melds=[{type:'kaiduo',cards:[10,10,10,10]},{type:'peng',cards:[18,18,18]},{type:'chi',cards:[6,7,8]},{type:'chi',cards:[8,9,9],fire:true}];
        const other=g.players[(from+1)%3];other.hand=[19,19];other.melds=fixed();
        check(Zipai.chiPlans(g.players[from].hand,15).length>0,'应复现截图可吃大陆的情形');
        check(!!Zipai.winningOnCard(other,19,10,'hand'),'吃后再打大拾存在放炮风险');
        const before=JSON.stringify(g.players);g.deck=[15];g.draw();refresh();
        const buttons=Array.from(document.querySelectorAll('#actions button'));
        check(g.phase==='over'&&g.result?.reason==='last-card'&&g.result.winner===null,'末张无人胡且无强制动作应直接流庄');
        check(buttons.length===1&&buttons[0].textContent==='下一局 · 电脑乙坐庄','流庄后只提供原庄下一局，不能再吃碰或打出');
        check(document.querySelector('#result h2').textContent==='本局流庄'&&document.getElementById('status').textContent.includes('流庄'),'界面必须明确显示流庄');
        check(document.getElementById('result').textContent.includes('不再吃碰')&&document.getElementById('result').textContent.includes('原庄家继续坐庄'),'结果须说明直接流庄及保庄');
        const root=from===0?document.querySelector('.self'):document.getElementById('player-'+from);
        check(!!root.querySelector('.player-current .tile[data-value="15"]')&&root.querySelector('.player-current').textContent.includes('最后一张 · 已流庄'),'末张牌留在摸牌者自家展示，不再显示等待操作');
        check(document.getElementById('deck-count').textContent==='0'&&JSON.stringify(g.players)===before,'直接流庄不改变各家手牌、组合或弃牌记录');
        check(document.getElementById('fireworks').hidden&&document.getElementById('win-celebration').hidden,'流庄不能播放胡牌庆祝');
      }
      const stopped=JSON.stringify(g.players);await pause(330);
      check(JSON.stringify(g.players)===stopped&&g.result.reason==='last-card','流庄后不得遗留自动出牌动作');
      document.querySelector('#actions button').click();
      check(window.zipaiTestGame.dealer===2,'直接流庄后下一局应保留原庄');
      g=reset(1);g.players[1].hand=[3,8];g.players[0].hand=[1,2];g.players[0].melds=fixed();
      g.deck=[0];g.draw();refresh();await pause(330);
      check(g.offer()?.who===0&&g.offer()?.type==='hu'&&g.result===null,'末张合法胡牌仍须保留确认，不能流庄');
      document.querySelector('#actions button.hu').click();check(g.result?.winner===0,'末张能胡时正常结算');
      g=reset(2);g.players[2].hand=[3,5,8];g.players[0].hand=[17];g.players[0].melds=[{type:'peng',cards:[4,4,4]}];
      g.deck=[4];g.draw();refresh();
      check(g.offer()?.who===0&&g.offer()?.type==='kaiduo'&&Array.from(document.querySelectorAll('#actions button')).some(b=>b.textContent.startsWith('明开舵')),'末张可开舵不能被流庄截断');
      document.querySelector('#actions button').click();check(g.players[0].melds[0].cards.length===4,'末张开舵应实际完成下牌');
      g=reset(0);g.players[0].hand=[19,19];g.players[0].melds=fixed();g.deck=[19];g.draw();refresh();
      check(g.phase==='discard'&&g.players[0].melds.at(-1).type==='sao'&&!!g.selfWin(),'末张先扫后仍可合法胡');
      document.querySelector('#actions button.hu').click();check(g.result?.winner===0,'末张先扫后成胡不能提前流庄');
      return {ordinaryLastCardDraw:true,allPlayers:true,noExtraDiscard:true,lastTileVisible:true,noFireworks:true,dealerRetained:true,lastCardHu:true,lastCardKaiduo:true,lastCardSaoHu:true};
    })()`);
    assert.equal(lastCardChecks.ordinaryLastCardDraw,true);
    console.log('末张直接流庄界面验证通过',lastCardChecks);
    const revealedPlayers = await evaluate(`(() => {
      document.getElementById('motion').value='off';
      const sorted=cards=>cards.slice().sort((a,b)=>a-b).join();
      const values=selector=>Array.from(document.querySelectorAll(selector)).map(el=>Number(el.dataset.value));
      const results=[];
      for(const winner of [0,1,2]) {
        const g=window.zipaiTestGame,source=(winner+2)%3;
        g.players.forEach((p,i)=>{p.hand=[3,8,12,17];p.melds=[{type:'sao',cards:[4,4,4]},{type:'saochuan',cards:[16,16,16,16]},{type:'sao',cards:[13,13,13],guosao:true,noHu:true}];p.discards=[];p.discardHistory=[];p.passedChi={};p.passedPeng={};p.closed=false;g.changed(i);});
        Object.assign(g,{active:source,phase:'discard',pending:null,drawn:null,last:null,lastDraw:null,result:null,logs:[],minimum:10});
        g.players[winner].hand=[1,2];
        g.players[winner].melds=[[3,4,5],[6,7,8],[10,11,12],[13,14,15],[16,17,18],[9,9,9]].map((cards,i)=>({cards,type:i===5?'sao':'chi'}));
        g.players[source].hand=[0];
        if(!g.discard(0)||g.offer()?.who!==winner||!g.respond('hu'))throw new Error('复盘场景须通过正常接炮胡结束');
        const before=JSON.stringify({players:g.players,result:g.result});
        document.getElementById('sort-size').click();
        if(document.querySelector('.table .hidden-tile'))throw new Error('胡牌后各家坎、扫、过扫和扫穿必须全部明示');
        for(const i of [0,1,2]) {
          const p=g.players[i],prefix=i===0?'.self':'#player-'+i;
          if(i===winner) {
            if(document.querySelectorAll(prefix+' .meld').length!==7)throw new Error('赢家仍须保留最终七组');
          } else if(i===0) {
            if(sorted(values('#hand .tile'))!==sorted(p.hand))throw new Error('电脑胡牌时本家剩余手牌也须可见');
          } else {
            const area=document.querySelector(prefix+' [data-revealed-hand="'+i+'"]');
            if(!area||sorted(values(prefix+' .revealed-hand .tile'))!==sorted(p.hand))throw new Error('未胡的电脑剩余手牌须在其自家准确展示');
            if(!p.hand.length&&!area.textContent.includes('无剩余手牌'))throw new Error('零手牌也应有明确提示');
          }
          const fixed=i===0?'#self-melds .tile':prefix+' .meld:not([data-winning-group]) .tile';
          if(sorted(values(fixed))!==sorted(p.melds.flatMap(m=>m.cards)))throw new Error('各家固定暗组必须完整翻开，不能丢牌或重复牌');
        }
        if(JSON.stringify({players:g.players,result:g.result})!==before)throw new Error('复盘公开只能改变显示，不得改变手牌或胡牌结算');
        if(document.documentElement.scrollWidth>window.innerWidth)throw new Error('复盘明牌在窄窗口不应横向溢出');
        document.querySelector('#actions button').click();
        if(document.querySelector('.revealed-hand'))throw new Error('新一局必须移除上局公开手牌');
        const next=window.zipaiTestGame;
        for(const i of [1,2])for(const m of document.querySelectorAll('#player-'+i+' .meld[data-meld="sao"],#player-'+i+' .meld[data-meld="saochuan"]'))if(m.querySelectorAll('.hidden-tile').length!==m.querySelectorAll('.tile').length)throw new Error('新局电脑暗组必须恢复隐藏');
        if(next.dealer!==winner)throw new Error('复盘后下一局仍由胡牌者坐庄');
        results.push(winner);
      }
      return results;
    })()`);
    assert.deepEqual(revealedPlayers,[0,1,2],'三家任意一家胡牌后都应在各自牌区完整公开并在下一局恢复隐藏');
    assert.deepEqual(external, [], '本地页面不应发起网络请求');
    assert.deepEqual(errors, [], '浏览器运行不应抛出异常');
    console.log(JSON.stringify({ passed: true, testSeed, initial, ordinaryDrawFaceUp:true, arrangedGroups: arranged.groups, nativeGroupDrag:true, nativeCardDrag:true, dragWhileWaiting:true, manualLayoutRetained:true, fireworks, localCelebration, celebrationScrollAndResize:true, rejectedDraws: drawnDiscards, manualRejects: rejected, automaticDrawChecks, lastCardChecks, revealedPlayers, exposedDrawChis: kept, fireGroups, passedRestriction: true, perPlayerDiscards: piles.count, claimedDiscardHistory: claimedDiscards, localCurrentCards: true, claimMotion, animationCleanup: true, reducedMotion: true, darkMeldVisibility: true, completedRound: true, nextDealers, narrowWindow: true, externalRequests: external.length, browserErrors: errors.length, screenshot: screenshot || null }, null, 2));
    await send('Browser.close').catch(() => {});
  } finally {
    clearTimeout(timeout);
    if (socket) socket.close();
    child.kill();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
