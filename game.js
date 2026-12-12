/* 桂林字牌基础版：纯本地规则与牌局引擎，无外部依赖。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Zipai = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const NAMES = ['你', '电脑甲', '电脑乙'];
  const rank = c => c % 10 + 1;
  const big = c => c >= 10;
  const face = c => big(c) ? '壹贰叁肆伍陆柒捌玖拾'[c % 10] : String(rank(c));
  const label = c => (big(c) ? '大' : '小') + face(c);
  const sorted = cards => cards.slice().sort((a, b) => a - b);
  function leadFirst(cards, lead) {
    const ordered = sorted(cards), index = ordered.indexOf(lead);
    if (index >= 0) ordered.unshift(...ordered.splice(index, 1));
    return ordered;
  }
  function counts(cards) {
    const out = Array(20).fill(0);
    cards.forEach(c => out[c]++);
    return out;
  }
  function remove(cards, card) {
    const index = cards.indexOf(card);
    if (index < 0) throw new Error('牌不在手中：' + label(card));
    cards.splice(index, 1);
  }
  function sequenceHu(cards) {
    const a = sorted(cards);
    if (a.every(c => big(c) === big(a[0]))) {
      const r = a.map(rank).join(',');
      if (r === '1,2,3' || r === '2,7,10') return big(a[0]) ? 6 : 3;
    }
    return 0;
  }
  // 不含刻子：同大小连续数、二七十、同数大小字搭配（绞牌）。
  const SEQUENCES = [];
  for (let suit = 0; suit < 2; suit++) {
    for (let start = 0; start < 8; start++) {
      SEQUENCES.push([start + suit * 10, start + 1 + suit * 10, start + 2 + suit * 10]);
    }
    SEQUENCES.push([1 + suit * 10, 6 + suit * 10, 9 + suit * 10]);
  }
  for (let n = 0; n < 10; n++) {
    SEQUENCES.push([n, n, n + 10], [n, n + 10, n + 10]);
  }
  function chiOptions(hand, card) {
    const available = counts(hand);
    return SEQUENCES.filter(group => {
      if (!group.includes(card)) return false;
      const needed = group.slice();
      needed.splice(needed.indexOf(card), 1);
      const need = counts(needed);
      return need.every((n, i) => n <= available[i]);
    }).map(group => group.slice());
  }
  // 一次吃牌的完整方案：主吃消耗外来牌，余下同牌须逐组下火。
  function chiPlans(hand, card) {
    const plans = [], seen = new Set();
    function finish(rest, groups) {
      if (!rest.includes(card)) {
        if (!rest.length) return; // 下完后仍须有一张散牌可打；直接成胡走胡牌入口。
        const fires = groups.slice(1).sort((a, b) => a.join(',').localeCompare(b.join(',')));
        const all = [groups[0], ...fires];
        const key = all.map(g => g.join(',')).join('|');
        if (!seen.has(key)) { seen.add(key); plans.push({ groups: all }); }
        return;
      }
      for (const group of SEQUENCES.filter(g => g.includes(card))) {
        const need = counts(group), available = counts(rest);
        if (need.some((n, i) => n > available[i])) continue;
        const next = rest.slice();
        group.forEach(c => remove(next, c));
        finish(next, [...groups, group.slice()]);
      }
    }
    for (const group of chiOptions(hand, card)) {
      const rest = hand.slice(), needed = group.slice();
      needed.splice(needed.indexOf(card), 1);
      needed.forEach(c => remove(rest, c));
      finish(rest, [group]);
    }
    return plans;
  }
  function layChi(player, card, plan, source) {
    const needed = plan.groups.flat();
    needed.splice(needed.indexOf(card), 1);
    needed.forEach(c => remove(player.hand, c));
    plan.groups.forEach((group, index) => player.melds.push({ type: 'chi', cards: sorted(group), leadCard: card, ...(source === 'draw' ? { source } : {}), ...(index ? { fire: true } : {}) }));
  }
  function meldHu(meld) {
    if (meld.noHu && ['sao', 'peng'].includes(meld.type)) return 0;
    if (meld.type === 'saochuan') return big(meld.cards[0]) ? 12 : 9;
    if (meld.type === 'kaiduo') return big(meld.cards[0]) ? 9 : 6;
    if (meld.type === 'peng') return big(meld.cards[0]) ? 3 : 1;
    if (meld.type === 'sao') return big(meld.cards[0]) ? 6 : 3;
    return sequenceHu(meld.cards);
  }
  const groupedMeld = cards => ({ type: cards.length === 2 ? 'jiang' : (cards.every(c => c === cards[0]) ? 'sao' : 'chi'), cards: cards.slice() });
  // 对剩余手牌完整分解，取胡数最高的合法组合，而非贪心取第一个组合。
  function winningHand(hand, melds = [], minimum = 10) {
    const quads = quadCount(melds);
    if (melds.length > 7 || hand.length + melds.reduce((n, m) => n + m.cards.length, 0) !== 21 + Math.max(0, quads - 1)) return null;
    const fixedPairs = melds.filter(m => m.cards.length === 2).length;
    if (fixedPairs > 1 || (fixedPairs && !quads)) return null;
    const cc = counts(hand);
    const memo = new Map();
    function solve(pairNeeded) {
      const key = cc.join('') + ':' + pairNeeded;
      if (memo.has(key)) return memo.get(key);
      const first = cc.findIndex(n => n > 0);
      if (first < 0) return pairNeeded ? null : { hu: 0, groups: [] };
      let best = null;
      const candidates = SEQUENCES.filter(g => g.includes(first));
      if (cc[first] >= 3) candidates.unshift([first, first, first]);
      if (pairNeeded && cc[first] >= 2) candidates.unshift([first, first]);
      for (const g of candidates) {
        const need = counts(g);
        if (need.some((n, i) => n > cc[i])) continue;
        g.forEach(c => cc[c]--);
        const tail = solve(pairNeeded && g.length !== 2);
        g.forEach(c => cc[c]++);
        if (!tail) continue;
        const triple = g.length === 3 && g[0] === g[1] && g[1] === g[2];
        const points = triple ? (big(g[0]) ? 6 : 3) : sequenceHu(g);
        if (!best || points + tail.hu > best.hu) {
          best = { hu: points + tail.hu, groups: [g.slice(), ...tail.groups] };
        }
      }
      memo.set(key, best);
      return best;
    }
    const result = solve(quads > 0 && !fixedPairs);
    if (!result || result.groups.length + melds.length !== 7) return null;
    const hu = result.hu + melds.reduce((sum, m) => sum + meldHu(m), 0);
    return hu >= minimum ? { hu, groups: result.groups, groupMelds: result.groups.map(groupedMeld) } : null;
  }
  const quadCount = melds => melds.filter(m => m.cards.length === 4).length;
  const waitingSize = player => 20 + Math.max(0, quadCount(player.melds) - 1);
  const physicalSize = player => player.hand.length + player.melds.reduce((n, m) => n + m.cards.length, 0);
  function lockTriples(player) {
    const cc = counts(player.hand);
    for (let c = 0; c < 20; c++) {
      if (cc[c] >= 3) {
        const size = cc[c] === 4 ? 4 : 3;
        for (let i = 0; i < size; i++) remove(player.hand, c);
        player.melds.push({ type: size === 4 ? 'saochuan' : 'sao', cards: Array(size).fill(c) });
      }
    }
    player.hand.sort((a, b) => a - b);
  }
  function acceptForced(player, card) {
    const previous = player.melds.find(m => ['sao', 'peng'].includes(m.type) && m.cards[0] === card);
    if (previous) {
      previous.type = previous.type === 'sao' ? 'saochuan' : 'kaiduo';
      previous.cards.push(card);
      return previous.type;
    }
    const before = player.melds.length;
    player.hand.push(card);
    lockTriples(player);
    return player.melds.length > before ? player.melds[player.melds.length - 1].type : null;
  }
  function quadUpgrade(player, card, source, selfDraw = false) {
    const index = player.melds.findIndex(m => ['sao', 'peng'].includes(m.type) && m.cards[0] === card);
    if (index >= 0) {
      const m = player.melds[index];
      if (m.type === 'peng' && source !== 'draw') return null;
      return { index, type: m.type === 'sao' && source === 'draw' && selfDraw ? 'saochuan' : 'kaiduo' };
    }
    if (counts(player.hand)[card] === 3) return { index: -1, type: source === 'draw' && selfDraw ? 'saochuan' : 'kaiduo' };
    return null;
  }
  function forcedSelfDraw(player, card) {
    return counts(player.hand)[card] >= 2 || player.melds.some(m => ['sao', 'peng'].includes(m.type) && m.cards[0] === card);
  }
  function selfSweep(player, card) {
    return counts(player.hand)[card] >= 2 || player.melds.some(m => m.type === 'sao' && m.cards[0] === card);
  }
  function winningOnExternalCard(player, card, minimum) {
    // 逐个指定来牌所在组，手中对子接别人第三张按碰计胡，不能冒充暗刻。
    const available = counts(player.hand);
    const candidates = chiOptions(player.hand, card).map(cards => ({ type: 'chi', cards, leadCard: card }));
    if (available[card] >= 2) candidates.push({ type: 'peng', cards: [card, card, card], ...(Object.hasOwn(player.passedPeng || {}, card) ? { noHu: true } : {}) });
    if (quadCount(player.melds) && available[card]) candidates.push({ type: 'jiang', cards: [card, card] });
    let best = null;
    for (const incoming of candidates) {
      const hand = player.hand.slice(), needed = incoming.cards.slice();
      needed.splice(needed.indexOf(card), 1);
      needed.forEach(c => remove(hand, c));
      const win = winningHand(hand, [...player.melds, incoming], minimum);
      if (win && (!best || win.hu > best.hu)) {
        best = { ...win, groups: [incoming.cards.slice(), ...win.groups], groupMelds: [incoming, ...win.groupMelds] };
      }
    }
    return best;
  }
  function winningOnCard(player, card, minimum, source = 'hand', selfDraw = false) {
    // 黄金岛八一字牌：扫穿／扫 ＞ 胡 ＞ 开舵／碰 ＞ 吃。
    // 必须先实际锁定扫、扫穿，随后按新的手牌判断胡，不能拆扫凑顺子。
    if (selfDraw && selfSweep(player, card)) return null;
    const upgrade = quadUpgrade(player, card, source, selfDraw);
    // 别人摸/打出的牌可以先按普通分组胡，不强迫先升级原来的三个。
    const ordinary = selfDraw ? winningHand([...player.hand, card], player.melds, minimum) : winningOnExternalCard(player, card, minimum);
    if (!upgrade) return ordinary;
    const melds = player.melds.map(m => ({ ...m, cards: m.cards.slice() }));
    const hand = player.hand.slice();
    if (upgrade.index >= 0) {
      melds[upgrade.index].type = upgrade.type;
      melds[upgrade.index].cards.push(card);
    } else {
      for (let i = 0; i < 3; i++) remove(hand, card);
      melds.push({ type: upgrade.type, cards: Array(4).fill(card) });
    }
    const win = winningHand(hand, melds, minimum);
    const breakingSweep = ordinary && source === 'draw' && !selfDraw ? { ...ordinary, breakSao: true } : ordinary;
    const result = win && (!ordinary || win.hu > ordinary.hu) ? { ...win, ...(upgrade.index >= 0 ? { upgrade: upgrade.index } : { fromHand: true }), upgradeType: upgrade.type } : breakingSweep;
    return result && selfDraw ? { ...result, skipOpen: true } : result;
  }
  function applyWinningCard(player, card, win) {
    if (win.upgrade !== undefined) {
      const m = player.melds[win.upgrade];
      m.type = win.upgradeType;
      m.cards.push(card);
    } else if (win.fromHand) {
      for (let i = 0; i < 3; i++) remove(player.hand, card);
      player.melds.push({ type: win.upgradeType, cards: Array(4).fill(card) });
    } else player.hand.push(card);
    player.hand.sort((a, b) => a - b);
  }
  // 仅供显示的理牌：完整组合、对子、搭子、散牌；不锁定或移走手牌。
  function arrangeHand(hand) {
    const cc = counts(hand), memo = new Map();
    function solve() {
      const key = cc.join('');
      if (memo.has(key)) return memo.get(key);
      const first = cc.findIndex(n => n > 0);
      if (first < 0) return { score: 0, groups: [] };
      const options = [{ cards: [first], kind: '散牌', score: 0 }];
      if (cc[first] >= 2) options.push({ cards: [first, first], kind: '对子', score: 5 });
      if (cc[first] >= 3) options.push({ cards: [first, first, first], kind: '三张', score: 12 });
      for (const g of SEQUENCES.filter(g => g.includes(first))) {
        options.push({ cards: g, kind: new Set(g.map(rank)).size === 1 ? '绞牌' : (g.map(rank).join() === '2,7,10' ? '二七十' : '顺子'), score: 9 + sequenceHu(g) * 0.4 });
        for (const c of new Set(g)) if (c !== first) options.push({ cards: sorted([first, c]), kind: '搭子', score: 2 });
      }
      let best = null;
      for (const option of options) {
        const need = counts(option.cards);
        if (need.some((n, i) => n > cc[i])) continue;
        option.cards.forEach(c => cc[c]--);
        const tail = solve();
        option.cards.forEach(c => cc[c]++);
        const score = option.score + tail.score;
        if (!best || score > best.score) best = { score, groups: [{ kind: option.kind, cards: option.cards.slice() }, ...tail.groups] };
      }
      memo.set(key, best);
      return best;
    }
    const priority = { '三张': 0, '二七十': 1, '顺子': 2, '绞牌': 3, '对子': 4, '搭子': 5, '散牌': 6 };
    return solve().groups.sort((a, b) => priority[a.kind] - priority[b.kind] || a.cards[0] - b.cards[0]);
  }
  function handPotential(hand) {
    const cc = counts(hand);
    let score = 0;
    for (let c = 0; c < 20; c++) {
      if (cc[c] >= 2) score += (big(c) ? 9 : 7);
    }
    for (const g of SEQUENCES) {
      const need = counts(g);
      const have = need.reduce((n, value, c) => n + Math.min(value, cc[c]), 0);
      if (have >= 2) score += (have === 3 ? 3 : 0.9) + sequenceHu(g) * 0.12;
    }
    return score;
  }
  function chooseDiscard(hand) {
    let best = -Infinity;
    let card = hand[0];
    for (const c of new Set(hand)) {
      const rest = hand.slice();
      remove(rest, c);
      const score = handPotential(rest);
      if (score > best) { best = score; card = c; }
    }
    return card;
  }
  function chooseChi(hand, card, options) {
    let best = -Infinity, index = -1;
    options.forEach((plan, i) => {
      const rest = hand.slice(), need = plan.groups.flat();
      need.splice(need.indexOf(card), 1);
      need.forEach(c => remove(rest, c));
      if (rest.length) remove(rest, chooseDiscard(rest));
      const score = handPotential(rest) + plan.groups.reduce((n, group) => n + sequenceHu(group), 0) * 2;
      if (score > best) { best = score; index = i; }
    });
    if (index < 0) return -1;
    const chosen = options[index].groups.flat(), cc = counts(hand);
    chosen.splice(chosen.indexOf(card), 1);
    return !options[index].groups.some(group => sequenceHu(group)) && chosen.some(c => cc[c] >= 2) ? -1 : index;
  }
  class Game {
    constructor(options = {}) {
      this.minimum = [0, 10, 15].includes(Number(options.minimum)) ? Number(options.minimum) : 10;
      this.dealer = options.dealer ?? 0;
      this.players = NAMES.map(name => ({ name, hand: [], melds: [], discards: [], discardHistory: [], closed: false, revision: 0, passedChi: {}, passedPeng: {} }));
      this.deck = [];
      for (let c = 0; c < 20; c++) for (let j = 0; j < 4; j++) this.deck.push(c);
      const random = options.random || Math.random;
      for (let i = this.deck.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [this.deck[i], this.deck[j]] = [this.deck[j], this.deck[i]];
      }
      for (let n = 0; n < 20; n++) {
        for (let offset = 0; offset < 3; offset++) {
          this.players[(this.dealer + offset) % 3].hand.push(this.deck.pop());
        }
      }
      this.players[this.dealer].hand.push(this.deck.pop());
      this.players.forEach(p => lockTriples(p));
      // 第一副四张配一对将；第二副起各多一张，起手多副时从底牌补齐。
      this.players.forEach((p, i) => {
        while (physicalSize(p) < waitingSize(p) + Number(i === this.dealer) && this.deck.length) acceptForced(p, this.deck.pop());
      });
      this.active = this.dealer;
      this.phase = 'discard';
      this.pending = null;
      this.last = null;
      this.lastDraw = null;
      this.drawn = null;
      this.result = null;
      this.logs = [];
      this.turn = 0;
      this.log('新一局开始，' + NAMES[this.dealer] + '坐庄，先出牌。');
      this.message = NAMES[this.active] + '出牌';
    }
    log(text) { this.logs.unshift(text); this.logs = this.logs.slice(0, 60); }
    changed(who) {
      const p = this.players[who];
      p.revision++;
    }
    isBlocked(who, card, action = 'chi') {
      const p = this.players[who];
      if (action === 'hu') return false; // 胡牌依当前牌型与强制规则判断，不因此前出过牌一律禁止。
      if (action === 'chi') return Object.hasOwn(p.passedChi, card) || p.discardHistory.some(entry => entry.card === card);
      return p.passedChi[card] === p.revision || (action === 'peng' && this.hasPassedPeng(who, card));
    }
    hasPassedPeng(who, card) { return Object.hasOwn(this.players[who].passedPeng, card); }
    blockedCards(who, action = 'chi') { return Array.from({ length: 20 }, (_, c) => c).filter(c => this.isBlocked(who, c, action)); }
    passOpportunity(who, card, action) {
      const p = this.players[who];
      if (action === 'chi' || action === 'peng') p[action === 'chi' ? 'passedChi' : 'passedPeng'][card] = p.revision;
    }
    selfWin() {
      if (this.phase === 'drawChoice') {
        const p = this.players[this.active];
        return winningOnCard(p, this.drawn.card, this.minimum, 'draw', true);
      }
      if (this.phase !== 'discard') return null;
      const p = this.players[this.active];
      return winningHand(p.hand, p.melds, this.minimum);
    }
    draw() {
      if (this.phase !== 'draw') return false;
      if (!this.deck.length) {
        this.phase = 'over';
        this.result = { winner: null };
        this.message = '流局 · 牌堆已摸完';
        this.log('牌堆已摸完，本局流局。');
        return true;
      }
      const p = this.players[this.active];
      const card = this.deck.pop();
      this.lastDraw = { player: this.active, card };
      this.last = null;
      const from = this.active, order = [from, (from + 1) % 3, (from + 2) % 3], queue = [];
      const guosao = counts(p.hand)[card] === 2 && this.hasPassedPeng(from, card);
      const selfSao = selfSweep(p, card);
      const concealed = selfSao && !guosao;
      const publicDraw = !concealed;
      this.lastDraw.public = publicDraw;
      this.log(p.name + (publicDraw ? '摸出' + label(card) + '（明牌）。' : ('摸了一张牌' + (from === 0 ? '（' + label(card) + '）' : '') + '。')));
      this.drawn = { player: from, card, public: publicDraw };
      // 暗起、暗扫、过扫都先在本家下牌；过扫虽亮一张，也不能被别家胡。
      if (selfSao) {
        this.resolveDraw();
        return true;
      }
      for (const who of order) {
        const other = this.players[who];
        if (other.closed) continue;
        const win = winningOnCard(other, card, this.minimum, 'draw', who === from);
        if (win) queue.push({ who, type: 'hu', win });
      }
      for (const who of order.slice(1)) {
        if (this.players[who].closed) continue;
        const upgrade = quadUpgrade(this.players[who], card, 'draw');
        if (upgrade) queue.push({ who, type: 'kaiduo', meld: upgrade.index });
      }
      // 海底普通牌无胡、无强制下牌时直接流庄，不再吃碰后另打手牌。
      // 留在drawn中展示和统计这张底牌，不能凭空记成弃牌或改变原手牌。
      if (!this.deck.length && !queue.length && !forcedSelfDraw(p, card)) {
        this.phase = 'over';
        this.pending = null;
        this.result = { winner: null, reason: 'last-card' };
        this.message = '流庄 · 最后一张底牌无人胡';
        this.log('最后一张底牌无人可胡，且无需扫、扫穿或开舵，本局直接流庄，不再吃碰或出牌。');
        return true;
      }
      // 别家的碰牌优先于摸牌者自摸吃，不能等摸牌者先决定去留。
      for (const who of order.slice(1)) {
        if (!this.players[who].closed && !this.isBlocked(who, card, 'peng') && this.players[who].hand.length > 2 && counts(this.players[who].hand)[card] === 2) queue.push({ who, type: 'peng' });
      }
      // 上家刚摸出明牌时，本家已有碰的机会，也可改选完整吃牌与下火方案。
      const who = order[1];
      const options = queue.some(o => o.who === who && o.type === 'peng') && !this.isBlocked(who, card, 'chi') ? chiPlans(this.players[who].hand, card) : [];
      if (options.length) queue.push({ who, type: 'chi', options });
      if (queue.length) {
        this.pending = { from, card, source: 'draw', origin: 'draw', queue, index: 0 };
        this.phase = 'claim';
        this.nextClaim();
      } else this.resolveDraw();
      return true;
    }
    resolveDraw() {
      const { player: who, card } = this.drawn;
      this.active = who;
      const p = this.players[who];
      const forced = forcedSelfDraw(p, card);
      if (forced) {
        const guosao = this.hasPassedPeng(who, card) && counts(p.hand)[card] === 2;
        this.drawn = null;
        const kind = acceptForced(p, card);
        if (guosao) Object.assign(p.melds.find(m => m.type === 'sao' && m.cards[0] === card), { guosao: true, noHu: true });
        this.changed(this.active);
        if (kind) this.log(p.name + (guosao ? '过扫：' + label(card) + '，亮一张、暗下两张' : { sao: '暗起下牌', saochuan: '暗扫下牌', kaiduo: '明开舵下牌' }[kind]) + '。');
        this.afterForced();
      } else {
        this.phase = 'drawChoice';
        this.message = p.name + '选择吃牌下牌或直接打出摸牌';
      }
    }
    afterForced() {
      const p = this.players[this.active];
      if (physicalSize(p) <= waitingSize(p)) {
        this.log(p.name + '第二副起的四张成组，本次不出牌也不摸牌，轮到下家摸牌。');
        this.nextDraw(this.active);
      } else {
        this.phase = 'discard';
        this.message = p.name + '出牌';
        if (!p.hand.length && !this.selfWin()) {
          p.closed = true;
          this.log(p.name + '已下完全部组合但胡数不足，本局封手，不再摸吃碰。');
          this.nextDraw(this.active);
        }
      }
    }
    drawChiOptions() {
      if (this.phase !== 'drawChoice' || !this.drawn) return [];
      const p = this.players[this.active];
      if (forcedSelfDraw(p, this.drawn.card)) return [];
      return !this.isBlocked(this.active, this.drawn.card) ? chiPlans(p.hand, this.drawn.card) : [];
    }
    keepDraw(option = 0) {
      if (this.phase !== 'drawChoice' || !this.drawn) return false;
      if (this.selfWin()) return false;
      const plan = this.drawChiOptions()[option];
      if (!plan) return false;
      const p = this.players[this.active];
      layChi(p, this.drawn.card, plan, 'draw');
      this.changed(this.active);
      this.log(p.name + '自摸吃牌，明示下牌：' + leadFirst(plan.groups[0], this.drawn.card).map(label).join('、') + '。');
      for (const group of plan.groups.slice(1)) this.log(p.name + '下火：' + leadFirst(group, this.drawn.card).map(label).join('、') + '。');
      this.drawn = null;
      this.phase = 'discard';
      this.message = p.name + '出牌';
      return true;
    }
    rejectDraw() {
      if (this.phase !== 'drawChoice' || !this.drawn) return false;
      if (forcedSelfDraw(this.players[this.active], this.drawn.card)) return false;
      if (this.selfWin()) return false;
      const card = this.drawn.card;
      if (this.drawChiOptions().length) this.passOpportunity(this.active, card, 'chi');
      this.drawn = null;
      return this.publishDiscard(card, 'draw');
    }
    discard(card) {
      if (this.phase !== 'discard') return false;
      if (this.selfWin()) return false;
      const p = this.players[this.active];
      if (!p.hand.includes(card)) return false;
      remove(p.hand, card);
      this.changed(this.active);
      return this.publishDiscard(card, 'hand');
    }
    publishDiscard(card, source = 'hand') {
      const p = this.players[this.active];
      p.discards.push(card);
      p.discardHistory.push({ card, source, claimed: false });
      this.last = { from: this.active, card, source, origin: 'discard', claimed: false };
      this.lastDraw = null;
      this.turn++;
      this.log(p.name + (source === 'draw' ? '摸牌直接打出' : '从手牌打出') + label(card) + '。');
      const from = this.active;
      const order = [(from + 1) % 3, (from + 2) % 3];
      const queue = [];
      for (const who of order) {
        const other = this.players[who];
        if (other.closed) continue;
        const win = winningOnCard(other, card, this.minimum, source);
        if (win) queue.push({ who, type: 'hu', win });
      }
      for (const who of order) {
        if (this.players[who].closed) continue;
        const upgrade = quadUpgrade(this.players[who], card, source);
        if (upgrade) queue.push({ who, type: 'kaiduo', meld: upgrade.index });
      }
      for (const who of order) {
        if (!this.players[who].closed && !this.isBlocked(who, card, 'peng') && this.players[who].hand.length > 2 && counts(this.players[who].hand)[card] === 2) queue.push({ who, type: 'peng' });
      }
      const who = order[0];
      const options = !this.players[who].closed && !this.isBlocked(who, card) ? chiPlans(this.players[who].hand, card) : [];
      if (options.length) queue.push({ who, type: 'chi', options });
      this.pending = { from, card, source, origin: 'discard', queue, index: 0 };
      this.phase = 'claim';
      this.nextClaim();
      return true;
    }
    nextClaim() {
      const p = this.pending;
      if (p.index >= p.queue.length) {
        if (p.origin === 'draw') {
          this.pending = null;
          this.resolveDraw();
          return;
        }
        const from = p.from;
        this.pending = null;
        this.nextDraw(from);
        return;
      }
      const offer = p.queue[p.index];
      this.message = '等待' + NAMES[offer.who] + '回应';
    }
    nextDraw(from) {
      for (let offset = 1; offset <= 3; offset++) {
        const who = (from + offset) % 3;
        if (this.players[who].closed) continue;
        this.active = who;
        this.phase = 'draw';
        this.message = NAMES[who] + '摸牌';
        return;
      }
      this.phase = 'over';
      this.result = { winner: null, reason: 'closed' };
      this.message = '流局 · 所有人均已封手';
      this.log('所有人均已封手，本局流局。');
    }
    offer() { return this.phase === 'claim' ? this.pending.queue[this.pending.index] : null; }
    claimChiOptions() {
      const offer = this.offer();
      if (offer?.type === 'chi') return offer.options;
      // 同一家可在碰和完整吃/下火之间直接选择，不得越过别家的优先响应。
      if (offer?.type === 'peng') {
        const next = this.pending.queue[this.pending.index + 1];
        if (next?.type === 'chi' && next.who === offer.who) return next.options;
      }
      return [];
    }
    mustHu() { return this.offer()?.type === 'hu' || !!this.selfWin(); }
    takeDiscard(from, who, action) {
      const p = this.players[from];
      p.discards.pop();
      const entry = p.discardHistory[p.discardHistory.length - 1];
      if (entry) Object.assign(entry, { claimed: true, claimedBy: who, action });
      Object.assign(this.last, { claimed: true, claimedBy: who, action });
    }
    takePending(who, action) {
      const pending = this.pending;
      if (pending.origin === 'draw') {
        this.drawn = null;
        this.last = { from: pending.from, card: pending.card, source: 'draw', origin: 'draw', claimed: true, claimedBy: who, action };
      } else this.takeDiscard(pending.from, who, action);
    }
    respond(action, option = 0) {
      let offer = this.offer();
      if (!offer) return false;
      const pending = this.pending;
      if (action === 'chi' && offer.type === 'peng') {
        const options = this.claimChiOptions();
        if (!options[option]) return false;
        this.passOpportunity(offer.who, pending.card, 'peng');
        offer = { who: offer.who, type: 'chi', options };
      }
      if (action === 'pass') {
        if (offer.type === 'kaiduo' || this.mustHu()) return false;
        this.passOpportunity(offer.who, pending.card, offer.type);
        pending.index++;
        this.nextClaim();
        return true;
      }
      if (action !== offer.type) return false;
      const player = this.players[offer.who];
      if (action === 'hu') {
        this.takePending(offer.who, 'hu');
        applyWinningCard(player, pending.card, offer.win);
        this.changed(offer.who);
        this.last.claimed = true;
        this.lastDraw = null;
        const how = offer.win.breakSao ? '破扫胡' : (pending.origin === 'draw' ? (offer.who === pending.from ? '自摸' : '摸牌胡') : (pending.source === 'draw' ? '摸牌胡' : '接炮'));
        this.finish(offer.who, offer.win, how);
        return true;
      }
      if (action === 'kaiduo') {
        if (offer.meld >= 0) {
          const m = player.melds[offer.meld];
          m.type = 'kaiduo';
          m.cards.push(pending.card);
        } else {
          for (let i = 0; i < 3; i++) remove(player.hand, pending.card);
          player.melds.push({ type: 'kaiduo', cards: Array(4).fill(pending.card) });
        }
        this.takePending(offer.who, 'kaiduo');
        this.last.claimed = true;
        this.active = offer.who;
        this.changed(offer.who);
        this.log(player.name + '明开舵：' + label(pending.card) + '四张（' + (pending.source === 'draw' ? '接摸牌' : '接手牌打出') + '）。');
        this.pending = null;
        this.lastDraw = null;
        this.afterForced();
        return true;
      }
      const plan = action === 'peng' ? { groups: [[pending.card, pending.card, pending.card]] } : offer.options[option];
      if (!plan) return false;
      if (action === 'peng') {
        remove(player.hand, pending.card);
        remove(player.hand, pending.card);
        player.melds.push({ type: 'peng', cards: plan.groups[0] });
      } else layChi(player, pending.card, plan, 'discard');
      this.changed(offer.who);
      this.takePending(offer.who, action);
      this.last.claimed = true;
      this.log(player.name + (action === 'peng' ? '碰' : '吃') + '：' + leadFirst(plan.groups[0], pending.card).map(label).join('、') + '。');
      for (const group of plan.groups.slice(1)) this.log(player.name + '下火：' + leadFirst(group, pending.card).map(label).join('、') + '。');
      this.active = offer.who;
      this.pending = null;
      this.lastDraw = null;
      this.phase = 'discard';
      this.message = player.name + '出牌';
      return true;
    }
    hu() {
      const win = this.selfWin();
      if (!win) return false;
      if (this.phase === 'drawChoice') {
        applyWinningCard(this.players[this.active], this.drawn.card, win);
        this.changed(this.active);
        this.drawn = null;
      }
      const how = this.lastDraw ? '自摸' : (this.turn === 0 ? '起手胡' : '胡牌');
      this.finish(this.active, win, how);
      return true;
    }
    finish(winner, win, how) {
      this.result = { winner, hu: win.hu, groups: win.groups, groupMelds: win.groupMelds, how, ...(win.skipOpen ? { skipOpen: true } : {}) };
      this.phase = 'over';
      this.pending = null;
      this.message = NAMES[winner] + (how === '破扫胡' ? '破扫胡' : '胡牌') + ' · ' + win.hu + '胡';
      this.log(NAMES[winner] + how + (win.skipOpen ? '（免开舵）' : '') + '，共' + win.hu + '胡。本局结束。');
    }
    // 只执行一步，界面负责节奏；电脑出牌策略只读取自己的手牌。
    stepBot() {
      const offer = this.offer();
      if (offer) {
        if (offer.who === 0) return false;
        if (offer.type !== 'chi') return this.respond(offer.type);
        const index = chooseChi(this.players[offer.who].hand, this.pending.card, offer.options);
        return index < 0 ? this.respond('pass') : this.respond('chi', index);
      }
      if (this.active === 0 || this.phase === 'over') return false;
      if (this.phase === 'draw') return this.draw();
      if (this.phase === 'drawChoice') {
        if (this.selfWin()) return this.hu();
        const index = chooseChi(this.players[this.active].hand, this.drawn.card, this.drawChiOptions());
        return index < 0 ? this.rejectDraw() : this.keepDraw(index);
      }
      if (this.phase === 'discard') {
        if (this.selfWin()) return this.hu();
        return this.discard(chooseDiscard(this.players[this.active].hand));
      }
      return false;
    }
  }
  return { Game, rank, big, face, label, sorted, leadFirst, counts, chiOptions, chiPlans, meldHu, sequenceHu, winningHand, chooseDiscard, handPotential, arrangeHand, quadCount, waitingSize, physicalSize, quadUpgrade, winningOnCard, NAMES };
});
