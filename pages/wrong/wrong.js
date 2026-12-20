// 错词本：全局聚合各批次遗忘池，按词去重
// 复习时点"忘记"自动收录，点"记得"自动移出；这里也可逐词手动移出
const store = require('../../utils/store.js');
const tts = require('../../utils/tts.js');

Page({
  data: {
    items: [],  // [{word, phonetic, meaning, batchText, corrects}]（R25 corrects=累计答对次数）
    total: 0,
    poolExit: store.POOL_EXIT_CORRECTS || 5 // R25：出池阈值（累计答对 N 次自动移出）
  },

  onShow: function () {
    this.refresh();
  },

  refresh: function () {
    // R25：词条现含 corrects（累计答对次数），原样透传给模板
    const items = store.getWrongWords().map(function (it) {
      it.batchText = '第' + it.batches.join('、') + '批';
      return it;
    });
    this.setData({ items: items, total: items.length, poolExit: store.POOL_EXIT_CORRECTS || 5 });
  },

  // 点击单词：英文 + 中文连读一遍（快速回顾）
  tapWord: function (e) {
    const it = this.data.items[e.currentTarget.dataset.idx];
    if (!it) return;
    tts.speakPair(it.word, it.meaning, 1, 1200);
  },

  // 我已会：确认后从错词本移出（R22：加确认防连点误删——移出不经任何验证）
  onKnow: function (e) {
    const it = this.data.items[e.currentTarget.dataset.idx];
    if (!it) return;
    const that = this;
    wx.showModal({
      title: '移出「' + it.word + '」？',
      content: '确认已掌握，从错词本移出（不再验证）。',
      success: function (res) {
        if (!res.confirm) return;
        store.removeWrongWord(it.word);
        wx.showToast({ title: '已移出错词本', icon: 'none' });
        that.refresh();
      }
    });
  },

  onUnload: function () {
    tts.stopSpoken(); // 离开页面停止朗读
  }
});