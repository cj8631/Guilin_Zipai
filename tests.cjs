'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Game, counts, chiOptions, chiPlans, winningHand, winningOnCard, quadUpgrade, meldHu, chooseDiscard, arrangeHand, waitingSize, physicalSize } = require('./game.js');
const meld = (cards, type = 'chi') => ({ cards, type });
// 普通摸牌场景保留一张备用底牌；海底边界测试单独只留最后一张。
function rng(seed) {
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
}
function checkConservation(game) {
  const cards = game.deck.slice();
  if (game.drawn) cards.push(game.drawn.card);
  for (const p of game.players) cards.push(...p.hand, ...p.discards, ...p.melds.flatMap(m => m.cards));
  assert.equal(cards.length, 80, '全桌应一直为80张');
  assert.deepEqual(counts(cards), Array(20).fill(4), '每种牌应一直为4张');
  for (let i = 0; i < 3; i++) {
    const p = game.players[i];
    const expected = waitingSize(p) + Number(p.closed || (game.phase === 'discard' && i === game.active) || (game.phase === 'over' && game.result.winner === i));
    assert.equal(physicalSize(p), expected, '手牌与三张/四张组合的总张数');
  }
}
test('发牌：80张牌守恒，各家坐庄，庄21闲20底19', () => {
  for (let dealer = 0; dealer < 3; dealer++) {
    const g = new Game({ random: rng(40 + dealer), dealer });
    assert.ok(g.deck.length <= 19);
    assert.equal(g.active, dealer);
    checkConservation(g);
  }
});
test('吃牌支持顺子、二七十、绞牌，不跨大小组成普通顺子', () => {
  assert.ok(chiOptions([0, 2], 1).some(g => g.join() === '0,1,2'));
  assert.ok(chiOptions([6, 9], 1).some(g => g.join() === '1,6,9'));
  assert.ok(chiOptions([0, 10], 0).some(g => g.join() === '0,0,10'));
  assert.ok(chiOptions([10, 10], 0).some(g => g.join() === '0,10,10'));
  assert.equal(chiOptions([0, 12], 1).length, 0);
  assert.equal(chiOptions([0], 1).length, 0, '缺牌不能吃');
});
test('碰、扫、红组的胡数符合本版说明', () => {
  assert.equal(meldHu(meld([4, 4, 4], 'peng')), 1);
  assert.equal(meldHu(meld([14, 14, 14], 'peng')), 3);
  assert.equal(meldHu(meld([4, 4, 4], 'sao')), 3);
  assert.equal(meldHu(meld([14, 14, 14], 'sao')), 6);
  assert.equal(meldHu(meld([0, 1, 2])), 3);
  assert.equal(meldHu(meld([11, 16, 19])), 6);
  assert.equal(meldHu(meld([2, 3, 4])), 0);
  assert.equal(meldHu(meld([0, 10, 10])), 0);
});
test('胡牌完整分组、起胡门槛与最高胡数选择', () => {
  const cards = [0, 1, 2, 1, 6, 9, 10, 11, 12, 11, 16, 19, 3, 3, 3, 14, 14, 14, 5, 6, 7];
  const result = winningHand(cards, [], 10);
  assert.equal(result.hu, 27);
  assert.equal(result.groups.length, 7);
  assert.equal(winningHand(cards, [], 28), null);
  assert.equal(winningHand(cards.slice(1), [], 0), null);
  const fixed = [meld([2, 3, 4]), meld([5, 6, 7]), meld([12, 13, 14]), meld([15, 16, 17]), meld([7, 8, 9])];
  // 两组绞牌也是合法分组，但两组暗刻能取到9胡。
  assert.equal(winningHand([0, 0, 0, 10, 10, 10], fixed, 0).hu, 9);
  assert.equal(winningHand([0, 0, 0, 10, 10, 11], fixed, 0), null);
});
const sixGroups = () => [meld([3, 4, 5]), meld([6, 7, 8]), meld([10, 11, 12]), meld([13, 14, 15]), meld([16, 17, 18]), meld([9, 9, 9], 'sao')];
const screenshotNineHuHand = () => [0,1,2,3,4,5,7,8,9,14,15,16,19,19,12,2,12];
test('截图大拾接炮只有9胡：小123三胡、大壹碰三胡、大拾碰三胡，10胡门槛不能胡', () => {
  const p = { hand:screenshotNineHuHand(), melds:[meld([10,10,10], 'peng')] };
  const before = JSON.stringify(p);
  for (const source of ['hand','draw']) {
    const win = winningOnCard(p,19,0,source);
    assert.equal(win.hu,9);
    assert.equal(winningOnCard(p,19,10,source),null);
    assert.equal(win.groupMelds.find(m=>m.cards.join()==='19,19,19').type,'peng');
    assert.equal([...p.melds,...win.groupMelds].reduce((n,m)=>n+meldHu(m),0),9);
  }
  assert.equal(JSON.stringify(p),before,'试算不得把来牌加入手牌或改变原组合');
  const g = scenario();
  Object.assign(g.players[0],p);
  g.players[2].hand=[19,18]; g.active=2; g.discard(19);
  assert.equal(g.offer().type,'peng','胡数不足只能提示合法的碰，不能弹出强制胡');
  assert.equal(g.respond('hu'),false);
});
test('别人第三张成刻按碰计胡，自摸第三张先扫再胡按扫计胡，大小字及来牌来源均区分', () => {
  const fixed = [[0,1,2],[3,4,5],[6,7,8],[10,11,12],[13,14,15],[16,17,18]].map(cards=>meld(cards));
  const base = fixed.reduce((n,m)=>n+meldHu(m),0);
  for (const card of [9,19]) {
    const p = {hand:[card,card], melds:fixed};
    for (const source of ['hand','draw']) {
      const win=winningOnCard(p,card,0,source);
      assert.equal(win.hu,base+(card<10?1:3));
      assert.equal(win.groupMelds[0].type,'peng');
    }
    const g=scenario(); g.minimum=0;
    g.players[0].hand=p.hand.slice(); g.players[0].melds=fixed.map(m=>meld(m.cards.slice()));
    g.phase='draw'; g.deck = [0, card]; g.draw();
    assert.equal(g.players[0].melds.length,7,'确认胡前必须先完成扫');
    assert.equal(g.offer(),null);
    assert.equal(g.selfWin().hu,base+(card<10?3:6));
    assert.equal(g.hu(),true);
    assert.equal(g.players[0].melds.at(-1).type,'sao');
  }
});
test('一二三、二七十在手中、吃下、自摸或接牌胡时计分一致，小字3胡大字6胡', () => {
  const fixed=[[3,4,5],[6,7,8],[0,0,10],[13,14,15],[16,17,18],[9,19,19]].map(cards=>meld(cards));
  for (const cards of [[0,1,2],[1,6,9],[10,11,12],[11,16,19]]) {
    const expected=cards[0]<10?3:6;
    assert.equal(winningHand(cards,fixed,0).hu,expected);
    assert.equal(winningHand([], [...fixed,meld(cards)],0).hu,expected);
    for (const source of ['hand','draw']) {
      const win=winningOnCard({hand:cards.slice(1),melds:fixed},cards[0],0,source);
      assert.equal(win.hu,expected);
    }
    assert.equal(winningOnCard({hand:cards.slice(1),melds:fixed},cards[0],0,'draw',true).hu,expected);
  }
});
test('来牌可入顺子时保留手上暗刻的正确胡数，不能把所有同牌刻子一律算碰', () => {
  for (const card of [7,17]) {
    const p={hand:[card,card,card,card-2,card-1],melds:fiveScoringGroups()};
    const win=winningOnCard(p,card,0,'draw');
    const base=p.melds.reduce((n,m)=>n+meldHu(m),0);
    assert.equal(win.hu,base+(card<10?3:6));
    assert.ok(win.groupMelds.some(m=>m.type==='sao'&&m.cards[0]===card));
    assert.ok(win.groupMelds.some(m=>m.type==='chi'&&m.leadCard===card));
    assert.equal(win.breakSao,true);
  }
});
test('来牌作将时四张配对和多副四张的胡数保持正确，不得再重复配将', () => {
  for (const twoQuads of [false,true]) {
    const fixed=[meld([4,4,4,4],'saochuan'),...(twoQuads?[meld([14,14,14,14],'saochuan')]:[]),...fiveScoringGroups().slice(0,twoQuads?4:5)];
    const win=winningOnCard({hand:[18],melds:fixed},18,0,'hand');
    assert.deepEqual(win.groups,[[18,18]]);
    assert.equal(win.groupMelds[0].type,'jiang');
    assert.equal(win.hu,fixed.reduce((n,m)=>n+meldHu(m),0));
  }
});
test('胡牌优先于碰牌，即使可碰者更靠近出牌者', () => {
  const g = new Game({ minimum: 0, random: rng(1) });
  g.players[0].hand = [0, 4];
  g.players[1].hand = [0, 0, 8, 18, 19];
  g.players[1].melds = [];
  g.players[2].hand = [1, 2];
  g.players[2].melds = sixGroups();
  g.discard(0);
  assert.equal(g.offer().type, 'hu');
  assert.equal(g.offer().who, 2);
  g.respond('hu');
  assert.equal(g.phase, 'over');
  assert.equal(g.result.winner, 2);
  assert.equal(g.players[0].discards.length, 0);
});
test('碰牌优先于下家吃牌，且过碰后仍可由下家吃', () => {
  const g = new Game({ random: rng(2) });
  g.players.forEach(p => { p.hand = []; p.melds = []; p.discards = []; });
  g.players[0].hand = [1, 18];
  g.players[1].hand = [0, 2, 7, 8, 14];
  g.players[2].hand = [1, 1, 9, 15, 17];
  g.discard(1);
  assert.equal(g.offer().type, 'peng');
  assert.equal(g.offer().who, 2);
  g.respond('pass');
  assert.equal(g.offer().type, 'chi');
  assert.equal(g.offer().who, 1);
  const option = g.offer().options.findIndex(a => a.groups[0].join() === '0,1,2');
  assert.equal(g.respond('chi', option), true);
  assert.equal(g.active, 1);
  assert.equal(g.phase, 'discard');
  assert.deepEqual(g.players[1].melds[0].cards, [0, 1, 2]);
  assert.equal(g.players[0].discards.length, 0);
});
test('只允许下家吃，错误动作和非法出牌不改变状态', () => {
  const g = new Game({ random: rng(3) });
  g.players.forEach(p => { p.hand = []; p.melds = []; p.discards = []; });
  g.players[0].hand = [1, 4];
  g.players[1].hand = [10, 14, 19];
  g.players[2].hand = [0, 2, 17];
  assert.equal(g.discard(8), false);
  assert.equal(g.discard(1), true);
  assert.equal(g.phase, 'draw');
  assert.equal(g.active, 1);
  assert.equal(g.respond('peng'), false);
});
test('摸牌凑齐三张自动扫，电脑摸牌日志不泄露牌面', () => {
  const g = new Game({ random: rng(4) });
  g.active = 1;
  g.phase = 'draw';
  g.players[1].hand = [4, 4, ...Array.from({ length: 20 }, (_, i) => i).filter(c => c !== 4).slice(0, 18)];
  g.players[1].melds = [];
  g.deck = [0, 4];
  g.draw();
  assert.deepEqual(g.players[1].melds[0], meld([4, 4, 4], 'sao'));
  assert.ok(!g.logs.join('').includes('小5'));
  assert.equal(g.phase, 'discard');
});
test('最后两张不能吃碰；最后三张仍须暗起下牌，胡数不足时封手并交给下家', () => {
  const g = new Game({ minimum: 15, random: rng(5) });
  g.players.forEach(p => { p.hand = []; p.melds = []; p.discards = []; });
  g.players[0].hand = [1, 4];
  g.players[1].hand = [0, 2];
  g.discard(1);
  assert.equal(g.phase, 'draw');
  g.active = 1;
  g.phase = 'draw';
  g.players[1].hand = [4, 4];
  g.players[1].melds = sixGroups().map(m => ({ ...m, type: 'chi' }));
  g.deck = [0, 4];
  g.draw();
  assert.equal(g.players[1].hand.length, 0);
  assert.equal(g.players[1].melds.at(-1).type, 'sao');
  assert.equal(g.players[1].closed, true);
  assert.equal(g.phase, 'draw');
  assert.equal(g.active, 2);
  assert.equal(g.selfWin(), null);
  assert.equal(g.discard(4), false);
  g.players[0].closed = true;
  g.players[2].closed = true;
  g.nextDraw(2);
  assert.equal(g.phase, 'over');
  assert.equal(g.result.reason, 'closed');
});
test('手牌打出即使底牌已空仍可响应，不能按普通海底摸牌提前截断', () => {
  const g = new Game({ random: rng(6) });
  g.players.forEach(p => { p.hand = []; p.melds = []; p.discards = []; });
  g.players[0].hand = [1, 4];
  g.players[1].hand = [0, 2, 7];
  g.deck = [];
  g.discard(1);
  assert.equal(g.phase, 'claim');
  g.respond('pass');
  assert.equal(g.phase, 'draw');
  g.draw();
  assert.equal(g.phase, 'over');
  assert.equal(g.result.winner, null);
});

