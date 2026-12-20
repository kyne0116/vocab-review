const store = require('../../utils/store.js');
const tts = require('../../utils/tts.js');

// 复习进度文案：十轮封顶，巩固轮（第 11 次起）另计——「复习 8/10」「复习 10/10 · 巩固 2 轮」
function reviewRoundsText(reviewsDone, rounds) {
  const cons = reviewsDone - rounds;
  return '复习 ' + Math.min(reviewsDone, rounds) + '/' + rounds + (cons > 0 ? ' · 巩固 ' + cons + ' 轮' : '');
}

Page({
  data: {
    records: [],
    accountName: ''
  },
  onShow: function () {
    const opened = this._open = this._open || {}; // 已展开的批次（按 batchId 记，返回页面不丢）
    const rounds = store.OFFSETS.length;
    // 新的批次排前面（当前账号）
    const records = store.getRecords().slice().reverse();
    records.forEach(function (r) {
      r.open = !!opened[r.batchId];
      r.badge = reviewRoundsText(r.reviewsDone, rounds);
      // 仍在遗忘池的词在词表里标注
      const pool = {};
      (r.wrongPool || []).forEach(function (x) { pool[x.w] = true; });
      r.words.forEach(function (w) { w.inPool = !!pool[w.w]; });
      // 每轮复习记录：巩固轮标「巩固第 N 轮」，附当轮正确率（与总览页同口径）
      (r.reviewHistory || []).forEach(function (h) {
        h.label = h.round > rounds ? '巩固第 ' + (h.round - rounds) + ' 轮' : '第 ' + h.round + ' 次';
        h.accText = h.total > 0 ? Math.round((1 - h.wrong / h.total) * 100) + '%' : '';
      });
    });
    this.setData({
      records: records,
      accountName: store.currentAccount().name
    });
  },
  goStudy: function (e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: '/pages/study/study?batchId=' + id });
  },
  // 点单词：英文 + 中文连读一遍（同词库页 / 错词本口径）
  tapWord: function (e) {
    const ds = e.currentTarget.dataset;
    const rec = this.data.records.find(function (r) { return r.batchId === ds.bid; });
    const w = rec && rec.words.find(function (x) { return x.w === ds.w; });
    if (w) tts.speakPair(w.w, w.m, 1, 1200);
  },

  toggle: function (e) {
    const id = e.currentTarget.dataset.id;
    const records = this.data.records;
    for (let i = 0; i < records.length; i++) {
      if (records[i].batchId === id) {
        const key = 'records[' + i + '].open';
        const obj = {};
        obj[key] = !records[i].open;
        if (obj[key]) this._open[id] = true; // 记住展开的批次，返回页面时恢复
        else delete this._open[id];
        this.setData(obj);
        return;
      }
    }
  },

  onUnload: function () {
    tts.stopSpoken(); // 离开页面停止朗读
  }
});
