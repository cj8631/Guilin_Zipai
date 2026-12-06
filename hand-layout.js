// 手牌显示布局。稳定的牌 ID 只用于理牌，不写入牌局或改变过牌限制。
(function (root, factory) {
  const HandLayout = factory();
  if (typeof module === 'object' && module.exports) module.exports = HandLayout;
  else root.ZipaiHandLayout = HandLayout;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  return class HandLayout {
    constructor() { this.serial = 0; this.cards = new Map(); this.groups = []; }
    makeGroup(kind = '散牌', ids = []) { return { id: 'g' + ++this.serial, kind, ids }; }
    sync(hand) {
      const left = new Map();
      hand.forEach(card => left.set(card, (left.get(card) || 0) + 1));
      const retained = new Set();
      for (const group of this.groups) {
        const size = group.ids.length;
        group.ids = group.ids.filter(id => {
          const card = this.cards.get(id);
          if (!this.cards.has(id) || !(left.get(card) > 0) || retained.has(id)) return false;
          left.set(card, left.get(card) - 1);
          retained.add(id);
          return true;
        });
        if (group.ids.length !== size && group.kind !== '散牌') group.kind = '手动组合';
      }
      for (const id of this.cards.keys()) if (!retained.has(id)) this.cards.delete(id);
      this.groups = this.groups.filter(g => g.ids.length);
      const added = [];
      for (const [card, count] of left) {
        for (let i = 0; i < count; i++) {
          const id = 'c' + ++this.serial;
          this.cards.set(id, card);
          added.push(id);
        }
      }
      if (added.length) {
        let loose = this.groups.find(g => g.kind === '散牌');
        if (!loose) { loose = this.makeGroup(); this.groups.push(loose); }
        loose.ids.push(...added);
      }
    }
    arrange(plans) {
      const pools = new Map();
      for (const group of this.groups) for (const id of group.ids) {
        const card = this.cards.get(id);
        if (!pools.has(card)) pools.set(card, []);
        pools.get(card).push(id);
      }
      const next = [];
      for (const plan of plans) {
        const ids = [];
        for (const card of plan.cards) {
          const pool = pools.get(card);
          if (!pool?.length) return false;
          ids.push(pool.shift());
        }
        if (ids.length) next.push(this.makeGroup(plan.kind, ids));
      }
      if ([...pools.values()].some(pool => pool.length)) return false;
      this.groups = next;
      return true;
    }
    groupOf(id) { return this.groups.find(g => g.ids.includes(id)); }
    values() { return this.groups.flatMap(g => g.ids.map(id => this.cards.get(id))); }
    forget(id) {
      if (!this.cards.has(id)) return false;
      this.cards.delete(id);
      for (const group of this.groups) group.ids = group.ids.filter(value => value !== id);
      this.groups = this.groups.filter(g => g.ids.length);
      return true;
    }
    moveCard(id, targetGroupId = null, beforeId = null) {
      const source = this.groupOf(id);
      let target = targetGroupId === null ? null : this.groups.find(g => g.id === targetGroupId);
      if (!source || (targetGroupId !== null && !target) || (beforeId !== null && (!target?.ids.includes(beforeId) || beforeId === id))) return false;
      source.ids.splice(source.ids.indexOf(id), 1);
      if (!target) { target = this.makeGroup('手动组合'); this.groups.push(target); }
      const index = beforeId === null ? target.ids.length : target.ids.indexOf(beforeId);
      target.ids.splice(index, 0, id);
      source.kind = '手动组合';
      target.kind = '手动组合';
      this.groups = this.groups.filter(g => g.ids.length);
      return true;
    }
    moveGroup(id, beforeGroupId = null) {
      const source = this.groups.find(g => g.id === id);
      if (!source || beforeGroupId === id || (beforeGroupId !== null && !this.groups.some(g => g.id === beforeGroupId))) return false;
      this.groups.splice(this.groups.indexOf(source), 1);
      const index = beforeGroupId === null ? this.groups.length : this.groups.findIndex(g => g.id === beforeGroupId);
      this.groups.splice(index, 0, source);
      return true;
    }
  };
});