function lastCardChiRisk() {
  const g=scenario();
  g.players[0].hand=[3,4,5,14,15,16,19];
  g.players[0].melds=[meld([10,10,10,10],'kaiduo'),meld([18,18,18],'peng'),meld([6,7,8]),{...meld([8,9,9]),fire:true}];
  g.players[1].hand=[19,19];g.players[1].melds=sixGroups();
  g.phase='draw';g.deck=[15];return g;
}

test('截图海底大陆可吃但无人胡且无强制动作时直接流庄，不吃不出以免放炮', () => {
  const g=lastCardChiRisk(),before=JSON.stringify(g.players),turn=g.turn;
  assert.ok(chiPlans(g.players[0].hand,15).length,'大6可以吃成小6大6大6');
  assert.ok(winningOnCard(g.players[1],19,10,'hand'),'另打手中大拾会放炮');
  g.draw();
  assert.equal(g.phase,'over');assert.deepEqual(g.result,{winner:null,reason:'last-card'});
  assert.equal(g.pending,null);assert.equal(g.drawn.card,15);assert.equal(g.drawn.public,true);
  assert.equal(JSON.stringify(g.players),before,'手牌、已下牌、过牌记录和弃牌历史均不得改变');
  assert.equal(g.turn,turn);assert.deepEqual(g.drawChiOptions(),[]);
  for(const action of [()=>g.keepDraw(),()=>g.rejectDraw(),()=>g.discard(19),()=>g.respond('chi'),()=>g.hu(),()=>g.stepBot()])assert.equal(action(),false);
  const normal=lastCardChiRisk();normal.deck=[0,15];normal.draw();
  assert.equal(normal.phase,'drawChoice');assert.equal(normal.keepDraw(),true);assert.equal(normal.discard(19),true);
  assert.equal(normal.offer().type,'hu');assert.equal(normal.offer().who,1,'还有底牌时仍正常吃后出牌并回应胡牌');
});

test('普通海底无人胡时，三家摸牌、大小字、可吃或可碰均直接流庄，不记过吃过碰', () => {
  for(const from of [0,1,2])for(const card of [7,17])for(const chi of [false,true]) {
    const g=scenario();g.players[from].hand=chi?[card-2,card-1,0]:[0,3,6];
    const next=(from+1)%3;g.players[next].hand=[card,card,2];
    const before=JSON.stringify(g.players);g.active=from;g.phase='draw';g.deck=[card];
    g.draw();assert.equal(g.result.reason,'last-card');assert.equal(g.result.winner,null);
    assert.equal(g.offer(),null);assert.equal(JSON.stringify(g.players),before);
    assert.equal(g.drawn.card,card);assert.equal(g.drawn.player,from);
  }
});

test('海底合法胡牌正常确认：三家自摸或接别人末张都不能被提前流庄吞掉', () => {
  for(const from of [0,1,2])for(const winner of [0,1,2]) {
    const g=scenario();g.players[from].hand=[3,8];
    g.players[winner].hand=[1,2];g.players[winner].melds=sixGroups();
    g.active=from;g.phase='draw';g.deck=[0];g.draw();
    assert.equal(g.result,null);assert.equal(g.offer().type,'hu');assert.equal(g.offer().who,winner);
    assert.equal(g.respond('pass'),false);assert.equal(g.respond('hu'),true);
    assert.equal(g.result.winner,winner);assert.equal(g.result.how,from===winner?'自摸':'摸牌胡');
  }
});

test('海底仍处理扫、过扫、扫穿和本家开舵，不按普通末张直接流庄', () => {
  const zero=()=>[[2,3,4],[3,4,5],[10,10,0],[13,14,15],[16,17,18],[0,10,10]].map(cards=>meld(cards));
  for(const from of [0,1,2])for(const kind of ['sao','guosao','saochuan','handQuad','kaiduo']) {
    const g=scenario(),p=g.players[from];
    if(['sao','guosao'].includes(kind)) {
      p.hand=[7,7];p.melds=zero();if(kind==='guosao')g.passOpportunity(from,7,'peng');
    } else {
      p.hand=kind==='handQuad'?[7,7,7,13,13]:[13,13];
      p.melds=[...zero().slice(0,5),...(kind==='handQuad'?[]:[meld([7,7,7],kind==='kaiduo'?'peng':'sao')])];
    }
    g.active=from;g.phase='draw';g.deck=[7];g.draw();
    assert.equal(g.result,null);assert.equal(g.drawn,null);
    const m=p.melds.at(-1);assert.equal(m.type,['sao','guosao'].includes(kind)?'sao':kind==='kaiduo'?'kaiduo':'saochuan');
    assert.equal(m.cards.length,['sao','guosao'].includes(kind)?3:4);
    assert.equal(!!m.guosao,kind==='guosao');
  }
});

