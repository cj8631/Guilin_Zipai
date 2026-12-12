(function () {
  'use strict';
  const { Game, rank, big, face, label, leadFirst, meldHu, arrangeHand, NAMES } = window.Zipai;
  const $ = id => document.getElementById(id);
  let game, timer = null, selectedIndex = null;
  let arrangement = 'size', arrangementKey = '';
  let layout = new window.ZipaiHandLayout(), selectedId = null, dragging = null, suppressClickUntil = 0;
  let celebration = null, celebratedGame = null;
  let previousView = null, flight = null;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const kind = { sao: '暗起', saochuan: '暗扫', kaiduo: '明开舵', peng: '碰', chi: '吃', hu: '胡', jiang: '将' };

  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function tile(card, button = false, hidden = false) {
    const el = node(button ? 'button' : 'span', 'tile');
    if (hidden) {
      el.classList.add('hidden-tile');
      el.append(node('span', 'num', '暗'));
      el.setAttribute('aria-label', '隐藏的扫牌');
      return el;
    }
    if (big(card)) el.classList.add('big');
    el.dataset.value = card;
    if ([2, 7, 10].includes(rank(card))) el.classList.add('red');
    el.append(node('span', 'suit', big(card) ? '大' : '小'), node('span', 'num', face(card)));
    el.setAttribute('aria-label', label(card));
    if (!button) el.title = label(card);
    return el;
  }
  function meldView(meld, hidden = false, index) {
    const el = node('div', 'meld');
    const guosao = meld.type === 'sao' && meld.guosao;
    const title = guosao ? '过扫' : (meld.fire ? '下火' : (meld.type === 'chi' && meld.source === 'draw' ? '自摸吃' : (kind[meld.type] || '组')));
    el.dataset.meld = meld.type;
    if (guosao) el.dataset.guosao = 'true';
    if (index !== undefined) el.dataset.meldIndex = index;
    if (meld.source) el.dataset.source = meld.source;
    if (meld.fire) el.dataset.fire = 'true';
    if (meld.leadCard !== undefined) el.dataset.leadCard = meld.leadCard;
    el.append(node('span', 'meld-label', title + (hidden ? '' : ' ' + meldHu(meld) + '胡')));
    const displayed = meld.leadCard !== undefined ? leadFirst(meld.cards, meld.leadCard) : meld.cards;
    displayed.forEach((c, i) => {
      const card = tile(c, false, hidden && !(guosao && i === 0));
      if (guosao && i === 0) card.title = label(c) + ' · 过扫亮牌';
      if (!hidden && i === 0 && meld.leadCard !== undefined) card.title = label(c) + (meld.fire ? ' · 下火同牌' : ' · 本组吃进的牌');
      el.append(card);
    });
    return el;
  }
  function winningGroups(who) {
    return game.phase === 'over' && game.result.winner === who ? game.result.groupMelds : null;
  }
  function winningGroupView(meld, index) {
    const el = meldView(meld);
    el.dataset.winningGroup = index;
    return el;
  }
  function revealedHandView(player, who) {
    const area = node('section', 'revealed-hand');
    area.dataset.revealedHand = who;
    area.setAttribute('aria-label', player.name + '的最终手牌');
    area.append(node('div', 'discard-title', '剩余手牌 · ' + player.hand.length + ' 张'));
    const cards = node('div', 'discard-cards mini');
    player.hand.forEach(c => cards.append(tile(c)));
    if (!player.hand.length) cards.append(node('span', 'empty', '无剩余手牌'));
    area.append(cards);
    return area;
  }
  function discardView(player, who) {
    const area = node('section', 'player-discards');
    area.dataset.discardsFor = who;
    area.setAttribute('aria-label', player.name + '的已出牌');
    const taken = player.discardHistory.filter(entry => entry.claimed).length;
    const heading = node('div', 'discard-title');
    heading.append(node('span', '', '已出牌 · ' + player.discardHistory.length + ' 张'));
    if (taken) heading.append(node('small', '', '虚线牌已被取走 · ' + taken + ' 张'));
    const cards = node('div', 'discard-cards mini');
    if (!player.discardHistory.length) cards.append(node('span', 'empty', '暂无出牌'));
    for (const [index, entry] of player.discardHistory.entries()) {
      const el = tile(entry.card);
      el.dataset.discardCard = entry.card;
      el.dataset.discardIndex = index;
      el.dataset.cardSource = entry.source;
      el.title = label(entry.card) + ' · ' + (entry.source === 'draw' ? '摸牌直接打出' : '手牌打出');
      if (entry.claimed) {
        el.classList.add('claimed');
        el.title = label(entry.card) + ' · 已被' + NAMES[entry.claimedBy] + (kind[entry.action] || '取走');
        el.setAttribute('aria-label', el.title);
      }
      cards.append(el);
    }
    area.append(heading, cards);
    return area;
  }
  function currentView(who) {
    const area = node('div', 'player-current');
    area.dataset.currentPlayer = who;
    area.setAttribute('aria-label', NAMES[who] + '的当前出牌区');
    const caption = node('div', 'current-caption');
    if (game.last && game.last.from === who && !game.last.claimed) {
      area.dataset.event = 'discard';
      caption.append(node('strong', '', game.last.source === 'draw' ? '摸牌打出' : '手牌打出'), node('small', '', '等待接牌'));
      area.append(caption, tile(game.last.card));
    } else if (game.drawn?.player === who) {
      area.dataset.event = 'draw';
      area.dataset.public = String(game.drawn.public);
      caption.append(node('strong', '', who === 0 ? '你摸到' : (game.drawn.public ? '刚摸出' : '已摸牌')), node('small', '', game.result?.reason === 'last-card' ? '最后一张 · 已流庄' : (game.phase === 'claim' ? '等待接牌回应' : '等待处理')));
      area.append(caption, tile(game.drawn.card, false, who !== 0 && !game.drawn.public));
    } else if (game.last?.claimed && game.last.from === who && game.last.claimedBy === who) {
      caption.append(node('strong', '', '自摸胡牌'), node('small', '', '胡牌已结算'));
      area.append(caption);
    } else if (game.last?.claimed && game.last.from === who) {
      caption.append(node('strong', '', game.last.origin === 'draw' ? '摸出的牌已被接走' : '刚出的牌已被取走'), node('small', '', NAMES[game.last.claimedBy] + ' · ' + kind[game.last.action]));
      area.append(caption);
    } else if (game.last?.claimed && game.last.claimedBy === who) {
      caption.append(node('strong', '', kind[game.last.action] + ' · 已下牌'), node('small', '', '来自' + NAMES[game.last.from]));
      area.append(caption);
    } else {
      caption.append(node('small', '', game.phase === 'over' ? '本局已结束' : '本家出牌区'));
      area.append(caption);
    }
    return area;
  }
  function playerRoot(who) { return who === 0 ? document.querySelector('.self') : $('player-' + who); }
  function snapshot() {
    return { game, turn: game.turn, last: game.last ? { ...game.last } : null, drawn: game.drawn ? { ...game.drawn } : null, players: game.players.map(p => ({ history: p.discardHistory.map(e => ({ ...e })), melds: p.melds.map(m => ({ type: m.type, cards: m.cards.slice() })) })) };
  }
  function transition() {
    if (!previousView || previousView.game !== game) return null;
    for (let from = 0; from < 3; from++) {
      const history = game.players[from].discardHistory;
      const index = history.length - 1;
      const entry = history[index];
      if (entry?.claimed && previousView.players[from].history[index]?.claimed === false) {
        return { type: 'claim', from, to: entry.claimedBy, card: entry.card, action: entry.action, index };
      }
    }
    if (previousView.drawn && game.last?.claimed && game.last.origin === 'draw' && game.last.from === previousView.drawn.player && game.last.card === previousView.drawn.card) {
      return { type: game.last.from === game.last.claimedBy ? 'meld' : 'claim', from: game.last.from, to: game.last.claimedBy, card: game.last.card, action: game.last.action };
    }
    if (game.turn > previousView.turn && game.last && !game.last.claimed) {
      return { type: 'discard', from: game.last.from, to: game.last.from, card: game.last.card, action: 'discard' };
    }
    const draw = previousView.drawn;
    if (draw && !game.drawn && game.players[draw.player].melds.length > previousView.players[draw.player].melds.length) {
      return { type: 'meld', from: draw.player, to: draw.player, card: draw.card, action: 'chi' };
    }
    return null;
  }
  function sourceOf(move) {
    const root = playerRoot(move.from);
    const live = root.querySelector('.player-current .tile');
    if (move.type === 'claim' || previousView.drawn?.player === move.from) {
      return live || root.querySelector('[data-discard-index="' + move.index + '"]') || root;
    }
    return root.querySelector('#hand button[aria-pressed="true"][data-card="' + move.card + '"]') || root.querySelector('#hand button[data-card="' + move.card + '"]') || root.querySelector('.player-title') || root;
  }
  function targetOf(move, before) {
    const root = playerRoot(move.to);
    if (move.type === 'discard') return root.querySelector('.player-current .tile');
    const current = game.players[move.to].melds;
    const index = current.findIndex((m, i) => !before.players[move.to].melds[i] || m.type !== before.players[move.to].melds[i].type || m.cards.length !== before.players[move.to].melds[i].cards.length);
    if (index >= 0) {
      const group = root.querySelector('.meld[data-meld-index="' + index + '"]');
      const matches = group?.querySelectorAll('.tile[data-value="' + move.card + '"]');
      if (matches?.length) return group.dataset.leadCard === String(move.card) ? matches[0] : matches[matches.length - 1];
      if (group) return group;
    }
    const winning = Array.from(root.querySelectorAll('[data-winning-group]')).find(group => group.querySelector('.tile[data-value="' + move.card + '"]'));
    if (winning) {
      const matches = winning.querySelectorAll('.tile[data-value="' + move.card + '"]');
      return matches[matches.length - 1];
    }
    return root.querySelector('#hand .tile[data-value="' + move.card + '"]') || root.querySelector('.player-current');
  }
  function setMoving(moving) {
    $('hand').querySelectorAll('button').forEach(b => { b.disabled = moving || game.phase !== 'discard' || game.active !== 0; });
    $('sort-size').disabled = moving;
    $('sort-groups').disabled = moving;
    $('sort-manual').disabled = moving;
    $('hand').querySelectorAll('.hand-card, .hand-group-label').forEach(el => { el.draggable = !moving; });
    $('hand-dropzone').setAttribute('aria-disabled', String(moving));
    document.querySelector('.table').setAttribute('aria-busy', String(moving));
  }
  function motionAllowed() {
    const mode = $('motion').value;
    return mode === 'on' || (mode === 'auto' && !reducedMotion.matches);
  }
  function cancelFlight() {
    const old = flight;
    flight = null;
    if (!old) return;
    old.animation.cancel();
    old.ghost.remove();
    old.target.classList.remove('incoming-tile');
    old.group?.classList.remove('receiving');
    setMoving(false);
  }
  function animateMove(move, startRect, target) {
    if (!target || !startRect || !motionAllowed() || typeof target.animate !== 'function') return false;
    const end = target.getBoundingClientRect();
    if (!end.width || !end.height || !startRect.width || !startRect.height) return false;
    const ghost = tile(move.card);
    ghost.classList.add('flying-card');
    Object.assign(ghost.dataset, { motion: move.type, from: move.from, to: move.to, action: move.action });
    ghost.setAttribute('aria-hidden', 'true');
    $('card-motion-layer').append(ghost);
    const sx = startRect.left + startRect.width / 2 - 21, sy = startRect.top + startRect.height / 2 - 33;
    const ex = end.left + end.width / 2 - 21, ey = end.top + end.height / 2 - 33;
    const fromScale = Math.min(1, startRect.width / 42), toScale = Math.min(1, end.width / 42);
    const duration = move.type === 'claim' ? 580 : 380;
    const animation = ghost.animate([
      { transform: 'translate(' + sx + 'px,' + sy + 'px) scale(' + fromScale + ')', opacity: 1 },
      { transform: 'translate(' + (sx + ex) / 2 + 'px,' + ((sy + ey) / 2 - 24) + 'px) scale(1.08) rotate(-5deg)', opacity: 1, offset: 0.5 },
      { transform: 'translate(' + ex + 'px,' + ey + 'px) scale(' + toScale + ')', opacity: 1 }
    ], { duration, easing: 'cubic-bezier(.22,.65,.3,1)', fill: 'forwards' });
    const group = target.closest('.meld');
    if (target.classList.contains('tile')) target.classList.add('incoming-tile');
    group?.classList.add('receiving');
    const current = { animation, ghost, target, group, game, move };
    flight = current;
    setMoving(true);
    $('status').textContent = move.type === 'claim' ? NAMES[move.from] + ' → ' + NAMES[move.to] + ' · ' + kind[move.action] : (move.type === 'discard' ? NAMES[move.from] + '出牌' : NAMES[move.to] + (move.action === 'hu' ? '自摸胡牌' : '吃牌下牌'));
    drawActions();
    animation.finished.then(() => {
      if (flight !== current || game !== current.game) return;
      ghost.remove();
      target.classList.remove('incoming-tile');
      group?.classList.remove('receiving');
      (group || target).animate([{ filter: 'brightness(1.5)' }, { filter: 'brightness(1)' }], { duration: 350 });
      flight = null;
      setMoving(false);
      $('status').textContent = game.message;
      drawActions();
      schedule();
      maybeCelebrate();
    }).catch(() => {});
    return true;
  }
  function stopCelebration() {
    const old = celebration;
    if (old) {
      cancelAnimationFrame(old.frame);
      clearTimeout(old.timer);
      old.observer?.disconnect();
      old.context?.clearRect(0, 0, old.width, old.height);
    }
    celebration = null;
    const canvas = old?.canvas || $('fireworks'), banner = old?.banner || $('win-celebration');
    canvas.hidden = true;
    delete canvas.dataset.running;
    banner.hidden = true;
    $('celebration-assets').append(canvas, banner);
    old?.root.classList.remove('winner-celebrating');
    old?.layer.remove();
  }
  function resizeCelebration(state) {
    if (celebration !== state || !state.layer.isConnected) return;
    const width = state.layer.clientWidth, height = state.layer.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    state.layer.style.setProperty('--celebration-title-size', Math.max(14, Math.min(30, width / 7)) + 'px');
    if (width === state.width && height === state.height && dpr === state.dpr) return;
    if (state.width && state.height) {
      const sx = width / state.width, sy = height / state.height;
      for (const p of state.particles) { p.x *= sx; p.y *= sy; p.vx *= sx; p.vy *= sy; p.gravity *= sy; }
    }
    Object.assign(state, { width, height, dpr });
    if (state.context) {
      state.canvas.width = Math.round(width * dpr);
      state.canvas.height = Math.round(height * dpr);
      state.context.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }
  function syncCelebration() {
    if (!celebration) return;
    const state = celebration;
    if (state.game !== game) { stopCelebration(); return; }
    const root = playerRoot(state.winner);
    if (state.layer.parentNode !== root) root.append(state.layer);
    resizeCelebration(state);
  }
  function maybeCelebrate() {
    if (flight || game.phase !== 'over' || game.result.winner === null || celebratedGame === game) return;
    stopCelebration();
    celebratedGame = game;
    const winner = game.result.winner, banner = $('win-celebration'), canvas = $('fireworks');
    const root = playerRoot(winner), layer = node('div', 'player-celebration');
    layer.dataset.winner = winner;
    layer.setAttribute('aria-hidden', 'true');
    layer.append(canvas, banner);
    root.append(layer);
    root.classList.add('winner-celebrating');
    banner.replaceChildren(node('strong', '', NAMES[winner] + (game.result.how === '破扫胡' ? '破扫胡' : '胡牌')), node('span', '', game.result.hu + ' 胡'));
    banner.dataset.winner = winner;
    banner.classList.toggle('quiet', !motionAllowed());
    banner.hidden = false;
    const state = { frame: 0, timer: 0, context: null, root, layer, canvas, banner, winner, game, width: 0, height: 0, dpr: 0, particles: [] };
    celebration = state;
    const context = canvas.getContext('2d');
    state.context = context;
    resizeCelebration(state);
    state.observer = new ResizeObserver(() => resizeCelebration(state));
    state.observer.observe(layer);
    if (!motionAllowed() || !context) {
      state.timer = setTimeout(stopCelebration, 2200);
      return;
    }
    canvas.dataset.running = 'true';
    canvas.dataset.winner = winner;
    canvas.hidden = false;
    // 视觉随机数与洗牌分离，烟花不消耗牌局的随机序列。
    let seed = (performance.now() * 1000) >>> 0;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const colors = ['#ffe49a', '#ff8a69', '#7ce4c6', '#b5a4ff', '#ffb3dc'];
    let burst = 0;
    const start = performance.now();
    function frame(now) {
      if (celebration !== state) return;
      const { width, height } = state;
      const elapsed = now - start;
      context.clearRect(0, 0, width, height);
      while (burst < 7 && elapsed >= burst * 210) {
        const x = burst === 0 ? width / 2 : width * (0.2 + random() * 0.6);
        const y = height * (0.2 + random() * 0.45), extent = Math.min(width, height);
        const born = burst * 210;
        for (let i = 0; i < 42; i++) {
          const angle = Math.PI * 2 * i / 42 + random() * 0.09, speed = extent * (0.22 + random() * 0.4);
          state.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, gravity: extent * 0.25, born, life: 950 + random() * 650, color: colors[burst % colors.length], size: 1.2 + random() * 1.4 });
        }
        burst++;
      }
      context.globalCompositeOperation = 'lighter';
      state.particles = state.particles.filter(p => elapsed - p.born < p.life);
      for (const p of state.particles) {
        const age = elapsed - p.born, t = age / 1000, previous = Math.max(0, t - 0.035);
        context.globalAlpha = Math.pow(1 - age / p.life, 1.4);
        context.strokeStyle = p.color;
        context.lineWidth = p.size;
        context.beginPath();
        context.moveTo(p.x + p.vx * previous, p.y + p.vy * previous + p.gravity * previous * previous);
        context.lineTo(p.x + p.vx * t + 0.1, p.y + p.vy * t + p.gravity * t * t + 0.1);
        context.stroke();
      }
      context.globalAlpha = 1;
      if (elapsed >= 2900) stopCelebration();
      else state.frame = requestAnimationFrame(frame);
    }
    frame(start);
  }
  function addButton(container, text, handler, className = '', disabled = false) {
    const b = node('button', className, text);
    b.type = 'button';
    b.disabled = disabled;
    b.addEventListener('click', handler);
    container.append(b);
    return b;
  }
  function act(handler) {
    if (flight || dragging) return;
    selectedIndex = null;
    selectedId = null;
    handler();
    render();
  }
  function start(nextDealer) {
    clearTimeout(timer);
    cancelFlight();
    endDrag(false);
    stopCelebration();
    celebratedGame = null;
    previousView = null;
    selectedIndex = null;
    selectedId = null;
    layout = new window.ZipaiHandLayout();
    arrangementKey = '';
    game = new Game({ minimum: $('minimum').value, dealer: nextDealer ?? 0 });
    render();
  }
  function chiText(plan, card) {
    return plan.groups.map((group, index) => (index ? '下火 ' : '') + leadFirst(group, card).map(label).join(' / ')).join('；');
  }
  function shouldAutoDiscardDraw() {
    return game.active === 0 && game.phase === 'drawChoice' && !!game.drawn && !game.selfWin() && !game.drawChiOptions().length;
  }
  function drawActions() {
    const area = $('actions');
    area.replaceChildren();
    const hint = $('hint');
    const offer = game.offer();
    if (flight) {
      area.append(node('span', 'waiting', '字牌移动中…'));
      hint.textContent = flight.move.type === 'claim' ? NAMES[flight.move.from] + '的牌正在移入' + NAMES[flight.move.to] + '的牌区。' : '请稍候，字牌就位后继续。';
    } else if (game.phase === 'over') {
      const nextDealer = game.result.winner ?? game.dealer;
      addButton(area, '下一局 · ' + NAMES[nextDealer] + '坐庄', () => start(nextDealer));
      hint.textContent = game.result.winner === null ? '本局已结束，三家的手牌和暗组已在各自牌区明示，可直接复盘。' : '本局已结束，胡牌者按最终组合归位；三家的手牌和暗组均已在各自牌区明示，可直接复盘。';
    } else if (offer && offer.who === 0) {
      const source = NAMES[game.pending.from] + (game.pending.origin === 'draw' ? '刚摸出' : (game.pending.source === 'draw' ? '摸牌直接打出' : '从手牌打出')) + label(game.pending.card);
      const chiOptions = game.claimChiOptions();
      if (offer.type === 'peng') {
        addButton(area, '碰 ' + label(game.pending.card), () => act(() => game.respond('peng')));
      }
      if (chiOptions.length) {
        chiOptions.forEach((plan, i) => {
          const b = addButton(area, '吃 ' + chiText(plan, game.pending.card), () => act(() => game.respond('chi', i)));
          b.dataset.fireCount = plan.groups.length - 1;
        });
        hint.textContent = source + (offer.type === 'peng' ? '。你可以碰，也可直接选择完整吃牌与下火方案；选“过碰”后仍可吃。' : '。选择完整方案，吃牌与需要下火的组合会一起明示下牌；也可过。');
      } else if (offer.type === 'peng') {
        hint.textContent = source + '，你可以碰；碰牌优先于吃牌（包括摸牌者自摸吃）。';
      } else if (offer.type === 'kaiduo') {
        addButton(area, '明开舵 ' + label(game.pending.card), () => act(() => game.respond('kaiduo')));
        hint.textContent = source + '，与你已下的三张同牌合成四张，明开舵计分；胡牌已优先检查。';
      } else {
        addButton(area, '胡 · ' + offer.win.hu + '胡', () => act(() => game.respond('hu')), 'hu');
        hint.textContent = source + '，你可以胡牌。';
      }
      if (game.mustHu()) hint.textContent = offer.win.skipOpen ? '本次属于明开舵，胡牌优先，可免开舵直接胡；扫和扫穿不能豁免。请点击胡。' : source + '，合法能胡必须胡，请点击胡牌。';
      else if (offer.type !== 'kaiduo') addButton(area, offer.type === 'peng' && chiOptions.length ? '过碰' : '过', () => act(() => game.respond('pass')), 'secondary');
    } else if (game.active === 0 && game.phase === 'draw') {
      addButton(area, game.deck.length ? '摸一张' : '结算流局', () => act(() => game.draw()));
      hint.textContent = game.deck.length ? '轮到你了。先摸牌，再选择吃并下牌、胡牌或直接打出摸牌。' : '无人胡牌，底牌已摸完。';
    } else if (game.active === 0 && game.phase === 'drawChoice') {
      const win = game.selfWin();
      if (win) {
        addButton(area, '胡 · ' + win.hu + '胡', () => act(() => game.hu()), 'hu');
        hint.textContent = win.skipOpen ? '本次属于明开舵，胡牌优先，可免开舵直接胡；扫和扫穿不能豁免。请点击胡。' : '自摸合法能胡必须胡，请点击胡牌。';
        return;
      }
      const options = game.drawChiOptions();
      options.forEach((plan, index) => {
        const b = addButton(area, '吃并下牌 ' + chiText(plan, game.drawn.card), () => act(() => game.keepDraw(index)));
        b.dataset.fireCount = plan.groups.length - 1;
      });
      if (shouldAutoDiscardDraw()) {
        area.append(node('span', 'waiting', '摸牌展示中，稍后自动打出…'));
        hint.textContent = game.isBlocked(0, game.drawn.card, 'chi') ? '这张牌本局不能再吃，手牌变化也不解除；当前不能胡，停留后自动打出，无需确认。' : '没有能完成吃牌及下火的合法方案，也不能胡；停留后自动打出，无需确认。';
        return;
      }
      addButton(area, '不要，直接打出', () => act(() => game.rejectDraw()), 'secondary');
      hint.textContent = '选定完整吃牌与下火方案，一起明示下牌，再出一张手牌；不要则直接打出摸牌。';
    } else if (game.active === 0 && game.phase === 'discard') {
      const forcedWin = game.selfWin();
      if (forcedWin) {
        addButton(area, '胡 · ' + forcedWin.hu + '胡', () => act(() => game.hu()), 'hu');
        hint.textContent = game.lastDraw ? '已完成强制扫／扫穿，按锁定后的牌型合法能胡，请点击胡牌。' : '当前牌型合法能胡必须胡，请点击胡牌。';
        return;
      }
      const card = selectedIndex === null ? undefined : game.players[0].hand[selectedIndex];
      const cardId = selectedId;
      addButton(area, card === undefined ? '选牌后打出' : '打出 ' + label(card), () => act(() => discardHuman(card, cardId)), '', card === undefined);
      hint.textContent = '点击手牌选择，再点“打出”；也可以双击一张牌直接打出。';
    } else {
      area.append(node('span', 'waiting', '电脑正在行动…'));
      hint.textContent = '请等待。扫穿／扫 → 胡 → 开舵／碰 → 吃；先完成强制扫牌，再按锁定后的牌型判断胡牌。';
    }
  }
  function renderResult() {
    const area = $('result');
    area.hidden = game.phase !== 'over';
    area.replaceChildren();
    if (game.phase !== 'over') return;
    const r = game.result;
    area.append(node('h2', '', r.winner === null ? (r.reason === 'last-card' ? '本局流庄' : '本局流局') : NAMES[r.winner] + (r.how === '破扫胡' ? '破扫胡' : '胡牌') + ' · ' + r.hu + '胡'));
    area.append(node('p', '', r.winner === null ? (r.reason === 'last-card' ? '最后一张底牌无人可胡，且无需扫、扫穿或开舵，直接流庄；不再吃碰和另打手牌，下一局原庄家继续坐庄。' : (r.reason === 'closed' ? '三家均已封手，无人胡牌。可以重新发牌再来一局。' : '底牌摸完，无人胡牌。可以重新发牌再来一局。')) : r.how + (r.skipOpen ? '（免开舵）' : '') + '。下方展示最终分组；本版只记录本局胡数，不计算醒牌、舵数和特殊加分。'));
    if (r.winner !== null) {
      const groups = node('div', 'melds');
      game.players[r.winner].melds.forEach(m => groups.append(meldView(m)));
      r.groupMelds.forEach(m => groups.append(meldView(m)));
      area.append(groups);
    }
    for (let i = 1; i < 3; i++) {
      const p = game.players[i];
      const reveal = node('div', 'reveal');
      reveal.append(node('h3', '', p.name + '最终手牌'));
      const groups = node('div', 'melds');
      p.melds.forEach(m => groups.append(meldView(m)));
      if (r.winner === i) r.groupMelds.forEach(m => groups.append(meldView(m)));
      reveal.append(groups);
      if (r.winner !== i) {
        const hand = node('div', 'discard-cards mini');
        p.hand.forEach(c => hand.append(tile(c)));
        reveal.append(hand);
      }
      area.append(reveal);
    }
  }
  function render() {
    clearTimeout(timer);
    if (flight) return;
    const before = previousView;
    const move = transition();
    const sourceRect = move ? sourceOf(move)?.getBoundingClientRect() : null;
    const finished = game.phase === 'over';
    for (let i = 1; i < 3; i++) {
      const p = game.players[i];
      const finalGroups = winningGroups(i);
      const el = $('player-' + i);
      el.classList.toggle('active', !finished && (game.offer()?.who ?? game.active) === i);
      const title = node('div', 'player-title', p.name);
      if (game.dealer === i) title.append(node('span', 'dealer-badge', '庄'));
      title.append(node('small', '', '手牌 ' + p.hand.length + ' 张 · ' + (finalGroups ? '胡牌 7/7 · ' + game.result.hu + '胡' : '已组 ' + p.melds.length + '/7')));
      if (p.closed) title.append(node('small', '', '已封手'));
      const groups = node('div', 'melds');
      p.melds.forEach((m, index) => groups.append(meldView(m, ['sao', 'saochuan'].includes(m.type) && !finished, index)));
      if (finalGroups) finalGroups.forEach((m, index) => groups.append(winningGroupView(m, index)));
      el.replaceChildren(title, groups);
      if (finished && !finalGroups) el.append(revealedHandView(p, i));
      el.append(currentView(i), discardView(p, i));
    }
    $('deck-count').textContent = game.deck.length;
    $('dealer-label').textContent = NAMES[game.dealer] + '坐庄';
    $('status').textContent = shouldAutoDiscardDraw() ? '你的摸牌展示中，稍后自动打出' : game.message;
    const p = game.players[0];
    const finalGroups = winningGroups(0);
    $('hand-count').textContent = p.hand.length + ' 张' + (game.dealer === 0 ? ' · 庄家' : '') + (p.closed ? ' · 胡数不足，已封手' : '') + (finalGroups ? ' · 胡牌已归位' : '');
    $('self-score').textContent = (finalGroups ? '胡牌 7/7 · 总 ' + game.result.hu : '已组 ' + p.melds.length + '/7 · 固定 ' + p.melds.reduce((n, m) => n + meldHu(m), 0)) + '胡 · 起胡 ' + game.minimum + '胡';
    $('self-melds').replaceChildren(...p.melds.map((m, index) => meldView(m, false, index)));
    $('self-current').replaceChildren(currentView(0));
    $('self-discards').replaceChildren(discardView(p, 0));
    const blocked = game.blockedCards(0);
    const pengPassed = Array.from({ length: 20 }, (_, c) => c).filter(c => game.hasPassedPeng(0, c));
    const restrictions = [];
    if (blocked.length) restrictions.push('本局不能吃（能吃未吃或自己已打出）：' + blocked.map(label).join('、') + '；手牌变化也不解除，不因此禁止合法胡牌');
    if (pengPassed.length) restrictions.push('本局不能碰（能碰未碰）：' + pengPassed.map(label).join('、') + '；手牌变化也不解除。过碰同牌成三张不计胡息；仍可按当前合法牌型胡。自摸第三张先过扫，亮一张、暗下两张，再判胡');
    $('passed-cards').hidden = !restrictions.length;
    $('passed-cards').textContent = restrictions.length ? restrictions.join('。') + '。' : '';
    const hand = $('hand');
    hand.replaceChildren();
    hand.classList.toggle('winning-hand', !!finalGroups);
    hand.setAttribute('aria-label', finalGroups ? '胡牌最终分组' : '手牌，点击选择要打出的牌');
    if (finalGroups) {
      finalGroups.forEach((m, index) => hand.append(winningGroupView(m, index)));
    } else {
      let markedDraw = false;
      const enabled = game.phase === 'discard' && game.active === 0;
      prepareLayout(p.hand);
      const groups = layout.groups;
      const used = new Set();
      for (const group of groups) {
        const grouped = arrangement !== 'size';
        const container = grouped ? node('div', 'hand-group') : hand;
        if (grouped) {
          container.dataset.groupId = group.id;
          const grip = node('span', 'hand-group-label', '⋮⋮ ' + group.kind);
          grip.draggable = true;
          grip.tabIndex = 0;
          grip.setAttribute('role', 'button');
          grip.setAttribute('aria-label', group.kind + '，拖动整组或按左右箭头移动');
          grip.title = '拖动整组换位置，也可按左右箭头移动';
          container.append(grip);
        }
        group.ids.forEach(id => {
        const c = layout.cards.get(id);
        const i = p.hand.findIndex((value, index) => value === c && !used.has(index));
        used.add(i);
        const el = tile(c, true);
        el.dataset.card = c;
        el.dataset.index = i;
        el.dataset.layoutId = id;
        el.type = 'button';
        el.disabled = !enabled;
        el.setAttribute('aria-pressed', String(i === selectedIndex));
        el.classList.toggle('selected', i === selectedIndex);
        if (!markedDraw && game.lastDraw?.player === 0 && game.lastDraw.card === c) {
          el.classList.add('drawn');
          markedDraw = true;
        }
        const wrapper = node('span', 'hand-card');
        wrapper.dataset.layoutId = id;
        wrapper.draggable = true;
        wrapper.title = '拖动' + label(c) + '调整牌序或组合';
        wrapper.append(el);
        container.append(wrapper);
        });
        if (container !== hand) hand.append(container);
      }
    }
    $('sort-size').setAttribute('aria-pressed', String(arrangement === 'size'));
    $('sort-groups').setAttribute('aria-pressed', String(arrangement === 'groups'));
    $('sort-manual').setAttribute('aria-pressed', String(arrangement === 'manual'));
    $('hand').classList.toggle('manual-layout', arrangement === 'manual' && !finalGroups);
    $('hand-dropzone').hidden = !p.hand.length || !!finalGroups;
    drawActions();
    $('logs').replaceChildren(...game.logs.map(text => node('li', '', text)));
    renderResult();
    syncCelebration();
    previousView = snapshot();
    if (!move || !animateMove(move, sourceRect, targetOf(move, before))) {
      schedule();
      maybeCelebrate();
    }
  }
  function prepareLayout(hand) {
    layout.sync(hand);
    const key = hand.join(',');
    if (arrangement !== 'manual' && key !== arrangementKey) {
      arrangementKey = key;
      layout.arrange(arrangement === 'groups' ? arrangeHand(hand) : [{ kind: '散牌', cards: hand.slice() }]);
    }
  }
  function discardHuman(card, id) {
    if (!game.discard(card)) return false;
    if (id) layout.forget(id);
    return true;
  }
  function clearDropMarkers() {
    document.querySelectorAll('.drop-target, .drop-before, .drag-source').forEach(el => el.classList.remove('drop-target', 'drop-before', 'drag-source'));
    $('hand-dropzone').classList.remove('drop-target');
  }
  function endDrag(refresh = true) {
    const hadDrag = !!dragging;
    dragging = null;
    clearDropMarkers();
    if (hadDrag && refresh) render();
  }
  function dragStart(e) {
    if (flight) { e.preventDefault(); return; }
    const grip = e.target.closest('.hand-group-label');
    const card = e.target.closest('.hand-card');
    const source = grip ? grip.closest('.hand-group') : card;
    if (!source || !e.dataTransfer) return;
    const payload = grip ? { kind: 'group', id: source.dataset.groupId } : { kind: 'card', id: source.dataset.layoutId };
    dragging = { ...payload, game };
    clearTimeout(timer);
    selectedIndex = null;
    selectedId = null;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-guilin-hand', JSON.stringify(payload));
    e.dataTransfer.setData('text/plain', grip ? '手牌组合' : label(layout.cards.get(payload.id)));
    e.dataTransfer.setDragImage(source, 15, 20);
    source.classList.add('drag-source');
  }
  function dropTarget(e) {
    const zone = e.target.closest('#hand-dropzone');
    if (zone) return { zone };
    const card = e.target.closest('.hand-card');
    const group = e.target.closest('.hand-group');
    return { card, group };
  }
  function dragOver(e) {
    if (!dragging || dragging.game !== game || flight) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    document.querySelectorAll('.drop-target, .drop-before').forEach(el => el.classList.remove('drop-target', 'drop-before'));
    const target = dropTarget(e);
    if (target.zone) target.zone.classList.add('drop-target');
    else if (dragging.kind === 'group') target.group?.classList.add('drop-before');
    else if (target.card) target.card.classList.add('drop-before');
    else target.group?.classList.add('drop-target');
  }
  function drop(e) {
    if (!dragging || dragging.game !== game || flight) return;
    e.preventDefault();
    const target = dropTarget(e);
    let changed = false;
    if (dragging.kind === 'group') {
      changed = layout.moveGroup(dragging.id, target.zone ? null : (target.group?.dataset.groupId || null));
    } else {
      const targetCard = target.card?.dataset.layoutId;
      const targetGroup = target.group?.dataset.groupId || (targetCard ? layout.groupOf(targetCard)?.id : null);
      changed = layout.moveCard(dragging.id, target.zone ? null : (targetGroup || null), target.zone ? null : (targetCard || null));
    }
    if (changed) {
      arrangement = 'manual';
      selectedIndex = null;
      selectedId = null;
      suppressClickUntil = performance.now() + 250;
      $('layout-status').textContent = '手动理牌已更新，实际手牌和过牌限制不变。';
    }
    endDrag();
  }
  function schedule() {
    clearTimeout(timer);
    timer = null;
    if (flight || dragging) return;
    const offer = game.offer();
    const autoDiscard = shouldAutoDiscardDraw();
    const automated = autoDiscard || (game.phase !== 'over' && (offer ? offer.who !== 0 : game.active !== 0));
    if (!automated) return;
    const scheduledGame = game, drawn = game.drawn;
    const base = Number($('speed').value);
    const delay = Math.max(1, Math.round(base * (0.6 + Math.random() * 0.8)));
    timer = setTimeout(() => {
      timer = null;
      if (game !== scheduledGame || flight || dragging) return;
      selectedIndex = null;
      selectedId = null;
      if (autoDiscard) {
        if (game.drawn !== drawn || !shouldAutoDiscardDraw()) return;
        game.rejectDraw();
      } else game.stepBot();
      render();
    }, delay);
  }
  $('hand').addEventListener('click', e => {
    if (flight || dragging || (e.detail && performance.now() < suppressClickUntil)) return;
    const el = e.target.closest('button[data-card]');
    if (!el || el.disabled || game.phase !== 'discard' || game.active !== 0) return;
    selectedIndex = Number(el.dataset.index);
    selectedId = el.dataset.layoutId;
    $('hand').querySelectorAll('button').forEach(b => {
      const selected = Number(b.dataset.index) === selectedIndex;
      b.classList.toggle('selected', selected);
      b.setAttribute('aria-pressed', String(selected));
    });
    drawActions();
  });
  $('hand').addEventListener('dblclick', e => {
    if (flight || dragging || performance.now() < suppressClickUntil) return;
    const el = e.target.closest('button[data-card]');
    if (el && !el.disabled && game.phase === 'discard' && game.active === 0) act(() => discardHuman(Number(el.dataset.card), el.dataset.layoutId));
  });
  $('new-game').addEventListener('click', () => {
    if (game.phase !== 'over' && !window.confirm('结束当前牌局并重新发牌？')) return;
    start(game.dealer);
  });
  $('speed').addEventListener('change', () => { clearTimeout(timer); schedule(); });
  function chooseLayout(mode) {
    if (flight || dragging) return;
    arrangement = mode;
    arrangementKey = '';
    selectedIndex = null;
    selectedId = null;
    render();
  }
  $('sort-size').addEventListener('click', () => chooseLayout('size'));
  $('sort-groups').addEventListener('click', () => chooseLayout('groups'));
  $('sort-manual').addEventListener('click', () => chooseLayout('manual'));
  $('hand').addEventListener('dragstart', dragStart);
  $('hand').addEventListener('dragend', () => endDrag());
  for (const area of [$('hand'), $('hand-dropzone')]) {
    area.addEventListener('dragover', dragOver);
    area.addEventListener('drop', drop);
  }
  $('hand').addEventListener('keydown', e => {
    const grip = e.target.closest('.hand-group-label');
    if (!grip || flight || dragging || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const id = grip.closest('.hand-group').dataset.groupId;
    const index = layout.groups.findIndex(group => group.id === id);
    const before = e.key === 'ArrowLeft' ? layout.groups[index - 1]?.id : (layout.groups[index + 2]?.id || null);
    if ((e.key === 'ArrowLeft' && index === 0) || (e.key === 'ArrowRight' && index === layout.groups.length - 1)) return;
    if (layout.moveGroup(id, before)) {
      arrangement = 'manual';
      selectedIndex = null;
      selectedId = null;
      render();
      $('hand').querySelector('[data-group-id="' + id + '"] .hand-group-label')?.focus();
    }
  });
  function settleMotion() {
    const wasDragging = !!dragging;
    endDrag(false);
    if (!flight) { if (wasDragging) render(); return; }
    cancelFlight();
    $('status').textContent = game.message;
    drawActions();
    schedule();
  }
  window.addEventListener('resize', () => { settleMotion(); syncCelebration(); });
  window.addEventListener('scroll', () => { if (flight) settleMotion(); }, { passive: true });
  $('motion').addEventListener('change', () => { settleMotion(); if (!motionAllowed()) stopCelebration(); });
  reducedMotion.addEventListener('change', () => { if ($('motion').value === 'auto') { settleMotion(); if (!motionAllowed()) stopCelebration(); } });
  window.addEventListener('blur', () => { endDrag(); stopCelebration(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopCelebration(); });
  start(0);
})();
