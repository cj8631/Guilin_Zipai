'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const HandLayout = require('./hand-layout.js');
const ordered = values => values.slice().sort((a, b) => a - b);
function verify(layout, cards) {
  assert.deepEqual(ordered(layout.values()), ordered(cards));
  const ids = layout.groups.flatMap(g => g.ids);
  assert.equal(new Set(ids).size, cards.length);
  assert.equal(layout.cards.size, cards.length);
  assert.ok(layout.groups.every(g => g.ids.length));
}
function sample() {
  const layout = new HandLayout();
  layout.sync([0, 1, 1, 2, 9]);
  layout.arrange([{ kind: '对子', cards: [1, 1] }, { kind: '散牌', cards: [0, 2, 9] }]);
  return layout;
}
test('手牌没变时，刷新不改变手动组合或相同牌的稳定ID', () => {
  const layout = sample(), before = JSON.stringify(layout.groups);
  layout.sync([9, 1, 2, 0, 1]);
  assert.equal(JSON.stringify(layout.groups), before);
  verify(layout, [0, 1, 1, 2, 9]);
});
test('单牌可移到另一个组合的指定位置，整组可换位，牌数不变', () => {
  const layout = sample();
  const id = layout.groups[0].ids[0], target = layout.groups[1];
  assert.equal(layout.moveCard(id, target.id, target.ids[2]), true);
  assert.deepEqual(layout.values(), [1, 0, 2, 1, 9]);
  assert.equal(layout.moveGroup(target.id, layout.groups[0].id), true);
  assert.deepEqual(layout.values(), [0, 2, 1, 9, 1]);
  verify(layout, [0, 1, 1, 2, 9]);
});
test('拖出建组、再合并时不会遗留空组合或重复牌', () => {
  const layout = sample(), id = layout.groups[0].ids[0];
  assert.equal(layout.moveCard(id), true);
  assert.equal(layout.groups.length, 3);
  const created = layout.groupOf(id);
  assert.equal(created.kind, '手动组合');
  assert.equal(layout.moveCard(id, layout.groups[0].id), true);
  assert.equal(layout.groups.length, 2);
  assert.ok(!layout.groups.some(g => g.id === created.id));
  verify(layout, [0, 1, 1, 2, 9]);
});
test('同一组内拖到牌前或末尾，插入位置正确', () => {
  const layout = new HandLayout();
  layout.sync([0, 1, 2]);
  const group = layout.groups[0], [a, , c] = group.ids;
  assert.equal(layout.moveCard(c, group.id, a), true);
  assert.deepEqual(layout.values(), [2, 0, 1]);
  assert.equal(layout.moveCard(c, group.id), true);
  assert.deepEqual(layout.values(), [0, 1, 2]);
  verify(layout, [0, 1, 2]);
});
test('非法拖放和不完整理牌方案不改变原布局', () => {
  const layout = sample(), before = JSON.stringify(layout.groups), id = layout.groups[0].ids[0];
  assert.equal(layout.moveCard('missing', layout.groups[0].id), false);
  assert.equal(layout.moveCard(id, 'missing'), false);
  assert.equal(layout.moveCard(id, layout.groups[1].id, id), false);
  assert.equal(layout.moveGroup('missing'), false);
  assert.equal(layout.arrange([{ kind: '错误', cards: [0, 1] }]), false);
  assert.equal(JSON.stringify(layout.groups), before);
  verify(layout, [0, 1, 1, 2, 9]);
});
test('出掉选中的那张同牌后，另一张同牌和未动组合保留', () => {
  const layout = sample(), [selected, other] = layout.groups[0].ids;
  const looseGroup = layout.groups[1].id;
  layout.moveCard(selected);
  layout.forget(selected);
  layout.sync([0, 1, 2, 9]);
  assert.equal(layout.cards.has(selected), false);
  assert.equal(layout.cards.get(other), 1);
  assert.equal(layout.groups.find(g => g.id === looseGroup).kind, '散牌');
  verify(layout, [0, 1, 2, 9]);
});
test('吃碰消耗的牌移除，剩余手动组合不重排，新牌归入散牌', () => {
  const layout = sample(), pairGroup = layout.groups[0].id;
  layout.moveGroup(pairGroup);
  layout.sync([1, 1, 9, 12]);
  assert.deepEqual(layout.groups.find(g => g.id === pairGroup).ids.map(id => layout.cards.get(id)), [1, 1]);
  assert.equal(layout.cards.get(layout.groups.at(-1).ids[0]), 1);
  assert.ok(layout.groups.find(g => g.kind === '散牌').ids.some(id => layout.cards.get(id) === 12));
  verify(layout, [1, 1, 9, 12]);
});