test('海底仍优先让别人明开舵，不能直接流庄，也不把摸牌记成弃牌', () => {
  for(const type of ['sao','peng']) {
    const g=scenario();g.players[0].hand=[3,5,8];g.players[1].hand=[17];g.players[1].melds=[meld([4,4,4],type)];
    g.phase='draw';g.deck=[4];g.draw();assert.equal(g.offer().type,'kaiduo');assert.equal(g.offer().who,1);
    assert.equal(g.respond('pass'),false);assert.equal(g.respond('kaiduo'),true);
    assert.equal(g.players[1].melds[0].type,'kaiduo');assert.equal(g.players[1].melds[0].cards.length,4);
    assert.equal(g.players[0].discardHistory.length,0);assert.equal(g.result,null);
  }
});
test('180局自动对战：每步牌数守恒、无死循环，三个起胡设置均能结束', () => {
  let wins = 0, lastCardDraws = 0;
  for (let seed = 1; seed <= 180; seed++) {
    const g = new Game({ random: rng(seed), dealer: seed % 3, minimum: [0, 10, 15][seed % 3] });
    for (let steps = 0; g.phase !== 'over'; steps++) {
      assert.ok(steps < 500, '牌局不应卡住，种子：' + seed);
      checkConservation(g);
      const offer = g.offer();
      if (offer?.who === 0) g.respond(offer.type, 0);
      else if (offer || g.active !== 0) assert.equal(g.stepBot(), true);
      else if (g.phase === 'draw') g.draw();
      else if (g.selfWin()) g.hu();
      else if (g.phase === 'drawChoice') {
        if (!g.drawChiOptions().length || seed % 3 === 0) g.rejectDraw();
        else g.keepDraw();
      }
      else assert.equal(g.discard(chooseDiscard(g.players[0].hand)), true);
    }
    checkConservation(g);
    if (g.result.reason === 'last-card') {
      lastCardDraws++;
      assert.equal(g.deck.length,0);assert.ok(g.drawn);assert.equal(g.pending,null);
    }
    if (g.result.winner !== null) {
      wins++;
      assert.ok(g.result.hu >= g.minimum);
      const p = g.players[g.result.winner];
      assert.equal(p.melds.length + g.result.groups.length, 7);
      assert.equal([...p.melds, ...g.result.groupMelds].reduce((n,m) => n + meldHu(m), 0), g.result.hu, '显示的每组类型与胡数之和必须等于总胡数');
    }
  }
  assert.ok(wins > 0, '应覆盖胡牌结束路径');
  assert.ok(lastCardDraws > 0, '应覆盖海底直接流庄且80张牌守恒');
});
test('起手四张全部扫穿，多副四张补齐且有配将的胡牌分组', () => {
  let found = false;
  for (let seed = 1; seed <= 2000; seed++) {
    const g = new Game({ random: rng(seed) });
    checkConservation(g);
    for (const p of g.players) {
      assert.ok(counts(p.hand).every(n => n < 4), '手牌中不能遗留未扫的四张');
      for (const m of p.melds) if (m.type === 'saochuan') assert.equal(m.cards.length, 4);
      if (p.melds.filter(m => m.cards.length === 4).length > 1) found = true;
    }
    if (found && seed > 100) break;
  }
  assert.ok(found, '覆盖起手多副四张');
  const five = [meld([0, 1, 2]), meld([1, 6, 9]), meld([10, 11, 12]), meld([11, 16, 19]), meld([4, 5, 6])];
  const first = meld([3, 3, 3, 3], 'saochuan');
  const win = winningHand([14, 14], [first, ...five], 10);
  assert.ok(win);
  assert.deepEqual(win.groups, [[14, 14]]);
  assert.equal(win.hu, 27);
  assert.equal(winningHand([14, 14, 14], [first, ...five], 0), null, '有四张必须配将');
  const second = meld([17, 17, 17, 17], 'saochuan');
  assert.ok(winningHand([14, 14], [first, second, ...five.slice(0, 4)], 10));
});
test('首副四张后正常出牌，第二副四张后不出不摸、直接交给下家', () => {
  for (const type of ['sao', 'peng']) {
    const g = new Game({ random: rng(7) });
    g.active = 0; g.phase = 'draw';
    g.players[0].hand = [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
    g.players[0].melds = [meld([4, 4, 4], type)];
    g.deck = [0, 4];
    g.draw();
    assert.equal(g.players[0].melds[0].type, type === 'sao' ? 'saochuan' : 'kaiduo');
    assert.equal(g.players[0].melds[0].cards.length, 4);
    assert.equal(g.phase, 'discard');
  }
  const g = new Game({ random: rng(8) });
  g.active = 0; g.phase = 'draw';
  g.players[0].hand = [0, 1, 2, 5, 6, 7, 10, 11, 12, 13, 14, 15, 16];
  g.players[0].melds = [meld([3, 3, 3, 3], 'saochuan'), meld([4, 4, 4], 'sao')];
  g.deck = [19, 4];
  g.draw();
  assert.equal(g.phase, 'draw');
  assert.equal(g.active, 1, '第二副四张应交给下家摸，而非本家续摸');
  assert.equal(physicalSize(g.players[0]), 21);
  assert.deepEqual(g.deck, [19], '本家不能额外摸掉下一张底牌');
  assert.equal(g.players[0].discards.length, 0, '本家不能再出牌');
  assert.equal(g.drawn, null);
});

// 构造真实80张牌的发牌顺序；通过洗牌随机数控制，不给生产引擎增加测试入口。
function openingDeal(who, dealer, hand, supplements) {
  const remaining=Array(20).fill(4), hands=[[],[],[]];
  hands[who]=hand.slice();
  for(const c of [...hand,...supplements]) assert.ok(--remaining[c]>=0);
  const others=[0,1,2].filter(i=>i!==who);
  for(let n=0;n<20;n++) for(const i of others) {
    const c=remaining.findIndex((count,c)=>count>0 && counts(hands[i])[c]<2);
    assert.ok(c>=0);remaining[c]--;hands[i].push(c);
  }
  if(dealer!==who) {
    const c=remaining.findIndex((count,c)=>count>0 && counts(hands[dealer])[c]<2);
    assert.ok(c>=0);remaining[c]--;hands[dealer].push(c);
  }
  const order=[];
  for(let n=0;n<20;n++) for(let offset=0;offset<3;offset++) order.push(hands[(dealer+offset)%3][n]);
  order.push(hands[dealer][20]);
  const rest=remaining.flatMap((count,c)=>Array(count).fill(c));
  const target=[...rest,...supplements.slice().reverse(),...order.reverse()];
  assert.equal(target.length,80);
  const current=Array.from({length:20},(_,c)=>Array(4).fill(c)).flat(), values=[];
  for(let i=79;i>0;i--) {
    const j=current.indexOf(target[i]);assert.ok(j>=0&&j<=i);
    [current[i],current[j]]=[current[j],current[i]];values.push((j+0.5)/(i+1));
  }
  return new Game({dealer,random:()=>values.shift()});
}

test('官网起手两扫穿补一张：庄闲三家均补齐，补牌再扫穿继续补，80张守恒', () => {
  for(const who of [0,1,2]) for(const dealer of [0,1,2]) {
    const hand=[0,0,0,0,10,10,10,10,1,2,3,4,5,6,7,8,11,12,13,14,...(who===dealer?[15]:[])];
    const g=openingDeal(who,dealer,hand,[9]);
    assert.equal(quadCountForTest(g.players[who]),2);assert.equal(g.deck.length,18);
    assert.ok(g.players[who].hand.includes(9));checkConservation(g);
  }
  const hand=[0,0,0,0,10,10,10,10,9,9,9,1,2,3,4,5,6,7,11,12,13];
  const g=openingDeal(0,0,hand,[9,14]);
  assert.equal(quadCountForTest(g.players[0]),3);assert.equal(g.deck.length,17);
  assert.ok(g.players[0].hand.includes(14));checkConservation(g);
});

function quadCountForTest(player) { return player.melds.filter(m=>m.cards.length===4).length; }

test('采用八一规则不混入跑胡子三提五坎直接天胡，非完整牌型不能跳过七组要求', () => {
  for(const who of [0,1,2]) {
    const three=[0,0,0,0,10,10,10,10,19,19,19,19,1,2,3,4,5,6,7,8,9];
    const five=[0,0,0,4,4,4,8,8,8,12,12,12,16,16,16,1,2,5,9,18,19];
    for(const [hand,supplements] of [[three,[14,15]],[five,[]]]) {
      const g=openingDeal(who,who,hand,supplements);
      assert.equal(g.result,null);assert.equal(g.selfWin(),null);assert.equal(g.hu(),false);checkConservation(g);
    }
  }
});

test('官网过碰不算胡息：手牌变化后仍可胡，但过碰刻子为0且不能虚凑10胡', () => {
  const fixed=[[0,1,2],[3,4,5],[6,7,8],[10,11,12],[13,14,15],[16,17,18]].map(cards=>meld(cards));
  for(const card of [9,19]) for(const source of ['hand','draw']) {
    const p={hand:[card,card],melds:fixed,passedPeng:{[card]:0},revision:8};
    const win=winningOnCard(p,card,0,source);
    assert.equal(win.hu,9);assert.equal(win.groupMelds[0].noHu,true);assert.equal(meldHu(win.groupMelds[0]),0);
    assert.equal(winningOnCard(p,card,10,source),null);
    delete p.passedPeng[card];assert.equal(winningOnCard(p,card,10,source).hu,card<10?10:12);
  }
});

test('开舵胡的试算必须保留其他过扫组的0胡标记，不能恢复已放弃的胡息', () => {
  for(const type of ['peng','sao']) for(const selfDraw of [false,true]) {
    const p={hand:[13,13],melds:[...fiveScoringGroups().slice(0,4),{type:'sao',cards:[9,9,9],guosao:true,noHu:true},meld([7,7,7],type)]};
    const before=JSON.stringify(p);
    if(selfDraw&&type==='sao') {
      const g=scenario();Object.assign(g.players[0],p);g.phase='draw';g.deck = [0, 7];g.draw();
      assert.equal(g.selfWin().hu,27);assert.equal(g.hu(),true);assert.equal(g.result.hu,27);
    } else {
      const win=winningOnCard(p,7,10,'draw',selfDraw);
      assert.equal(win.hu,24);assert.equal(winningOnCard(p,7,25,'draw',selfDraw),null);
      assert.equal(JSON.stringify(p),before,'试算不改变实际下牌');
    }
  }
});
test('他人打出第四张开舵不可过，四张计胡正确', () => {
  const g = new Game({ random: rng(9) });
  g.players.forEach(p => { p.hand = []; p.melds = []; p.discards = []; });
  g.players[0].hand = [4, 18];
  g.players[1].hand = [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  g.players[1].melds = [meld([4, 4, 4], 'sao')];
  g.discard(4);
  assert.equal(g.offer().type, 'kaiduo');
  assert.equal(g.respond('pass'), false);
  assert.equal(g.respond('kaiduo'), true);
  assert.equal(g.active, 1);
  assert.equal(g.phase, 'discard');
  assert.equal(meldHu(g.players[1].melds[0]), 6);
  assert.equal(meldHu(meld([14, 14, 14, 14], 'kaiduo')), 9);
  assert.equal(meldHu(meld([14, 14, 14, 14], 'saochuan')), 12);
});
test('不能把摸牌自由收作散牌；不能吃时只能胡或直接打出', () => {
  const g = scenario();
  g.active = 0; g.phase = 'draw';
  const original = [0, 2, 5, 8, 12];
  g.players[0].hand = original.slice(); g.players[0].melds = [];
  g.deck = [0, 17];
  g.draw();
  assert.equal(g.phase, 'drawChoice');
  assert.deepEqual(g.players[0].hand, original);
  assert.equal(g.discard(0), false, '摸牌未成组下牌前不能换出旧牌');
  assert.deepEqual(g.drawChiOptions(), []);
  assert.equal(g.keepDraw(), false, '不能吃的摸牌不允许收下');
  assert.deepEqual(g.players[0].hand, original);
  g.rejectDraw();
  assert.deepEqual(g.players[0].hand, original);
  assert.equal(g.last.card, 17);
  assert.equal(g.drawn, null);
  g.phase = 'draw'; g.active = 0; g.deck = [0, 1];
  g.draw();
  const index = g.drawChiOptions().findIndex(plan => plan.groups[0].join() === '0,1,2');
  assert.equal(g.keepDraw(index), true);
  assert.deepEqual(g.players[0].melds[0], { type: 'chi', cards: [0, 1, 2], leadCard: 1, source: 'draw' });
  assert.deepEqual(g.players[0].hand, [5, 8, 12]);
  assert.equal(g.discard(0), false, '已经明示下牌的牌不能重新打出');
  assert.equal(g.discard(5), true);
});
test('自摸吃牌可选择绞牌或二七十，三张均移入明示组合且非法索引不改变状态', () => {
  const g = scenario();
  g.active = 0; g.phase = 'draw';
  g.players[0].hand = [0, 10, 6, 9, 17]; g.players[0].melds = [];
  g.deck = [0, 0];
  g.draw();
  const before = g.players[0].hand.slice();
  assert.equal(g.keepDraw(999), false);
  assert.deepEqual(g.players[0].hand, before);
  const option = g.drawChiOptions().findIndex(plan => plan.groups[0].join() === '0,0,10');
  assert.equal(g.keepDraw(option), true);
  assert.deepEqual(g.players[0].hand, [6, 9, 17]);
  assert.deepEqual(g.players[0].melds[0].cards, [0, 0, 10]);
  g.phase = 'draw'; g.deck = [0, 1];
  g.draw();
  assert.equal(g.keepDraw(), true);
  assert.deepEqual(g.players[0].melds[1].cards, [1, 6, 9]);
  assert.deepEqual(g.players[0].hand, [17]);
});
test('理牌保持每张牌且不修改手牌，能归拢对子、二七十和绞牌', () => {
  const hand = [1, 6, 9, 3, 3, 0, 10, 10];
  const before = hand.slice();
  const groups = arrangeHand(hand);
  assert.deepEqual(hand, before);
  assert.deepEqual(counts(groups.flatMap(g => g.cards)), counts(hand));
  assert.ok(groups.some(g => g.kind === '二七十'));
  assert.ok(groups.some(g => g.kind === '对子' && g.cards[0] === 3));
  assert.ok(groups.some(g => g.kind === '绞牌'));
});
test('接到第四张可以直接以开舵后的胡数带将胡牌', () => {
  const g = new Game({ random: rng(11) });
  g.players.forEach(p => { p.hand = []; p.melds = []; p.discards = []; });
  g.players[0].hand = [3, 18];
  g.players[1].hand = [0, 1, 2, 1, 6, 9, 10, 11, 12, 11, 16, 19, 4, 5, 6, 14, 14];
  g.players[1].melds = [meld([3, 3, 3], 'sao')];
  g.discard(3);
  assert.equal(g.offer().type, 'hu');
  assert.equal(g.offer().win.hu, 24);
  g.respond('hu');
  assert.equal(g.result.winner, 1);
  assert.equal(g.players[1].melds[0].type, 'kaiduo');
  assert.equal(g.players[1].melds[0].cards.length, 4);
  assert.ok(g.result.groups.some(cards => cards.length === 2));
});
function scenario() {
  const g = new Game({ random: rng(50) });
  g.players.forEach(p => { p.hand = []; p.melds = []; p.discards = []; p.discardHistory = []; p.closed = false; p.passedChi = {}; p.passedPeng = {}; p.revision = 0; });
  g.phase = 'discard'; g.active = 0; g.pending = null; g.drawn = null;
  return g;
}
function drawWithTenChiAndPeng(from = 2) {
  const g = scenario(), who = (from + 1) % 3;
  g.players[from].hand = [9, 19, 5]; // 自摸大拾可用小10、大拾吃成绞牌。
  g.players[who].hand = [19, 19, 2, 3];
  g.active = from; g.phase = 'draw'; g.deck = [0, 19];
  return g;
}
const twoFireHand = () => [0, 1, 1, 2, 2, 3, 5, 6, 9, 10, 11, 11, 15, 15, 16, 18];
function twoFireClaim(from = 2) {
  const g = scenario();
  g.players[0].hand = twoFireHand();
  g.players[0].melds = [meld([19, 19, 19, 19], 'kaiduo')];
  g.players[from].hand = [1, 8]; g.active = from; g.discard(1);
  return g;
}
test('上家小2可直接选吃234并下火123和2710，不必先过碰，完整方案一次下牌', () => {
  const g = twoFireClaim();
  assert.equal(g.offer().who, 0);
  assert.equal(g.offer().type, 'peng');
  const options = g.claimChiOptions();
  const option = options.findIndex(p => JSON.stringify(p.groups) === '[[1,2,3],[0,1,2],[1,6,9]]');
  assert.ok(option >= 0, '必须包含截图指定的一吃两下火方案');
  const before = JSON.stringify(g);
  assert.equal(g.respond('chi', -1), false);
  assert.equal(g.respond('chi', options.length), false);
  assert.equal(JSON.stringify(g), before, '非法选项不能暗中过碰或改变手牌');
  assert.equal(g.respond('chi', option), true);
  assert.equal(g.active, 0);
  assert.equal(g.phase, 'discard');
  assert.deepEqual(g.players[0].hand, [5, 10, 11, 11, 15, 15, 16, 18]);
  assert.deepEqual(g.players[0].melds.slice(1).map(m => ({cards:m.cards, lead:m.leadCard, fire:!!m.fire})), [
    {cards:[1,2,3], lead:1, fire:false}, {cards:[0,1,2], lead:1, fire:true}, {cards:[1,6,9], lead:1, fire:true}
  ]);
  assert.equal(physicalSize(g.players[0]), waitingSize(g.players[0]) + 1, '下牌后仍须出一张，张数守恒');
  assert.equal(g.players[2].discardHistory[0].action, 'chi');
  assert.equal(g.players[2].discardHistory[0].claimed, true);
  assert.equal(g.hasPassedPeng(0, 1), true, '本来能碰而改吃，也须保留本局过碰记录');
});
test('同家碰吃可选时仍可碰；下火配不齐不提供吃，下家出牌也不能吃', () => {
  const peng = twoFireClaim();
  assert.ok(peng.claimChiOptions().length);
  peng.respond('peng');
  assert.equal(peng.players[0].melds.at(-1).type, 'peng');
  for (const invalid of ['fire', 'source']) {
    const g = scenario();
    g.players[0].hand = invalid === 'fire' ? [1, 1, 2, 3, 8] : twoFireHand();
    const from = invalid === 'source' ? 1 : 2;
    g.players[from].hand = [1, 8]; g.active = from; g.discard(1);
    assert.equal(g.offer().type, 'peng');
    assert.deepEqual(g.claimChiOptions(), []);
    assert.equal(g.respond('chi'), false);
  }
});
test('选择吃不能绕过别家的碰或任何合法胡牌；自摸小2仍只能先暗起', () => {
  const priority = scenario();
  priority.players[0].hand = [0, 2, 8];
  priority.players[1].hand = [1, 1, 8];
  priority.players[2].hand = [1, 9]; priority.active=2; priority.discard(1);
  assert.equal(priority.offer().who, 1);
  assert.equal(priority.offer().type, 'peng');
  assert.deepEqual(priority.claimChiOptions(), []);
  assert.equal(priority.respond('chi'), false);
  const hu = scenario();
  hu.players[0].hand = twoFireHand();
  hu.players[1].hand = [0, 2]; hu.players[1].melds = sixGroups();
  hu.players[2].hand = [1, 8]; hu.active=2; hu.discard(1);
  assert.equal(hu.offer().type, 'hu');
  assert.deepEqual(hu.claimChiOptions(), []);
  assert.equal(hu.respond('chi'), false);
  const self = scenario();
  self.players[0].hand = twoFireHand();
  self.players[0].melds = [meld([19,19,19,19], 'kaiduo')];
  self.phase='draw'; self.deck = [0, 1]; self.draw();
  assert.equal(self.players[0].melds.at(-1).type, 'sao');
  assert.deepEqual(self.players[0].melds.at(-1).cards, [1,1,1]);
  assert.deepEqual(self.claimChiOptions(), []);
  assert.deepEqual(self.drawChiOptions(), []);
  assert.equal(self.keepDraw(), false);
  assert.equal(self.lastDraw.public, false);
});
const fiveFireHand = () => [4,7,8,9,12,13,14,14,16,17,19];
function fiveFireDraw(from = 2) {
  const g=scenario(), who=(from+1)%3;
  g.players[who].hand=fiveFireHand();
  g.players[who].melds=[meld([0,1,2]), {...meld([0,1,2]),fire:true}, meld([15,15,15],'peng')];
  g.players[from].hand=[13,15,7,8];
  g.active=from;g.phase='draw';g.deck = [0, 14];
  return g;
}
test('上家刚摸大伍，本家可不碰而直接吃大叁大肆大伍并下火小5大伍大伍', () => {
  for (const from of [0,1,2]) {
    const g=fiveFireDraw(from), who=(from+1)%3, owner=g.players[from];
    owner.discards=[8];owner.discardHistory=[{card:8,source:'hand',claimed:false}];
    g.draw();
    assert.equal(g.offer().who,who);
    assert.equal(g.offer().type,'peng');
    assert.equal(g.pending.origin,'draw');
    const options=g.claimChiOptions();
    assert.ok(options.some(p=>p.groups[0].join()==='4,14,14'),'绞牌作主吃也须提供');
    const option=options.findIndex(p=>JSON.stringify(p.groups)==='[[12,13,14],[4,14,14]]');
    assert.ok(option>=0);
    const before=JSON.stringify(g);
    assert.equal(g.respond('chi',options.length),false);
    assert.equal(JSON.stringify(g),before,'非法选择不能消耗明摸牌或改变过碰');
    assert.equal(g.respond('chi',option),true);
    assert.equal(g.active,who);
    assert.equal(g.phase,'discard');
    assert.equal(g.drawn,null);
    assert.deepEqual(g.players[who].hand,[7,8,9,16,17,19]);
    assert.deepEqual(g.players[who].melds.slice(3).map(m=>({cards:m.cards,fire:!!m.fire,lead:m.leadCard})),[{cards:[12,13,14],fire:false,lead:14},{cards:[4,14,14],fire:true,lead:14}]);
    assert.equal(physicalSize(g.players[who]),waitingSize(g.players[who])+1);
    assert.deepEqual(owner.hand,[13,15,7,8],'不能被摸牌者先自摸吃掉');
    assert.deepEqual(owner.discards,[8]);
    assert.deepEqual(owner.discardHistory,[{card:8,source:'hand',claimed:false}]);
    assert.equal(g.last.origin,'draw');
    assert.equal(g.last.action,'chi');
    assert.equal(g.hasPassedPeng(who,14),true,'不碰改吃后过碰记录仍保留到本局结束');
  }
});
test('刚摸牌过碰后仍可吃，下家把碰吃都放弃才交还摸牌者，直接打出不重复提示', () => {
  const g=fiveFireDraw();g.draw();
  assert.equal(g.respond('pass'),true);
  assert.equal(g.offer().type,'chi');
  assert.equal(g.offer().who,0);
  assert.equal(g.hasPassedPeng(0,14),true);
  assert.equal(g.respond('pass'),true);
  assert.equal(g.phase,'drawChoice');
  assert.equal(g.active,2);
  assert.equal(g.isBlocked(0,14,'chi'),true);
  assert.equal(g.rejectDraw(),true);
  assert.equal(g.offer(),null,'同张摸牌直接打出不能再次询问已过的碰吃');
  assert.equal(g.phase,'draw');
  assert.equal(g.active,0);
});
test('自摸大伍必须暗起；刚摸牌改吃仍受本局禁吃、完整下火和合法胡牌优先约束', () => {
  const self=fiveFireDraw();
  self.active=0;self.draw();
  assert.equal(self.players[0].melds.at(-1).type,'sao');
  assert.deepEqual(self.players[0].melds.at(-1).cards,[14,14,14]);
  assert.deepEqual(self.claimChiOptions(),[]);
  assert.equal(self.keepDraw(),false);
  assert.equal(self.respond('pass'),false);
  for (const reason of ['passed','discarded','missingFire']) {
    const g=fiveFireDraw();
    if(reason==='passed') {g.passOpportunity(0,14,'chi');g.changed(0);}
    if(reason==='discarded') g.players[0].discardHistory.push({card:14,source:'hand',claimed:true});
    if(reason==='missingFire') g.players[0].hand=g.players[0].hand.filter(c=>c!==4);
    g.draw();
    assert.equal(g.offer().type,'peng');
    assert.deepEqual(g.claimChiOptions(),[]);
    assert.equal(g.respond('chi'),false);
  }
  const hu=fiveFireDraw();
  hu.players[1].hand=[12,13];
  hu.players[1].melds=sixGroups().map((m,i)=>i===0?meld([0,1,2]):i===3?meld([1,6,9]):m);
  hu.draw();
  assert.equal(hu.offer().type,'hu');
  assert.equal(hu.offer().who,1);
  assert.deepEqual(hu.claimChiOptions(),[]);
  assert.equal(hu.respond('chi'),false);
});
test('刚摸大拾时别家碰优先于自摸吃，三家轮换均适用且不能抢先吃或打出', () => {
  for (const from of [0, 1, 2]) {
    const g = drawWithTenChiAndPeng(from), who = (from + 1) % 3;
    assert.ok(chiPlans(g.players[from].hand, 19).length);
    g.draw();
    assert.equal(g.phase, 'claim');
    assert.equal(g.pending.origin, 'draw');
    assert.equal(g.offer().who, who);
    assert.equal(g.offer().type, 'peng');
    assert.deepEqual(g.drawChiOptions(), []);
    const before = JSON.stringify(g);
    assert.equal(g.keepDraw(), false);
    assert.equal(g.rejectDraw(), false);
    assert.equal(g.respond('chi'), false);
    assert.equal(JSON.stringify(g), before);
    g.players[from].discards.push(8);
    g.players[from].discardHistory.push({ card: 8, source: 'hand', claimed: false });
    g.respond('peng');
    assert.equal(g.drawn, null);
    assert.equal(g.active, who);
    assert.equal(g.phase, 'discard');
    assert.deepEqual(g.players[who].melds[0], { type: 'peng', cards: [19, 19, 19] });
    assert.deepEqual(g.players[from].hand, [9, 19, 5], '摸牌者不能先消耗手牌自摸吃');
    assert.deepEqual(g.players[from].discards, [8], '直接接走摸牌，不能移除之前的弃牌');
    assert.deepEqual(g.players[from].discardHistory, [{ card: 8, source: 'hand', claimed: false }]);
    assert.equal(g.last.origin, 'draw');
    assert.equal(g.last.claimedBy, who);
    assert.equal(g.last.action, 'peng');
    assert.equal(g.isBlocked(from, 19, 'chi'), false, '碰抢走的机会不能误记摸牌者过吃');
    assert.equal(g.isBlocked(from, 19, 'hu'), false, '未打出的摸牌不能误记为弃牌');
  }
});
test('别家放弃碰后才允许自摸吃；直接打出同张摸牌不能再次提示碰', () => {
  for (const eat of [true, false]) {
    const g = drawWithTenChiAndPeng();
    if (!eat) g.players[2].hand = [17, 18, 5]; // 留出第四张供后续自摸，避免构造第五张大拾。
    g.draw(); g.respond('pass');
    assert.equal(g.phase, 'drawChoice');
    assert.equal(g.active, 2);
    assert.equal(g.hasPassedPeng(0, 19), true);
    assert.ok(g.drawChiOptions().length);
    if (eat) {
      assert.equal(g.keepDraw(), true);
      assert.deepEqual(g.players[2].melds[0].cards, [9, 19, 19]);
    } else {
      assert.equal(g.rejectDraw(), true);
      assert.equal(g.offer(), null);
      assert.equal(g.phase, 'draw');
      assert.equal(g.hasPassedPeng(0, 19), true);
      g.deck = [0, 19]; g.draw();
      assert.equal(g.players[0].melds[0].guosao, true, '刚摸牌时过碰也须在后续自摸时过扫');
    }
  }
});
test('刚摸牌的胡优先于碰，自摸同牌仍须先扫；过吃、过碰或封手不提供碰', () => {
  const hu = drawWithTenChiAndPeng();
  hu.minimum = 0;
  hu.players[1].hand = [17, 18]; hu.players[1].melds = sixGroups();
  hu.draw();
  assert.equal(hu.offer().who, 1);
  assert.equal(hu.offer().type, 'hu');
  assert.equal(hu.pending.queue.some(o => o.type === 'peng'), true);
  assert.equal(hu.respond('pass'), false);
  hu.respond('hu');
  assert.equal(hu.result.winner, 1);
  for (const reason of ['chi', 'peng', 'closed']) {
    const g = drawWithTenChiAndPeng();
    if (reason === 'closed') g.players[0].closed = true;
    else g.passOpportunity(0, 19, reason);
    g.draw();
    assert.equal(g.offer(), null);
    assert.equal(g.phase, 'drawChoice');
  }
  const self = scenario();
  self.players[0].hand = [19, 19, 5]; self.phase = 'draw'; self.deck = [0, 19];
  self.draw();
  assert.equal(self.offer(), null);
  assert.equal(self.players[0].melds[0].type, 'sao');
});
test('吃手中已有同牌必须完成下火，不能配齐或下完无牌可出时不可吃', () => {
  assert.ok(chiOptions([0, 1, 2, 8], 1).length);
  assert.deepEqual(chiPlans([0, 1, 2, 8], 1), []);
  assert.deepEqual(chiPlans([0, 1, 2, 2, 3], 1), [], '下完所有组合还必须能出一张');
  const hand = [0, 1, 2, 2, 3, 8], before = hand.slice();
  const plans = chiPlans(hand, 1);
  const plan = plans.find(p => p.groups[0].join() === '0,1,2');
  assert.deepEqual(plan.groups, [[0, 1, 2], [1, 2, 3]]);
  assert.deepEqual(hand, before, '生成方案不能改变手牌');
  assert.ok(chiPlans([1, 11, 8], 1).some(p => p.groups.length === 1 && p.groups[0].join() === '1,1,11'), '绞牌本身用掉原同牌后不重复下火');
});
test('多张同牌须连续下火，枚举的每个方案都真实消耗所有余下同牌', () => {
  const hand = [1, 1, 0, 2, 2, 3, 6, 9, 8];
  const plans = chiPlans(hand, 1);
  assert.ok(plans.some(p => p.groups.length === 3));
  for (const plan of plans) {
    const used = counts(plan.groups.flat());
    used[1]--;
    const available = counts(hand);
    assert.ok(used.every((n, c) => n <= available[c]));
    assert.equal(used[1], available[1], '不能留下未下火的同牌');
    assert.ok(hand.length - used.reduce((n, c) => n + c, 0) >= 1);
  }
});
test('吃牌与下火一次性明示，非法方案不得改变手牌或过牌记录', () => {
  const g = scenario();
  g.players[0].hand = [1, 17];
  g.players[1].hand = [0, 1, 2, 2, 3, 8];
  g.discard(1);
  assert.equal(g.offer().type, 'chi');
  const before = g.players[1].hand.slice();
  assert.equal(g.respond('chi', 999), false);
  assert.deepEqual(g.players[1].hand, before);
  assert.equal(g.players[1].revision, 0);
  assert.equal(g.isBlocked(1, 1), false);
  const index = g.offer().options.findIndex(p => p.groups[0].join() === '0,1,2');
  assert.equal(g.respond('chi', index), true);
  assert.deepEqual(g.players[1].hand, [8]);
  assert.deepEqual(g.players[1].melds.map(m => m.cards), [[0, 1, 2], [1, 2, 3]]);
  assert.equal(g.players[1].melds[1].fire, true);
  assert.equal(g.isBlocked(1, 1), false, '接牌者手牌变化，不留下当前过牌限制');
  assert.equal(g.isBlocked(0, 1, 'hu'), false, '此前出牌不禁止合法胡牌');
  assert.equal(g.isBlocked(2, 1, 'hu'), false, '此前没有接牌机会不禁止合法胡牌');
  assert.equal(g.isBlocked(2, 1, 'chi'), false, '没有吃牌机会不能误记过吃');
  assert.equal(g.discard(8), true);
});
test('能吃未吃本局不能再吃，实际吃别牌及出牌后仍禁吃同牌，但新牌型合法可胡必须胡', () => {
  const g = scenario();
  g.players[0].hand = [1, 1, 17];
  g.players[1].hand = [0, 2, 8, 18, 19];
  g.players[1].melds = fiveScoringGroups();
  g.discard(1);
  assert.equal(g.offer().type, 'chi');
  assert.equal(g.isBlocked(1, 1), false, '本次牌仍可正常响应，不应提前禁止');
  g.respond('pass');
  assert.equal(g.isBlocked(1, 1), true);
  arrangeHand(g.players[1].hand);
  g.players[1].hand.reverse();
  assert.equal(g.isBlocked(1, 1), true, '手牌排序不属于实际变化');
  g.phase = 'discard'; g.active = 0;
  g.discard(1);
  assert.equal(g.offer(), null, '相同牌再次出现不能吃');
  g.phase = 'discard'; g.active = 0;
  g.discard(17);
  assert.equal(g.offer().type, 'chi');
  assert.equal(g.respond('chi'), true);
  assert.equal(g.isBlocked(1, 1), true, '吃别的牌也不能解除本局禁吃');
  assert.equal(g.discard(8), true);
  assert.equal(g.isBlocked(1, 1), true);
  assert.equal(g.isBlocked(1, 1, 'hu'), false, '禁吃不是禁胡');
  g.phase = 'draw'; g.active = 2; g.deck = [0, 1];
  g.draw();
  assert.equal(g.offer().who, 1);
  assert.equal(g.offer().type, 'hu');
  assert.equal(g.respond('pass'), false);
  assert.equal(g.respond('hu'), true);
  assert.equal(g.result.winner, 1);
});
test('自己打出过的牌本局不能吃，拒收摸牌、实际出牌和理牌都不能解除', () => {
  const g = scenario();
  g.players[0].hand = [1, 1, 0, 2, 2, 3, 5, 8, 18];
  g.discard(1);
  assert.equal(g.isBlocked(0, 1, 'hu'), false);
  assert.equal(g.isBlocked(0, 1, 'chi'), true);
  assert.ok(chiPlans(g.players[0].hand, 1).length, '排除下火本身配不齐的原因');
  const revision = g.players[0].revision;
  g.phase = 'draw'; g.active = 0; g.deck = [0, 1];
  g.draw();
  assert.deepEqual(g.drawChiOptions(), []);
  g.rejectDraw();
  assert.equal(g.players[0].revision, revision, '摸牌直接打出不构成手牌变化');
  assert.equal(g.isBlocked(0, 1), true);
  g.phase = 'draw'; g.active = 0; g.deck = [0, 1];
  g.draw();
  assert.deepEqual(g.drawChiOptions(), []);
  assert.equal(g.keepDraw(), false);
  g.rejectDraw();
  g.phase = 'discard'; g.active = 0; g.discard(18);
  arrangeHand(g.players[0].hand);
  assert.equal(g.isBlocked(0, 1), true);
});
test('未改变手牌的过碰限制拦截再次碰牌', () => {
  const g = scenario();
  g.players[0].hand = [4, 4, 17];
  g.players[1].hand = [4, 4, 9, 15, 17];
  g.discard(4);
  assert.equal(g.offer().type, 'peng');
  g.respond('pass');
  assert.equal(g.isBlocked(1, 4, 'peng'), true);
  g.phase = 'discard'; g.active = 0;
  g.discard(4);
  assert.equal(g.offer(), null, '后续同牌不能再碰');
});
test('下家出牌时不能吃不记过吃，手牌实际变化后同牌正常胡，不因此前出过而禁止', () => {
  const g = scenario();
  g.minimum = 0;
  g.players[0].hand = [1, 2, 5, 6, 8];
  g.players[0].melds = sixGroups().slice(0, 5);
  g.players[1].hand = [0, 18];
  g.active = 1;
  g.discard(0);
  assert.equal(g.offer(), null, '当时既无合法吃牌机会，也不能胡');
  assert.equal(g.isBlocked(0, 0, 'chi'), false, '下家出的牌本来就不能吃，不能记过吃');
  assert.equal(g.isBlocked(0, 0, 'hu'), false);
  g.players[0].hand = [1, 2, 5, 6, 7]; g.changed(0);
  g.phase = 'draw'; g.active = 0; g.deck = [0, 0];
  g.draw();
  assert.equal(g.offer().type, 'hu');
  assert.equal(g.offer().who, 0);
  assert.equal(g.respond('pass'), false);
  assert.equal(g.respond('hu'), true);
});
test('下家未提供吃牌机会、上家下火配不齐，均不能记过吃', () => {
  for (const from of [1, 2]) {
    const g = scenario();
    g.players[0].hand = from === 1 ? [0, 2, 8] : [0, 1, 2, 8];
    g.players[from].hand = [1, 18];
    g.active = from;
    g.discard(1);
    assert.equal(g.offer(), null);
    assert.equal(g.isBlocked(0, 1, 'chi'), false);
    assert.equal(g.isBlocked(0, 1, 'peng'), false);
    assert.equal(g.isBlocked(0, 1, 'hu'), false);
  }
});
test('碰牌抢先接走时，未轮到的吃牌机会不能当作主动放弃', () => {
  const g = scenario();
  g.players[0].hand = [1, 18];
  g.players[1].hand = [0, 2, 8];
  g.players[2].hand = [1, 1, 9];
  g.discard(1);
  assert.equal(g.offer().type, 'peng');
  g.respond('peng');
  assert.equal(g.isBlocked(1, 1, 'chi'), false);
  assert.equal(g.isBlocked(1, 1, 'hu'), false);
});
test('过吃永久禁止吃，过吃的暂时碰限制在变手后解除，胡牌始终按合法牌型判断', () => {
  const g = scenario();
  g.players[0].hand = [1, 18];
  g.players[1].hand = [0, 2, 8];
  g.discard(1);
  g.respond('pass');
  for (const action of ['chi', 'peng']) assert.equal(g.isBlocked(1, 1, action), true);
  assert.equal(g.isBlocked(1, 1, 'hu'), false);
  g.changed(2);
  assert.equal(g.isBlocked(1, 1), true, '别人变手不解除本家限制');
  g.changed(1);
  assert.equal(g.isBlocked(1, 1, 'chi'), true);
  for (const action of ['peng', 'hu']) assert.equal(g.isBlocked(1, 1, action), false);
  assert.deepEqual(new Game({ random: rng(50) }).blockedCards(1), [], '新一局才清除本局禁吃');
});
test('截图小3：自己打出后再吃别牌、出牌，仍不能用大叁大叁吃回小3', () => {
  const g = scenario();
  g.players[0].hand = [2, 7, 8, 9, 10, 10, 11, 12, 12, 14, 15, 9, 6, 1];
  g.players[0].melds = [meld([0,0,0,0], 'kaiduo'), meld([16,16,16], 'peng')];
  g.players[2].hand = [13, 2, 8];
  assert.equal(g.discard(2), true);
  g.phase='discard'; g.active=2;
  assert.equal(g.discard(13), true);
  assert.equal(g.offer().type, 'chi');
  const changePlan=g.claimChiOptions().findIndex(p=>p.groups[0].join()==='13,14,15');
  assert.equal(g.respond('chi', changePlan), true, '先实际吃另一张大肆，改变手牌');
  assert.equal(g.discard(7), true);
  assert.ok(chiPlans(g.players[0].hand, 2).some(p => p.groups[0].join() === '2,12,12'), '排除缺搭牌的原因');
  g.phase='discard'; g.active=2;
  assert.equal(g.discard(2), true);
  assert.equal(g.offer(), null, '即使已实际变手，自己出过的小3仍不能吃');
  assert.equal(g.isBlocked(0,2,'chi'), true);
});
test('自己出过的牌变手后可正常胡，弃牌被别人取走也仍永久禁吃', () => {
  const g = scenario();
  g.players[0].hand = [0,1,2,5,6,8];
  g.players[0].melds = sixGroups().slice(0,5);
  g.discard(0);
  g.players[0].discardHistory[0].claimed = true;
  g.players[0].discards = [];
  g.players[0].hand = [1,2,5,6,7]; g.changed(0);
  assert.equal(g.isBlocked(0,0,'chi'), true, '被取走的弃牌历史也保留禁吃');
  g.minimum=0; g.phase='draw'; g.deck = [0, 0]; g.draw();
  assert.equal(g.offer().type, 'hu');
  assert.equal(g.offer().who, 0);
  const before=JSON.stringify(g);
  assert.equal(g.respond('pass'), false);
  assert.equal(g.rejectDraw(), false);
  assert.equal(JSON.stringify(g), before, '合法能胡不能放弃后等下一张');
  g.respond('hu');
  assert.equal(g.result.winner, 0);
});
test('能碰未碰后自摸同牌为过扫：亮一张、三张下牌且不计胡息，第四张仍按来源升级', () => {
  for (const card of [7, 17]) {
    for (const source of ['self', 'draw', 'hand']) {
      const g = scenario();
      g.players[0].hand = [card, card, 0, 1, 12];
      g.players[2].hand = [card, 19];
      g.active = 2;
      g.discard(card);
      assert.equal(g.offer().type, 'peng');
      g.respond('pass');
      assert.equal(g.hasPassedPeng(0, card), true);
      assert.equal(g.isBlocked(0, card, 'peng'), true);
      assert.equal(g.isBlocked(0, card, 'chi'), false, '过碰本身不是过吃');
      arrangeHand(g.players[0].hand);
      assert.equal(g.hasPassedPeng(0, card), true);
      g.phase = 'draw'; g.active = 0; g.deck = [0, card];
      g.draw();
      const m = g.players[0].melds[0];
      assert.equal(g.lastDraw.public, true, '过扫的来牌必须亮出');
      assert.equal(m.type, 'sao');
      assert.equal(m.guosao, true);
      assert.deepEqual(m.cards, [card, card, card]);
      assert.equal(meldHu(m), 0);
      assert.equal(g.hasPassedPeng(0, card), true, '实际下牌也不清除本局过碰');
      assert.ok(g.logs.some(s => s.includes('过扫')));
      if (source === 'self') {
        g.phase = 'draw'; g.active = 0; g.deck = [0, card]; g.draw();
        assert.equal(m.type, 'saochuan');
      } else {
        g.active = 1;
        if (source === 'draw') { g.phase = 'draw'; g.deck = [0, card]; g.draw(); }
        else { g.phase = 'discard'; g.players[1].hand = [card, 18]; g.discard(card); }
        assert.equal(g.offer().type, 'kaiduo');
        assert.equal(g.offer().who, 0);
        g.respond('kaiduo');
        assert.equal(m.type, 'kaiduo');
      }
    }
  }
});
test('过碰后有实际手牌变化仍保留过碰，不能胡的自摸同牌仍须过扫', () => {
  const g = scenario();
  g.players[0].hand = [7, 7, 0, 1, 12];
  g.players[2].hand = [7, 19];
  g.active = 2; g.discard(7); g.respond('pass');
  g.active = 0; g.phase = 'discard'; g.discard(12);
  assert.equal(g.hasPassedPeng(0, 7), true);
  g.active = 0; g.phase = 'draw'; g.deck = [0, 7]; g.draw();
  assert.equal(g.players[0].melds[0].guosao, true);
  assert.equal(g.lastDraw.public, true);
});
function passedOneAfterChanges(source='hand') {
  const g=scenario();
  g.players[0].hand=[11,16,19,10,0,0,17,17,15,5];
  g.players[0].melds=[meld([13,13,13,13],'saochuan'),meld([3,3,3],'peng'),meld([8,8,8,8],'kaiduo')];
  g.players[2].hand=source==='hand'?[0,14,0,17]:[14,0,17];
  g.active=2;
  if(source==='hand') g.discard(0);
  else {g.phase='draw';g.deck = [0, 0];g.draw();}
  assert.equal(g.offer().type,'peng');assert.equal(g.offer().who,0);
  g.respond('pass');
  if(source==='draw') g.rejectDraw();
  g.phase='discard';g.active=2;g.discard(14);
  assert.equal(g.offer().type,'chi');assert.equal(g.respond('chi'),true);
  assert.equal(g.discard(10),true,'吃其他牌并出牌，造成实际变手');
  return g;
}
test('截图小1过碰后吃别牌并出牌，随后别人摸出或打出小1均不能再碰', () => {
  for(const first of ['hand','draw']) for(const later of ['hand','draw']) {
    const g=passedOneAfterChanges(first);
    assert.equal(g.hasPassedPeng(0,0),true);
    assert.equal(counts(g.players[0].hand)[0],2,'保留小1对子，排除本来无牌可碰');
    arrangeHand(g.players[0].hand);g.players[0].hand.reverse();
    assert.equal(g.isBlocked(0,0,'peng'),true);
    g.active=2;
    if(later==='hand') {g.phase='discard';g.discard(0);}
    else {g.players[2].hand.splice(g.players[2].hand.indexOf(0),1);g.phase='draw';g.deck = [0, 0];g.draw();}
    assert.equal(g.offer(),null);
    assert.equal(g.respond('peng'),false);
    assert.equal(g.hasPassedPeng(0,0),true);
    assert.equal(new Game({random:rng(50)}).hasPassedPeng(0,0),false,'下一局才清除过碰');
  }
});
test('小1过碰变手后仍可合法胡牌，胡牌优先不会被整局禁碰误拦', () => {
  const g=passedOneAfterChanges();
  g.players[0].hand=[0,0,4,5,6,11,11];g.changed(0);
  assert.equal(g.hasPassedPeng(0,0),true);
  g.active=2;g.phase='discard';g.discard(0);
  assert.equal(g.offer().who,0);assert.equal(g.offer().type,'hu');
  assert.equal(g.respond('pass'),false);
  assert.equal(g.respond('peng'),false);
  assert.equal(g.respond('hu'),true);
  assert.equal(g.result.winner,0);
  assert.equal(g.result.hu,19,'过碰的小1三张不计胡息');
});
test('第三副四张及接牌开出第二副四张，也跳过本家出摸并轮到成组者下家', () => {
  const g = scenario();
  g.players[0].hand = [0, 1, 2, 6, 7, 8, 9, 10, 11, 12];
  g.players[0].melds = [meld([3, 3, 3, 3], 'saochuan'), meld([4, 4, 4, 4], 'kaiduo'), meld([5, 5, 5], 'sao')];
  g.phase = 'draw'; g.deck = [18, 5];
  g.draw();
  assert.equal(g.active, 1);
  assert.equal(g.phase, 'draw');
  assert.deepEqual(g.deck, [18]);
  assert.equal(physicalSize(g.players[0]), 22);
  assert.equal(g.players[0].discardHistory.length, 0);

  const other = scenario();
  other.active = 2;
  other.players[2].hand = [4, 18];
  other.players[0].hand = [0, 1, 2, 5, 6, 7, 10, 11, 12, 13, 14, 15, 16];
  other.players[0].melds = [meld([3, 3, 3, 3], 'saochuan'), meld([4, 4, 4], 'sao')];
  const remaining = other.deck.length;
  other.discard(4);
  assert.equal(other.offer().type, 'kaiduo');
  assert.equal(other.offer().who, 0);
  other.respond('kaiduo');
  assert.equal(other.active, 1, '应为成组者下家，而非回到出牌者或成组者');
  assert.equal(other.phase, 'draw');
  assert.equal(other.deck.length, remaining);
  assert.equal(other.players[0].discardHistory.length, 0);
  assert.equal(other.players[2].discardHistory[0].claimed, true);
});
test('出牌记录按家保留，吃碰取走只移除实际弃牌、不抹掉历史', () => {
  const g = scenario();
  g.players[0].hand = [1, 17];
  g.players[1].hand = [0, 2, 8, 18, 19];
  g.discard(1);
  assert.deepEqual(g.players[0].discardHistory, [{ card: 1, source: 'hand', claimed: false }]);
  g.respond('chi');
  assert.deepEqual(g.players[0].discards, []);
  assert.deepEqual(g.players[0].discardHistory, [{ card: 1, source: 'hand', claimed: true, claimedBy: 1, action: 'chi' }]);
  g.discard(8);
  assert.deepEqual(g.players[1].discardHistory, [{ card: 8, source: 'hand', claimed: false }]);
  assert.deepEqual(g.players[1].discards, [8]);
  assert.deepEqual(g.players[2].discardHistory, []);
});
test('四张升级矩阵：暗起可接任意来源，明碰只接摸牌；暗扫和明开胡数不同', () => {
  for (const card of [4, 14]) {
    for (const type of ['sao', 'peng']) {
      const p = { hand: [], melds: [meld([card, card, card], type)] };
      const self = quadUpgrade(p, card, 'draw', true);
      const external = quadUpgrade(p, card, 'draw');
      assert.equal(self.type, type === 'sao' ? 'saochuan' : 'kaiduo');
      assert.equal(external.type, 'kaiduo');
      assert.equal(meldHu(meld(Array(4).fill(card), self.type)), type === 'sao' ? (card < 10 ? 9 : 12) : (card < 10 ? 6 : 9));
      const hand = quadUpgrade(p, card, 'hand');
      if (type === 'sao') assert.equal(hand.type, 'kaiduo');
      else assert.equal(hand, null, '明碰不能接手打的第四张开舵');
    }
  }
});
test('别人刚摸第四张，就能明开舵，无需等其选择吃或打出', () => {
  for (const type of ['sao', 'peng']) {
    const g = scenario();
    g.phase = 'draw'; g.deck = [0, 4];
    g.players[0].hand = [3, 5, 8]; // 摸牌者本来可以吃，但开舵优先。
    g.players[1].hand = Array.from({ length: 20 }, (_, c) => c).filter(c => c !== 4).slice(0, 17);
    g.players[1].melds = [meld([4, 4, 4], type)];
    g.draw();
    assert.equal(g.phase, 'claim');
    assert.equal(g.offer().who, 1);
    assert.equal(g.offer().type, 'kaiduo');
    assert.equal(g.pending.origin, 'draw');
    assert.equal(g.pending.source, 'draw');
    assert.equal(g.drawn.public, true);
    assert.equal(g.keepDraw(), false);
    assert.equal(g.rejectDraw(), false);
    assert.equal(g.players[0].discardHistory.length, 0, '刚摸出不属于弃牌');
    g.respond('kaiduo');
    assert.deepEqual(g.players[0].hand, [3, 5, 8]);
    assert.equal(g.players[1].melds[0].type, 'kaiduo');
    assert.equal(g.players[1].melds[0].cards.length, 4);
    assert.equal(g.drawn, null);
    assert.equal(g.last.claimedBy, 1);
    assert.equal(g.last.origin, 'draw');
    assert.equal(g.players[0].discards.length, 0);
    assert.equal(g.players[0].discardHistory.length, 0, '不能把被直接接走的摸牌记为手打弃牌');
  }
});
test('别人从手上打出的第四张，只能给暗起开舵，不能给明碰开舵', () => {
  for (const type of ['sao', 'peng']) {
    const g = scenario();
    g.players[0].hand = [4, 18];
    g.players[1].hand = Array.from({ length: 20 }, (_, c) => c).filter(c => c !== 4).slice(0, 17);
    g.players[1].melds = [meld([4, 4, 4], type)];
    g.discard(4);
    assert.equal(g.last.source, 'hand');
    if (type === 'sao') {
      assert.equal(g.offer().type, 'kaiduo');
      g.respond('kaiduo');
      assert.equal(g.players[1].melds[0].type, 'kaiduo');
    } else {
      assert.ok(!g.pending?.queue.some(offer => offer.type === 'kaiduo'), '只能禁止非法开舵，不应误禁其他合法动作');
      assert.equal(g.players[1].melds[0].type, 'peng');
      assert.equal(g.players[1].melds[0].cards.length, 3);
      assert.deepEqual(g.players[0].discards, [4]);
    }
  }
});
function drawWithHuAndQuad() {
  const g = scenario();
  g.phase = 'draw'; g.deck = [0, 4];
  g.players[0].hand = [3, 5, 8];
  g.players[1].hand = Array.from({ length: 20 }, (_, c) => c).filter(c => c !== 4).slice(0, 17);
  g.players[1].melds = [meld([4, 4, 4], 'peng')];
  g.players[2].hand = [3, 5];
  g.players[2].melds = [meld([0, 1, 2]), meld([6, 7, 8]), meld([10, 11, 12]), meld([13, 14, 15]), meld([16, 17, 18]), meld([9, 9, 9], 'sao')];
  return g;
}
test('刚摸出第四张时，任何一家合法胡牌均优先于明开舵', () => {
  const g = drawWithHuAndQuad();
  g.draw();
  assert.equal(g.offer().who, 2, '可开舵者虽更靠近，也须先让胡牌');
  assert.equal(g.offer().type, 'hu');
  g.respond('hu');
  assert.equal(g.result.winner, 2);
  assert.equal(g.result.how, '摸牌胡');
  assert.equal(g.players[1].melds[0].type, 'peng');
  assert.equal(g.players[1].melds[0].cards.length, 3);
  assert.equal(g.players[0].discardHistory.length, 0);
});
test('刚摸牌有合法胡牌时强制胡，不能过后再让别人开舵', () => {
  const g = drawWithHuAndQuad();
  g.draw();
  assert.equal(g.respond('pass'), false);
  assert.equal(g.offer().who, 2);
  assert.equal(g.offer().type, 'hu');
  assert.equal(g.respond('kaiduo'), false);
  g.respond('hu');
  assert.equal(g.players[1].melds[0].cards.length, 3);
  assert.equal(g.result.winner, 2);
});
test('胡牌试算遵守第四张来源，不能借非法明碰升级抬高胡数', () => {
  const p = { hand: [0, 1, 2, 1, 6, 9, 10, 11, 12, 11, 16, 19, 5, 6, 7, 13, 13], melds: [meld([4, 4, 4], 'peng')] };
  const before = JSON.stringify(p);
  assert.equal(winningOnCard(p, 4, 10, 'hand'), null);
  assert.equal(winningOnCard(p, 4, 10, 'draw').hu, 24);
  p.melds[0].type = 'sao';
  assert.equal(winningOnCard(p, 4, 10, 'hand').hu, 24);
  assert.equal(winningOnCard(p, 4, 10, 'draw').hu, 24);
  assert.equal(winningOnCard(p, 4, 10, 'draw', true), null, '自摸暗组第四张须先扫穿，不能直接胡');
  assert.equal(winningHand(p.hand, [meld([4, 4, 4, 4], 'saochuan')], 10).hu, 27, '先暗扫下牌后，用完整新牌型再判断胡');
  p.melds[0].type = 'peng';
  assert.equal(JSON.stringify(p), before, '试算不得实际升级组合或取走手牌');
});
test('摸牌直接打出与从手牌打出，来源完整保留在弃牌记录中', () => {
  const g = scenario();
  g.players[0].hand = [0, 2, 5, 8, 12];
  g.phase = 'draw'; g.deck = [0, 17];
  g.draw();
  g.rejectDraw();
  assert.equal(g.last.source, 'draw');
  assert.equal(g.players[0].discardHistory[0].source, 'draw');
  g.active = 0; g.phase = 'discard';
  g.discard(0);
  assert.equal(g.last.source, 'hand');
  assert.equal(g.players[0].discardHistory[1].source, 'hand');
});
test('自摸同样强制胡，不能过或直接打出，也不能改吃牌', () => {
  const g = scenario();
  g.players[0].hand = [3, 5];
  g.players[0].melds = [meld([0, 1, 2]), meld([6, 7, 8]), meld([10, 11, 12]), meld([13, 14, 15]), meld([16, 17, 18]), meld([9, 9, 9], 'sao')];
  g.phase = 'draw'; g.deck = [0, 4];
  g.draw();
  assert.equal(g.offer().type, 'hu');
  assert.equal(g.offer().who, 0);
  assert.equal(g.mustHu(), true);
  const before = JSON.stringify(g);
  assert.equal(g.respond('pass'), false);
  assert.equal(g.rejectDraw(), false);
  assert.equal(g.keepDraw(), false);
  assert.equal(JSON.stringify(g), before);
  assert.equal(g.respond('hu'), true);
  assert.equal(g.result.winner, 0);
});
test('手牌出牌或摸后直接打出的牌，接炮能胡均不可放弃', () => {
  for (const source of ['hand', 'draw']) {
    const g = scenario();
    g.minimum = 0;
    g.players[0].hand = source === 'hand' ? [0, 18] : [18];
    g.players[1].hand = [1, 2]; g.players[1].melds = sixGroups();
    if (source === 'hand') g.discard(0);
    else { g.phase='draw'; g.deck = [0, 0]; g.draw(); g.rejectDraw(); }
    assert.equal(g.mustHu(), true);
    assert.equal(g.respond('pass'), false);
    assert.equal(g.respond('hu'), true);
    assert.equal(g.result.winner, 1);
  }
});
test('起手成胡及强制下牌后成胡，禁止继续出牌；自摸选择阶段也不能绕过胡牌', () => {
  const g = scenario();
  g.players[0].hand = [0, 1, 2, 1, 6, 9, 10, 11, 12, 11, 16, 19, 3, 3, 3, 14, 14, 14, 5, 6, 7];
  assert.equal(g.mustHu(), true);
  assert.equal(g.discard(0), false);
  assert.equal(g.hu(), true);
  const draw = scenario();
  draw.minimum=0; draw.players[0].hand=[1,2,5,6,7]; draw.players[0].melds=sixGroups().slice(0,5);
  draw.phase='drawChoice'; draw.drawn={player:0, card:0, public:true};
  assert.ok(draw.drawChiOptions().length);
  assert.equal(draw.keepDraw(), false);
  assert.equal(draw.rejectDraw(), false);
  assert.equal(draw.hu(), true);
});
function fiveScoringGroups() {
  return [meld([0, 1, 2]), meld([1, 6, 9]), meld([10, 11, 12]), meld([11, 16, 19]), meld([13, 14, 15])];
}
function waitingWithThreeEights(type) {
  return type === 'hand' ? { hand: [7, 7, 7, 5, 6], melds: fiveScoringGroups() } : { hand: [5, 6], melds: [...fiveScoringGroups(), meld([7, 7, 7], type)] };
}
test('破扫胡：三个小8加小6小7，别人摸小8可先按678胡，不强迫先开舵', () => {
  for (const type of ['peng', 'sao', 'hand']) {
    const g = scenario(), ready = waitingWithThreeEights(type);
    Object.assign(g.players[1], ready);
    g.players[0].hand = [2, 8, 18];
    g.phase = 'draw'; g.deck = [0, 7];
    g.draw();
    assert.equal(g.offer().type, 'hu');
    assert.equal(g.offer().who, 1);
    assert.ok(g.offer().win.groups.some(cards => cards.join() === '5,6,7'));
    assert.equal(g.offer().win.upgrade, undefined, '这次胡牌不能误计成四张升级');
    assert.equal(g.offer().win.breakSao, true);
    g.respond('hu');
    assert.equal(g.result.winner, 1);
    assert.equal(g.result.how, '破扫胡');
    assert.ok(g.logs[0].includes('破扫胡'));
    assert.equal(g.players[1].melds.some(m => m.cards.length === 4), false);
    if (type !== 'hand') assert.equal(g.players[1].melds.at(-1).type, type);
  }
});
test('扫穿先于胡：暗组三个小8自摸第四张必须锁成四张，不能拆出678胡', () => {
  for(const from of [0,1,2]) for(const type of ['sao','hand']) {
    const g=scenario(), ready=waitingWithThreeEights(type), own=g.players[from];
    Object.assign(own,ready);
    assert.ok(winningHand([...ready.hand,7],ready.melds,10),'旧的拆扫分组本来可以胡');
    assert.equal(winningOnCard(own,7,10,'draw',true),null,'未完成扫穿时不能直接胡');
    g.active=from;g.phase='draw';g.deck = [0, 7];g.draw();
    assert.equal(g.offer(),null);assert.equal(g.drawn,null);
    assert.equal(own.melds.at(-1).type,'saochuan');assert.deepEqual(own.melds.at(-1).cards,[7,7,7,7]);
    assert.deepEqual(own.hand,[5,6]);assert.equal(g.selfWin(),null);assert.equal(g.hu(),false);
    assert.equal(g.lastDraw.public,false);assert.equal(g.respond('hu'),false);
    if(from!==0)assert.equal(g.logs.some(line=>line.includes('小8')),false);
  }
});

test('胡仍优先于明开舵：明碰三张自摸第四张可按678胡，确认前保持原明碰', () => {
  for(const from of [0,1,2]) {
    const g=scenario(),own=g.players[from];Object.assign(own,waitingWithThreeEights('peng'));
    const before=JSON.stringify(own);g.active=from;g.phase='draw';g.deck = [0, 7];g.draw();
    assert.equal(g.offer().who,from);assert.equal(g.offer().type,'hu');assert.equal(g.offer().win.skipOpen,true);
    assert.equal(g.drawn.public,true);assert.equal(JSON.stringify(own),before);
    assert.equal(g.respond('pass'),false);assert.equal(g.keepDraw(),false);assert.equal(g.rejectDraw(),false);
    assert.equal(g.respond('hu'),true);assert.equal(g.result.skipOpen,true);assert.equal(g.result.how,'自摸');
    assert.ok(g.result.groups.some(cards=>cards.join()==='5,6,7'));
    assert.equal(own.melds.at(-1).type,'peng');assert.equal(own.melds.at(-1).cards.length,3);
  }
});

test('先扫穿再胡：三家、大小字、手上暗刻与暗组均实际升级，按扫穿胡数结算', () => {
  for(const from of [0,1,2]) for(const type of ['sao','hand']) for(const card of [7,17]) {
    const g=scenario(),own=g.players[from];
    own.hand=type==='hand'?[card,card,card,13,13]:[13,13];
    own.melds=[...fiveScoringGroups(),...(type==='hand'?[]:[meld([card,card,card],type)])];
    const fixed=own.melds.length;g.active=from;g.phase='draw';g.deck = [0, card];g.draw();
    assert.equal(g.offer(),null);assert.equal(g.drawn,null);assert.equal(g.phase,'discard');
    assert.equal(own.melds.length,fixed+Number(type==='hand'));assert.equal(own.melds.at(-1).type,'saochuan');
    assert.equal(own.melds.at(-1).cards.length,4);assert.equal(g.selfWin().hu,card<10?27:30);
    assert.equal(g.discard(13),false);assert.equal(g.hu(),true);assert.equal(g.result.how,'自摸');
    assert.equal(g.result.skipOpen,undefined);assert.equal(g.result.skipSao,undefined);
    assert.equal(physicalSize(own),waitingSize(own)+1);
    assert.equal([...own.melds,...g.result.groupMelds].reduce((n,m)=>n+meldHu(m),0),g.result.hu);
    assert.ok(g.logs.some(line=>line.includes('暗扫下牌')));
  }
});

test('第二副四张仍先扫穿，不能靠免扫豁免把原本678分组算成胡', () => {
  const g=scenario();
  g.players[0].melds=[meld([14,14,14,14],'saochuan'),meld([7,7,7],'sao'),...fiveScoringGroups().slice(0,3)];
  g.players[0].hand=[5,6,11,11];g.phase='draw';g.deck = [0, 7];g.draw();
  assert.equal(g.offer(),null);assert.equal(g.result,null);assert.equal(g.active,1);assert.equal(g.phase,'draw');
  assert.equal(g.players[0].melds.filter(m=>m.cards.length===4).length,2);assert.equal(g.hu(),false);
});

test('明碰自摸第四张不能胡时仍明开舵，明暗升级均不能借胡数不足绕过强制动作', () => {
  for(const type of ['peng','sao']) {
    const g=scenario();g.minimum=15;
    g.players[0].melds=[meld([7,7,7],type),...[[2,3,4],[3,4,5],[10,10,0],[13,14,15],[16,17,18]].map(cards=>meld(cards))];
    g.players[0].hand=[13,13];g.phase='draw';g.deck = [0, 7];g.draw();
    assert.equal(g.offer(),null);assert.equal(g.players[0].melds[0].type,type==='peng'?'kaiduo':'saochuan');
    assert.equal(g.players[0].melds[0].cards.length,4);assert.equal(g.selfWin(),null);
  }
});

test('人为切入自摸选择阶段也不能跳过扫或扫穿；明碰第四张仍可免开舵胡', () => {
  for(const type of ['sao','peng']) {
    const g=scenario();g.players[0].hand=[13,13];g.players[0].melds=[...fiveScoringGroups(),meld([7,7,7],type)];
    g.phase='drawChoice';g.drawn={player:0,card:7,public:type==='peng'};g.lastDraw={...g.drawn};
    if(type==='sao') {assert.equal(g.selfWin(),null);assert.equal(g.hu(),false);g.resolveDraw();assert.equal(g.hu(),true);}
    else {assert.equal(g.selfWin().skipOpen,true);assert.equal(g.hu(),true);assert.equal(g.result.skipOpen,true);}
  }
});

function waitingWithTwoEights() {
  return {hand:[7,7,5,6],melds:[meld([14,14,14,14],'saochuan'),...fiveScoringGroups().slice(0,4)]};
}

test('扫先于胡：两个小8加小6小7，自摸第三张先暗起，不能拆678和一对8胡', () => {
  for(const passed of [false,true]) {
    const g=scenario(),own=g.players[0];Object.assign(own,waitingWithTwoEights());
    assert.ok(winningHand([...own.hand,7],own.melds,10));
    if(passed)g.passOpportunity(0,7,'peng');
    g.phase='draw';g.deck = [0, 7];g.draw();
    assert.equal(g.offer(),null);assert.equal(g.drawn,null);assert.deepEqual(own.hand,[5,6]);
    assert.equal(own.melds.at(-1).type,'sao');assert.equal(!!own.melds.at(-1).guosao,passed);
    assert.equal(g.selfWin(),null);assert.equal(g.hu(),false);assert.equal(g.respond('hu'),false);
    assert.equal(g.lastDraw.public,passed);
  }
});

test('两个小8加小6小7：别人摸小8仍可先按678加一对8胡', () => {
  const g=scenario();Object.assign(g.players[1],waitingWithTwoEights());
  g.players[0].hand=[2,8,18];g.phase='draw';g.deck = [0, 7];g.draw();
  assert.equal(g.offer().type,'hu');assert.equal(g.offer().who,1);
  assert.ok(g.offer().win.groups.some(cards=>cards.join()==='5,6,7'));
  assert.ok(g.offer().win.groups.some(cards=>cards.join()==='7,7'));g.respond('hu');assert.equal(g.result.winner,1);
});

test('先扫后胡：三家大小字及过扫均先下牌，别家不得截胡，胡数按固定组合计算', () => {
  for(const from of [0,1,2]) for(const card of [7,17]) for(const passed of [false,true]) {
    const g=scenario(),own=g.players[from],other=g.players[(from+1)%3];
    own.hand=[card,card];own.melds=sixGroups().map(m=>m.cards.includes(card)?meld([0,1,2]):m);
    own.discardHistory=[{card,source:'hand',claimed:true}];if(passed)g.passOpportunity(from,card,'peng');
    other.hand=[card-2,card-1];other.melds=sixGroups().map(m=>m.cards.includes(card)?meld([0,1,2]):m);
    assert.ok(winningOnCard(other,card,10,'draw'));const beforeOther=JSON.stringify(other),fixed=own.melds.length;
    g.active=from;g.phase='draw';g.deck = [0, card];g.draw();
    assert.equal(g.pending,null);assert.equal(g.drawn,null);assert.equal(g.offer(),null);assert.equal(own.melds.length,fixed+1);
    const m=own.melds.at(-1);assert.equal(m.type,'sao');assert.equal(!!m.guosao,passed);assert.equal(meldHu(m),passed?0:card<10?3:6);
    assert.equal(g.lastDraw.public,passed);assert.equal(g.respond('hu'),false);assert.equal(g.respond('pass'),false);
    assert.equal(g.discard(card),false);assert.equal(g.mustHu(),true);
    if(from!==0&&!passed)assert.equal(g.logs.some(s=>s.includes(card===7?'小8':'大捌')),false);
    assert.equal(g.hu(),true);assert.equal(g.result.winner,from);assert.equal(g.result.skipSao,undefined);
    assert.equal(physicalSize(own),waitingSize(own)+1);
    assert.equal([...own.melds,...g.result.groupMelds].reduce((n,m)=>n+meldHu(m),0),g.result.hu);
    assert.equal(JSON.stringify(other),beforeOther);
  }
});

test('先扫后的总胡数不足仍不能胡，过扫亮一张且该过碰组不计胡息', () => {
  const zero=[[2,3,4],[3,4,5],[0,0,10],[13,14,15],[11,12,13],[1,11,11]].map(cards=>meld(cards));
  for(const card of [7,17]) for(const passed of [false,true]) {
    const g=scenario();g.players[0].hand=[card,card];g.players[0].melds=zero.map(m=>meld(m.cards.slice()));
    if(passed)g.passOpportunity(0,card,'peng');g.phase='draw';g.deck = [0, card];g.draw();
    const m=g.players[0].melds.at(-1);assert.equal(m.type,'sao');assert.deepEqual(m.cards,[card,card,card]);
    assert.equal(!!m.guosao,passed);assert.equal(g.lastDraw.public,passed);assert.equal(g.offer(),null);
    assert.equal(g.hu(),false);assert.equal(g.keepDraw(),false);assert.equal(g.rejectDraw(),false);
  }
});

test('自摸选择阶段第三张不能直接胡或改吃，必须先按扫锁定', () => {
  const g=scenario();Object.assign(g.players[0],waitingWithTwoEights());
  g.phase='drawChoice';g.drawn={player:0,card:7,public:false};g.lastDraw={...g.drawn};
  assert.equal(g.selfWin(),null);assert.equal(g.hu(),false);g.resolveDraw();
  assert.equal(g.players[0].melds.at(-1).type,'sao');assert.equal(g.selfWin(),null);
});

test('自己手有两个小8，别人摸出小8必须是明牌，不能暗起到任何人的两个里', () => {
  const g = scenario();
  g.players[0].hand = [7, 7, 2];
  g.players[1].hand = [5, 6, 9];
  g.active = 1; g.phase = 'draw'; g.deck = [0, 7];
  g.draw();
  assert.equal(g.phase, 'claim');
  assert.equal(g.offer().type, 'peng');
  assert.equal(g.offer().who, 0);
  assert.equal(g.drawn.player, 1);
  assert.equal(g.drawn.public, true);
  assert.equal(g.lastDraw.public, true);
  assert.equal(g.players[0].melds.length, 0);
  assert.equal(g.players[1].melds.length, 0);
  assert.ok(g.logs[0].includes('小8（明牌）'));
  assert.equal(g.respond('pass'), true, '先处理别家的碰，过碰后摸牌者才能自摸吃');
  assert.equal(g.phase, 'drawChoice');
  assert.equal(g.keepDraw(), true);
  assert.deepEqual(g.players[1].melds[0], { type: 'chi', cards: [5, 6, 7], leadCard: 7, source: 'draw' });
  assert.deepEqual(g.players[0].hand, [7, 7, 2]);
});
test('真正自己摸到第三张仍可暗起，电脑暗起不泄露摸牌面', () => {
  for (const who of [0, 1]) {
    const g = scenario();
    g.players[who].hand = [7, 7, ...Array.from({ length: 20 }, (_, c) => c).filter(c => c !== 7).slice(0, 18)];
    g.active = who; g.phase = 'draw'; g.deck = [0, 7];
    g.draw();
    assert.equal(g.drawn, null);
    assert.equal(g.lastDraw.public, false);
    assert.deepEqual(g.players[who].melds[0], meld([7, 7, 7], 'sao'));
    if (who === 1) assert.equal(g.logs.some(line => line.includes('小8')), false);
  }
});
test('自摸大玖或小8暗起、暗扫、过扫优先，其他家即使牌型能胡也不能截胡', () => {
  for (const card of [7, 18]) {
    for (const from of [0, 1, 2]) {
      for (const offset of [1, 2]) {
        for (const kind of ['sao', 'saochuan', 'handQuad', 'guosao']) {
          const g = scenario(), who = (from + offset) % 3;
          const own = g.players[from], other = g.players[who];
          g.minimum = 0;
          own.hand = kind === 'saochuan' ? [0] : kind === 'handQuad' ? [card, card, card, 0] : [card, card, 0];
          if (kind === 'saochuan') own.melds = [meld([card, card, card], 'sao')];
          if (kind === 'guosao') g.passOpportunity(from, card, 'peng');
          other.hand = [card - 2, card - 1];
          other.melds = sixGroups().map(m => m.cards.includes(card) ? meld([0, 1, 2]) : m);
          assert.ok(winningOnCard(other, card, 0, 'draw'), '确认别人原本可以用来牌凑顺子胡');
          const before = JSON.stringify(other);
          g.active = from; g.phase = 'draw'; g.deck = [0, card];
          g.draw();
          assert.equal(g.offer(), null);
          assert.equal(g.pending, null);
          assert.equal(g.result, null);
          assert.equal(g.drawn, null);
          assert.equal(g.last, null, '扫的来牌不能成为被别人接走的牌');
          assert.equal(JSON.stringify(other), before, '其他家的手牌及过牌记录均不能改变');
          const m = own.melds[0];
          assert.equal(m.type, ['saochuan', 'handQuad'].includes(kind) ? 'saochuan' : 'sao');
          assert.equal(m.cards.length, ['saochuan', 'handQuad'].includes(kind) ? 4 : 3);
          assert.equal(!!m.guosao, kind === 'guosao');
          assert.equal(g.lastDraw.public, kind === 'guosao', '只有过扫亮一张，其余扫不亮');
          if (from !== 0 && kind !== 'guosao') assert.equal(g.logs.some(line => line.includes(card === 18 ? '大玖' : '小8')), false);
          assert.equal(g.respond('hu'), false, '不能绕过先扫规则调用响应胡牌');
          assert.equal(g.respond('pass'), false, '暗起、暗扫、过扫都不能选择放弃');
          assert.equal(g.keepDraw(), false);
          assert.equal(g.rejectDraw(), false);
          assert.equal(g.discard(card), false, '已强制下牌的同牌不能再从手牌打出');
        }
      }
    }
  }
});
test('自摸第三张先暗起再判胡，其他家不能抢走暗摸牌', () => {
  const g=scenario();g.players[0].hand=[18,18];
  g.players[0].melds=sixGroups().map(m=>m.cards.includes(18)?meld([0,1,2]):m);
  g.players[1].hand=[16,17];g.players[1].melds=sixGroups().map(m=>m.cards.includes(18)?meld([0,1,2]):m);
  g.phase='draw';g.deck = [0, 18];g.draw();
  assert.equal(g.active,0);assert.equal(g.players[0].melds.length,7);assert.equal(g.offer(),null);
  assert.equal(g.mustHu(),true);assert.equal(g.discard(18),false);assert.equal(g.respond('hu'),false);
  assert.equal(g.hu(),true);assert.equal(g.result.winner,0);assert.equal(g.result.how,'自摸');
});

test('自摸明碰第四张仍亮牌，别人合法胡牌优先于本家明开舵', () => {
  const g = scenario();
  g.minimum = 0;
  g.players[0].hand = [0];
  g.players[0].melds = [meld([18, 18, 18], 'peng')];
  g.players[1].hand = [16, 17];
  g.players[1].melds = sixGroups().map(m => m.cards.includes(18) ? meld([0, 1, 2]) : m);
  g.phase = 'draw'; g.deck = [0, 18];
  g.draw();
  assert.equal(g.drawn.public, true);
  assert.equal(g.offer().who, 1);
  assert.equal(g.offer().type, 'hu');
  g.respond('hu');
  assert.equal(g.result.winner, 1);
  assert.equal(g.players[0].melds[0].type, 'peng');
});
test('自己的暗起三张自摸第四张仍为暗扫，明碰三张自摸第四张则明开舵', () => {
  for (const type of ['sao', 'peng']) {
    const g = scenario();
    g.players[1].hand = Array.from({ length: 20 }, (_, c) => c).filter(c => c !== 7).slice(0, 17);
    g.players[1].melds = [meld([7, 7, 7], type)];
    g.active = 1; g.phase = 'draw'; g.deck = [0, 7];
    g.draw();
    assert.equal(g.players[1].melds[0].type, type === 'sao' ? 'saochuan' : 'kaiduo');
    assert.equal(g.lastDraw.public, type === 'peng');
    assert.equal(g.logs.some(line => line.includes('小8（明牌）')), type === 'peng');
  }
});
