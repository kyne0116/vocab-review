// 临时测试：验证复习调度逻辑（Node 环境模拟 wx 存储与日期）
const RealDate = Date;
let fakeNow = null;
class FakeDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) {
      super(fakeNow !== null ? fakeNow : RealDate.now());
    } else {
      super(...args);
    }
  }
}
FakeDate.now = function () { return fakeNow !== null ? fakeNow : RealDate.now(); };
global.Date = FakeDate;

// 模拟微信本地存储：同真机，写入即序列化、每次读出新副本、缺键返回 ''。
// 若按引用存取，「改了读出的对象却没写回」的缺陷在测试里会被掩盖。
const storage = {};
const copy = (v) => JSON.parse(JSON.stringify(v));
global.wx = {
  setStorageSync: (k, v) => { storage[k] = copy(v); },
  getStorageSync: (k) => (Object.prototype.hasOwnProperty.call(storage, k) ? copy(storage[k]) : ''),
  removeStorageSync: (k) => { delete storage[k]; }
};

const path = require('path');
const store = require(path.join(__dirname, '..', 'utils', 'store.js'));

function setDay(y, m, d) {
  fakeNow = new RealDate(y, m - 1, d, 12, 0, 0).getTime();
}
let pass = 0, fail = 0;
function eq(actual, expected, msg) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) { pass++; }
  else { fail++; console.error('FAIL:', msg, '| 期望', expected, '| 实际', actual); }
}

// ---- 场景1：单批学习与复习 ----
setDay(2026, 9, 1); // 学习日
const batch = store.nextBatch();
eq(batch.words.length, 35, '每批35词');
eq(batch.batchNo, 1, '第1批');

// 当天不应有复习
eq(store.getDueBatches().length, 0, '学习当天无复习');

store.saveLearnedBatch(batch);
// 当天再取新批次 = 第2批
const b2 = store.nextBatch();
eq(b2.batchNo, 2, '批次号递增');

// 第1天：第1次复习，全部35词
setDay(2026, 9, 2);
let s = store.buildReviewSession();
eq(s.due.length, 1, '第1天1个批次到期');
eq(s.items.length, 35, '第1次复习全部35词');
// 忘记5个（前5个词）
const forgot1 = {};
s.items.slice(0, 5).forEach(i => forgot1[i.word] = true);
store.finishReview(s, forgot1);

// 第2天：第2次复习，全部35词
setDay(2026, 9, 3);
s = store.buildReviewSession();
eq(s.items.length, 35, '第2次复习全部35词');
store.finishReview(s, {});
// 全量轮答对：上一轮忘记的词从遗忘池（错词本）移出
eq(store.getRecords()[0].wrongPool.length, 5, '全量轮首次答对仍保留遗忘池');

// 第3天：第3次复习，全部35词，再忘2个（第10、11词）
setDay(2026, 9, 4);
s = store.buildReviewSession();
eq(s.items.length, 35, '第3次复习全部35词');
const forgot3 = {};
s.items.slice(9, 11).forEach(i => forgot3[i.word] = true);
store.finishReview(s, forgot3);
eq(store.getRecords()[0].wrongPool.length, 7, '第3次复习再错2词入池（累计制：前5词计数2未达5仍留池）');

// 第5天(9/6)：第4次复习（OFFSETS[3]=+5）
setDay(2026, 9, 6);
s = store.buildReviewSession();
eq(s.due.length, 1, '第5天(9/6)第4次复习到期');
eq(s.items.length, 7, '第4次只复习遗忘池7词');
// 答对6词计数+1（最高3）、忘记第2词保留计数 → 累计未达5全部留池
const poolWords = store.getRecords()[0].wrongPool.map(w => w.w);
const forgot4 = {};
forgot4[poolWords[1]] = true;
store.finishReview(s, forgot4);
eq(store.getRecords()[0].wrongPool.length, 7, '答错不清零、答对计数未达5：遗忘词全部保留');
eq(store.getRecords()[0].reviewsDone, 4, '已完成4次复习');

// 第7天(9/8)：第5次复习，7词
setDay(2026, 9, 8);
s = store.buildReviewSession();
eq(s.items.length, 7, '第5次复习遗忘池7词（待累计达标）');
store.finishReview(s, {});
eq(store.getRecords()[0].wrongPool.length, 7, '第5次答对计数最高4仍未达5：全部留池');

// 第9天(9/10)第6次复习：计数达5的词自动出池
setDay(2026, 9, 10);
s = store.buildReviewSession();
eq(s.items.length, 7, '第6轮仍考遗忘池7词');
store.finishReview(s, {});
eq(store.getRecords()[0].wrongPool.length, 1, '计数达5的5词自动出池，仅剩1词（累计4次）');
eq(store.getRecords()[0].reviewsDone, 6, '复习轮次照常计次');

// ---- 场景2：同日多批合并 ----
setDay(2026, 9, 1); // 回到学习日，学第2批（游标35起）
store.saveLearnedBatch(store.nextBatch()); // 批次2：9/1学习

setDay(2026, 9, 2); // 批次2第1次复习（批次1已完成6次，下次在第12天，不冲突）
s = store.buildReviewSession();
eq(s.due.filter(d => d.batchNo === 2).length, 1, '批次2当天到期');
eq(s.items.length, 35, '批次2全部35词');

// ---- 场景3：同日多批合并（用两个全新存储模拟）----
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
setDay(2026, 10, 1);
store.saveLearnedBatch(store.nextBatch()); // 批次1：10/1
store.saveLearnedBatch(store.nextBatch()); // 批次2：10/1
setDay(2026, 10, 2); // 两批的第1次复习同日到期 → 合并
s = store.buildReviewSession();
eq(s.due.length, 2, '两批同日到期');
eq(s.items.length, 70, '同日批次合并为一次复习（70词）');

// ---- 场景4：逾期补做 ----
setDay(2026, 10, 10); // 第1次复习拖到第9天，仍应补做
s = store.buildReviewSession();
eq(s.due.filter(d => d.batchNo === 2).length, 1, '逾期仍会补做');

// ---- 场景5：账号切换与词库/进度隔离 ----
eq(store.currentAccount().id, 'junior', '默认账号为初中');
eq(store.getAccounts().length, 2, '两个账号（初中/小学；R14 拍照生词本账号退役）');

const juniorLearned = store.getRecords().length; // 初中已有批次
setDay(2026, 10, 11);
const pBatch = store.nextBatch();
eq(pBatch.words[0].w, store.currentAccount().bank[pBatch.start].w, '初中账号下一批首词与词库顺序一致');

// 切换到小学账号
eq(store.switchAccount('primary'), true, '切换到小学账号成功');
eq(store.currentAccount().id, 'primary', '当前账号为小学');
eq(store.getRecords().length, 0, '小学账号学习记录为空（隔离）');
eq(store.getStats().totalWords, storage ? store.currentAccount().bank.length : 0, '词库总量随账号切换');

const primaryBatch = store.nextBatch();
eq(primaryBatch.batchNo, 1, '小学账号从第1批开始');
eq(primaryBatch.words[0].w, 'hello', '小学账号首词为 hello（小学词库）');
store.saveLearnedBatch(primaryBatch);

setDay(2026, 10, 12);
s = store.buildReviewSession();
eq(s.items.length, 35, '小学账号第1次复习35词');
eq(s.items[0].word, 'hello', '复习内容来自小学词库');

// 切回初中：进度不受影响
store.switchAccount('junior');
eq(store.getRecords().length, juniorLearned, '切回初中，学习进度保持不变');

// ---- 场景6：错词本聚合与手动移除 ----
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
setDay(2026, 11, 1);
store.saveLearnedBatch(store.nextBatch()); // 新批次：11/1
setDay(2026, 11, 2);
s = store.buildReviewSession();
const forgot6 = {};
s.items.slice(0, 3).forEach(i => forgot6[i.word] = true);
const wrong6 = s.items.slice(0, 3).map(i => i.word);
store.finishReview(s, forgot6);
eq(store.getStats().wrongCount, 3, '错词本数量=3');
eq(store.getWrongWords().length, 3, '错词本聚合3词');
eq(store.inWrongPool(wrong6[0]), true, '错词在错词本中');
eq(store.getWrongWords()[0].batches.join(','), '1', '错词标记来源批次');
store.removeWrongWord(wrong6[0]);
eq(store.getStats().wrongCount, 2, '手动移除后剩2');
eq(store.inWrongPool(wrong6[1]), true, '其余错词仍在');

// ---- 场景7：学习模式朗读文本清理与连读接口（utils/tts.js）----
const tts = require(path.join(__dirname, '..', 'utils', 'tts.js'));
eq(tts.cleanText('n. 苹果'), '苹果', '朗读文本去掉词性标注(n.)');
eq(tts.cleanText('v. 放弃；抛弃'), '放弃，抛弃', '分号转逗号便于朗读停顿');
eq(tts.cleanText('adj. 高兴的；n. 高兴'), '高兴的，高兴', '多个词性标注全部清理');
eq(tts.cleanText('int. 你好'), '你好', 'int. 感叹词词性也被清理');
eq(tts.cleanText('n. 脚（复数 feet）'), '脚', '括号里的复数/拼写注释剥离，只留主义项');
eq(tts.cleanText('v. 骑 n. 旅程'), '骑 旅程', '多义项用空格连接时保留空格待拆分');
eq(tts.cleanText('擅长……'), '擅长……', '无词性标注的释义原样保留');
eq(typeof tts.speak, 'function', 'tts.speak 接口存在');
eq(typeof tts.speakPair, 'function', 'tts.speakPair 连读报读接口存在');
eq(tts.available(), true, '有道接口方案默认可用');
eq(tts.briefText('n. 名字；名称'), '名字', '报读取首个义项（去分号段）');
eq(tts.briefText('adj. 高兴的；n. 高兴'), '高兴的', '多个义项取第一段');
eq(tts.briefText('打扰一下；请原谅'), '打扰一下', '短词命中优先');
eq(tts.briefText('excuse me'), 'excuse me', '无分隔符原样保留');
// 中文播报分段（方案②：长释义拆段连播）
eq(tts.zhParts('n. 名字；名称'), ['名字', '名称'], '中文释义拆两段（清词性标注+分词）');
eq(tts.zhParts('adj. 高兴的；n. 高兴'), ['高兴的', '高兴'], '多词性释义拆两段');
eq(tts.zhParts('擅长……'), ['擅长……'], '无分隔词原样单段');
eq(tts.zhParts('第一，第二，第三，第四，第五').length, 4, '最多拆 4 段，保留前几义项');
eq(tts.zhParts('v. 骑 n. 旅程'), ['骑', '旅程'], '用空格连接的多义项按空格拆成两段');
eq(tts.zhParts('打扫 干净的'), ['打扫', '干净的'], '空格义项拆分');
eq(tts.zhParts('n. 脚（复数 feet）'), ['脚'], '括号注释剥离后只播主义项');
eq(tts.zhParts('/ 爱，喜爱'), ['爱', '喜爱'], '开头的斜杠残屑被过滤');
eq(tts.speakPair('hello', '你好', 2, 1200), 5400, '单段中文每遍 2.7s → 2 遍总时长');
eq(tts.speakPair('hello', '名字，名称', 2, 1200), 7400, '两段中文每遍 3.7s → 2 遍总时长');

// stopSpoken：清掉未播的定时器，并掐断正在播的音频（2026-11-29 起收起 / 离页即停）
const ttsOps7 = []; // [操作, 音频地址]；异步收尾时再核一次「被清掉的段没有补播」
global.wx.createInnerAudioContext = function () {
  return {
    src: '',
    stop: function () { ttsOps7.push(['stop', this.src]); },
    play: function () { ttsOps7.push(['play', this.src]); }
  };
};
tts.stopSpoken(); // 先清掉上面两次 speakPair 留下的定时器；播放器尚未创建，不应报错
eq(ttsOps7.length, 0, '播放器未创建时 stopSpoken 不报错、不产生音频操作');
tts.speak('hello', 'en_US');
eq(ttsOps7.filter(x => x[0] === 'play').map(x => x[1]), ['https://dict.youdao.com/dictvoice?audio=hello&type=1'], 'speak 立即播放英文');
const stops7 = ttsOps7.filter(x => x[0] === 'stop').length;
tts.speakPair('name', 'n. 名字；名称', 1, 800); // 内部先 stopSpoken（掐断 hello），再排英中三段
tts.stopSpoken();                                 // 显式停止：再掐一次，并清掉刚排的三段
eq(ttsOps7.filter(x => x[0] === 'stop').length, stops7 + 2, 'stopSpoken 掐断正在播的音频（speakPair 重入 1 次 + 显式调用 1 次）');

// ---- 场景8：教程总览（批次分章） ----
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
setDay(2026, 12, 1);
const bank8 = store.currentAccount().bank;
const ov8 = store.getOverview();
eq(ov8.totalBatches, Math.ceil(bank8.length / store.BATCH_SIZE), '总览批数=ceil(词库/35)');
eq(ov8.batches.length, ov8.totalBatches, '总览枚举全部批次');
eq(ov8.totalWords, bank8.length, '总览总词数=词库长度');
eq(ov8.learned, 0, '初始已学0词');
eq(ov8.batches[0].state, 'current', '未学前第1批为当前批');
eq(ov8.batches[0].count, 35, '首批35词');
eq(ov8.batches[1].state, 'todo', '第2批未学');
const last8 = ov8.batches[ov8.totalBatches - 1];
eq(last8.count, bank8.length - (ov8.totalBatches - 1) * store.BATCH_SIZE, '末批为剩余词数');

store.saveLearnedBatch(store.nextBatch()); // 学习第1批
let ovA = store.getOverview();
eq(ovA.batches[0].state, 'learning', '学习后第1批为复习中');
eq(ovA.batches[0].reviewsDone, 0, '第1批复习0/10');
eq(ovA.batches[1].state, 'current', '学习后第2批为当前批');
eq(ovA.batches[2].state, 'todo', '第3批未学');
eq(ovA.learned, 35, '已学35词');
eq(ovA.currentBatchNo, 2, '当前批号=2');

// 依次走完 10 次复习节点 → 第1批状态应为已完成
for (let r8 = 0; r8 < store.OFFSETS.length; r8++) {
  setDay(2026, 12, 1 + store.OFFSETS[r8]);
  store.finishReview(store.buildReviewSession(), {});
}
const ovB = store.getOverview();
eq(ovB.batches[0].state, 'done', '10次复习完成后第1批已完成');
eq(ovB.batches[0].reviewsDone, 10, '已完成10次复习');
eq(ovB.batches[0].wrongCount, 0, '全对无遗忘词');
eq(ovB.currentBatchNo, 2, '第2批仍为当前批');

// ---- 场景9：指定批次手动复习（教程总览页入口） ----
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
setDay(2026, 12, 20);
store.saveLearnedBatch(store.nextBatch()); // 批次1
const rec9 = store.getRecords()[0];
let s9 = store.buildBatchReviewSession(rec9.batchId);
eq(s9.due.length, 1, '手动复习仅含指定批次');
eq(s9.due[0].batchId, rec9.batchId, '批次 id 正确');
eq(s9.items.length, 35, '第1轮手动复习全部35词');
eq(s9.items[0].batchNo, 1, '词条携带批号');
// 忘2词
const f9 = {};
s9.items.slice(0, 2).forEach(function (i) { f9[i.word] = true; });
store.finishReview(s9, f9);
eq(store.getRecords()[0].reviewsDone, 1, '手动复习计为一次');
eq(store.getRecords()[0].wrongPool.length, 2, '答错进入遗忘池');
// 第2轮全对 → 遗忘池清0
s9 = store.buildBatchReviewSession(rec9.batchId);
eq(s9.items.length, 35, '第2轮仍复习全部35词');
store.finishReview(s9, {});
eq(store.getRecords()[0].wrongPool.length, 2, '全量轮首次答对仍保留遗忘池');
// 推进到 reviewsDone=3，第4轮起复习遗忘池（池中2词累计2次未达5）
s9 = store.buildBatchReviewSession(rec9.batchId);
store.finishReview(s9, {});
s9 = store.buildBatchReviewSession(rec9.batchId);
eq(s9.due[0].reviewsDone, 3, '将进行第4轮');
eq(s9.items.length, 2, '第4轮起复习遗忘池（池中2词计数未达5）');
// 未知批次 → 空会话
eq(store.buildBatchReviewSession('nope').due.length, 0, '未知批次返回空');

// ---- 场景10：任务看板状态与错词本自由复习 ----
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
eq(store.getStreak(), 0, '看板：无记录连续0天');
eq(store.getLastReview(), null, '看板：无记录最近复习为null');
eq(store.getNextDueInfo(), null, '看板：无记录下一任务为null');

setDay(2026, 12, 1); // 学习日
store.saveLearnedBatch(store.nextBatch()); // 批次1
setDay(2026, 12, 2); // 第1次复习：全对
store.finishReview(store.buildReviewSession(), {});
eq(store.getLastReview().date, '2026-12-02', '看板：上次复习日期');
eq(store.getLastReview().total, 35, '看板：上次复习词数');
eq(store.getLastReview().wrong, 0, '看板：上次错词数');

setDay(2026, 12, 3); // 第2次复习：忘3个 → 产生错词
let s10 = store.buildReviewSession();
const f10 = {};
s10.items.slice(0, 3).forEach(function (i) { f10[i.word] = true; });
store.finishReview(s10, f10);
eq(store.getStats().wrongCount, 3, '看板：错词本3词');
eq(store.getStreak(), 2, '看板：连续2天复习(12/2,12/3)');
const nd10 = store.getNextDueInfo();
eq(nd10.batchNo, 1, '看板：下一任务批次');
eq(nd10.days, 1, '看板：下一任务1天后');
eq(nd10.date, '2026-12-04', '看板：下一任务日期(12/4)');

// 错词本自由复习
const fs10 = store.buildFreeReviewSession();
eq(fs10.items.length, 3, '自由复习=错词本词数');
eq(fs10.free, true, '自由会话有 free 标记');
// 词1记得、词2/3 忘记
const f10b = {};
fs10.items.slice(1).forEach(function (i) { f10b[i.word] = true; });
store.finishFreeReview(fs10, f10b);
eq(store.getStats().wrongCount, 2, '自由复习答对的词移出错词本');
eq(store.getRecords()[0].reviewsDone, 2, '自由复习不推进正式复习次数');
eq(store.getRecords()[0].wrongPool.length, 2, '忘记的词保留在遗忘池');

// 下次到期应仍按正式调度（自由复习不影响下一节点）
const nd10b = store.getNextDueInfo();
eq(nd10b.date, '2026-12-04', '自由复习后下一任务不变');

// ---- 场景11：拍照生词并入当前账号（R14：优先学习队列，原 photo 账号退役） ----
storage.vocab_photo_words_junior = []; // 队列清空
eq(store.currentAccount().id, 'junior', '当前为初中账号');
const jrCursor11 = storage.vocab_cursor_junior;
eq(store.addToAccountPhoto([
  { w: 'zzapple', m: 'n. 苹果', p: 'ˈæpl' },
  { w: 'zzbanana', m: 'n. 香蕉' },
  { w: 'zzapple', m: 'n. 苹果' } // 同批重复
]), 2, '收录2词（同批去重）');
eq(store.getAccountPhotoWords('junior').length, 2, '队列现有2词');
eq(store.getAccountPhotoWords('junior')[0].p, 'ˈæpl', '词条保留音标');
eq(store.getAccountPhotoWords('junior')[0].addedAt > 0, true, '词条记录收录时间');
eq(store.unlearnedPhotoWords().length, 2, '未学拍照词2个');
eq(store.inCurrentBank('zzapple'), true, '已收录判定命中队列');
eq(store.inCurrentBank(store.currentAccount().bank[0].w), true, '已收录判定命中静态库');
eq(store.inCurrentBank('zznothing'), false, '未收录词判定不命中');

const pb11 = store.nextBatch();
eq(pb11.photo, true, '拍照词优先成批（photo 标记）');
eq(pb11.words.map(w => w.w).join(','), 'zzapple,zzbanana', '按收录顺序取词');
store.saveLearnedBatch(pb11);
eq(storage.vocab_cursor_junior, jrCursor11, '学拍照批不动静态游标');

// 拍照批走完整复习流水线（学习日为场景10留下的 2026-12-03）
setDay(2026, 12, 4);
const s11 = store.buildReviewSession();
eq(s11.items.some(i => i.word === 'zzapple'), true, '拍照批次次日到期进入复习');
eq(s11.items.filter(i => i.word === 'zzapple')[0].phonetic, 'ˈæpl', '复习词条带音标（p 字段启用）');

// 再收录：已学词不重复、新词优先续接
eq(store.addToAccountPhoto([{ w: 'zzapple', m: 'n. 苹果' }, { w: 'zzcherry', m: 'n. 樱桃' }]), 1, '已收录词不重复进队');
eq(store.unlearnedPhotoWords().map(w => w.w).join(','), 'zzcherry', '未学队列只剩新词');
const pb12 = store.nextBatch();
eq(pb12.photo, true, '新词继续优先成批');
store.saveLearnedBatch(pb12);

// 队列学空后回落静态词库（游标未受拍照批影响）
const pb13 = store.nextBatch();
eq(pb13.photo, undefined, '队列空后回落静态批次');
eq(pb13.start, jrCursor11, '静态批次从原游标继续（无跳词/重复）');
// 切账号隔离：primary 队列独立
store.switchAccount('primary');
eq(store.unlearnedPhotoWords().length, 0, 'primary 队列独立为空');
store.switchAccount('junior');

// ---- 场景12：OCR 文本解析（utils/wordParser.js） ----
const parser = require(path.join(__dirname, '..', 'utils', 'wordParser.js'));
eq(parser.tokenize('Hello, world! hello WORLD'), ['hello', 'world'], '小写化+同图去重');
eq(parser.tokenize(["I'd like 3 apples", 'T-shirt & "go"']), ["i'd", 'like', 'apples', 't-shirt', 'go'], '词内保留撇号连字符、剥离标点数字');
eq(parser.tokenize('a I x be'), ['be'], '过滤少于2字母的token');
eq(parser.tokenize('congratulations oaskolongotrybecomeokeepoliveoeveny'), ['congratulations'], '滤除超16字母OCR粘连串、保留最长正常词');
eq(parser.tokenize(''), [], '空文本无结果');
eq(parser.tokenize(null), [], 'null 安全');

const builtIn12 = [{ w: 'name', m: 'n. 名字' }, { w: 'excuse me', m: '打扰一下' }];
const photo12 = [{ w: 'apple', m: 'n. 苹果' }];
eq(parser.buildCandidates(['Name apple spring name'], builtIn12, photo12),
  [{ w: 'name', known: true }, { w: 'apple', known: false }, { w: 'spring', known: false }],
  '内置命中标known(R04)、拍照已有不滤除（R15 置灰随批学）、保持出现顺序');
eq(parser.buildCandidates(['excuse me'], builtIn12, photo12),
  [{ w: 'excuse', known: false }, { w: 'me', known: false }],
  'v1 单词粒度（R03=A）：短语按单词提取');

// gluedCount / gluedList：被 MAX_LETTERS 过滤的超长粘连串计数与原文（拍照页提示 + [OCR] 日志回传依据）
eq(parser.gluedCount('congratulations oaskolongotrybecomeokeepoliveoeveny'), 1, '粘连串计数：超16字母计1、正常词不计');
eq(parser.gluedCount(['odialogueohonorschedule', 'ue']), 1, '数组入参逐行计数、短碎片不计');
eq(parser.gluedCount('hello world'), 0, '无粘连串返回0');
eq(parser.gluedCount(null), 0, 'null 安全');
eq(parser.gluedList('congratulations oaskolongotrybecomeokeepoliveoeveny'), ['oaskolongotrybecomeokeepoliveoeveny'], '粘连串原文列表');
eq(parser.gluedList(['odialogueohonorschedule', 'ue']), ['odialogueohonorschedule'], '列表只含超长token、短碎片不入列');

// 粘连还原（2026-10-01 真机日志定性：分隔符丢失、圈选符 ○ 识为 O/0 粘词首、字母基本正确）
const dictSeg = parser.buildDict([{ w: 'prove' }, { w: 'cough' }, { w: 'position' }, { w: 'mess' }, { w: 'punish' }]);
eq(parser.tokenize('OprovecoughOpositionOmessOpunish', dictSeg),
  ['prove', 'cough', 'position', 'mess', 'punish'],
  '标记切块+剥圈选符+词典切分：真机块3原文完整还原');
eq(parser.tokenize('OprovecoughOpositionOmessOpunish', parser.buildDict([{ w: 'position' }])),
  ['provecough', 'position', 'mess', 'punish'],
  '词典未覆盖的块原样保留为候选（交查义词典裁决），不因覆盖低丢弃标记串');
eq(parser.tokenize('comOdialog', parser.buildDict([{ w: 'dialog' }])), ['com', 'dialog'], '词中小写+大写边界切块（comOdialog）');
eq(parser.tokenize('packawakebottomrelativeatackOaimOdonate', parser.buildDict([{ w: 'relative' }, { w: 'aim' }, { w: 'donate' }])),
  ['packawakebottom', 'relative', 'atack', 'aim', 'donate'],
  '词典命中切出中段词、前后残段原样保留（真机块5形态）');
eq(parser.tokenize('homework', parser.buildDict([{ w: 'home' }, { w: 'work' }])), ['homework'], '≤16完整token不做词典切分（防误拆真词）');
eq(parser.tokenize('Oobey', parser.buildDict([{ w: 'obey' }])), ['obey'], '词首大写O圈选符剥离（Oobey→obey）');
eq(parser.tokenize('odialog', parser.buildDict([{ w: 'dialog' }])), ['dialog'], '词首小写o仅在剩余部分命中词典时剥离');
eq(parser.tokenize('xqzzkjwoiurasdlkjqw', dictSeg), [], '无标记超长串词典覆盖率不足→按噪声整串丢弃');
eq(parser.gluedList('xqzzkjwoiurasdlkjqw', dictSeg).length, 1, '噪声丢弃串计入粘连串统计');

// 真机五块原文 × 真实内置词库（junior+primary，仅 relative 命中）回归：
// 标记边界不依赖词典即可还原单词条块，词典命中额外切出中段词
const junior12 = require(path.join(__dirname, '..', 'data', 'junior.js'));
const primary12 = require(path.join(__dirname, '..', 'data', 'primary.js'));
const realDict12 = parser.buildDict(junior12, primary12);
const tiles12 = [
  'OspareOdassicdutysilyobehave',
  'OshockOmannerhono(u)rolitterboil',
  'OprovecoughOpositionOmessOpunish',
  'Ocirde0comOdialog(ue) odireOwealthOawOoppositeOrelOworstoai',
  'competeOelderdirect0packawakebottomrelativeatackOaimOdonate'
];
const out12 = parser.tokenize(tiles12, realDict12);
['spare', 'shock', 'position', 'mess', 'punish', 'dialog', 'wealth', 'opposite', 'compete', 'relative', 'aim', 'donate']
  .forEach(function (w) { eq(out12.indexOf(w) !== -1, true, '真机粘连串还原出关键词 ' + w); });

// ---- 场景13：有道查词解析与并发调度（utils/lookup.js） ----
const lk = require(path.join(__dirname, '..', 'utils', 'lookup.js'));
const entry13 = {
  ec: { word: [{ usphone: 'sprɪŋ', ukphone: 'sprɪŋ', trs: [
    { tr: [{ l: { i: ['n.', ' 春天；泉'] } }] },
    { tr: [{ l: { i: [{ '#text': 'v.' }, ' 跳，跃；突然弹开'] } }] },
    { tr: [{ l: { i: ['adj.', ' 有弹性的'] } }] },
    { tr: [{ l: { i: ['n.', ' 第四个义项'] } }] }
  ] }] }
};
eq(lk.parseEntry(entry13).m, 'n. 春天；v. 跳，跃', 'R07-A 精简：每词性块取首个子义、最多2个词性块');
eq(lk.parseEntry(entry13).p, 'sprɪŋ', '音标取美音');
eq(lk.parseEntry({ ec: { word: [{ trs: [] }] } }), null, '无义项返回null');
eq(lk.parseEntry({ input: 'x' }), null, '无词典词条返回null');
eq(lk.parseEntry(null), null, '空数据安全');

// R07-A：K12 精简细则（人名块跳过 / 语域标注子义跳过且保词性前缀 / 总长边界收缩）
const entry13b = { ec: { word: [{ usphone: 'b', trs: [
  { tr: [{ l: { i: ['n.', ' 底，底部；尽头，远端；臀部'] } }] },
  { tr: [{ l: { i: ['【名】', ' （Litter）（匈、德）利特（人名）'] } }] },
  { tr: [{ l: { i: ['v.', ' 处罚，惩罚；<非正式>贪婪地吃喝'] } }] }
] }] } };
eq(lk.parseEntry(entry13b).m, 'n. 底，底部；v. 处罚，惩罚', '「【名】人名」整块跳过');
const entry13c = { ec: { word: [{ trs: [
  { tr: [{ l: { i: ['v.', ' <非正式>利用失误；处罚，惩罚'] } }] }
] }] } };
eq(lk.parseEntry(entry13c).m, 'v. 处罚，惩罚', '首子义为语域标注时跳过且词性前缀拼回');
const entry13d = { ec: { word: [{ trs: [
  { tr: [{ l: { i: ['adj.', ' 备用的，外加的；不用的，闲置的'] } }] },
  { tr: [{ l: { i: ['v.', ' 抽出，拿出（时间、金钱等）；饶恕，赦免'] } }] }
] }] } };
eq(lk.parseEntry(entry13d).m, 'adj. 备用的，外加的；v. 抽出，拿出（时间、金钱等）', '30字内保留两词性与括号补充');
const entry13e = { ec: { word: [{ trs: [
  { tr: [{ l: { i: ['n.', ' ' + '很长'.repeat(15)] } }] },
  { tr: [{ l: { i: ['v.', ' 短义'] } }] }
] }] } };
eq(lk.parseEntry(entry13e).m, 'n. ' + '很长'.repeat(15), '总长超上限时收缩后续词性块、首块整块保留');

// lookupMany：stub wx.request（5ms 异步返回），验证并发上限、顺序保持与失败标记
const calls13 = [];
global.wx.request = function (opts) {
  calls13.push(opts.data.q);
  setTimeout(function () {
    if (opts.data.q === 'bad') return opts.fail && opts.fail();
    opts.success({ data: entry13 });
  }, 5);
};
function finish() {
  // 场景7 收尾核验：此时真实定时器已有机会触发，被 stopSpoken 清掉的英中各段不应补播
  eq(ttsOps7.filter(x => x[0] === 'play').length, 1, 'stopSpoken 清掉未播的定时器（之后的英中各段都没有再播）');
  console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
}
const words13 = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];
const p13 = lk.lookupMany(words13);
eq(calls13.length, 4, '并发上限4（6词先发4路）');
p13
  .then(function (rs) {
    eq(rs.length, 6, '批量查词返回全部结果');
    eq(rs.map(r => r.w).join(','), words13.join(','), '结果保持入参顺序');
    eq(rs.every(r => r.ok), true, '全部查词成功');
    eq(calls13.length, 6, '全部发起请求');
    return lk.lookupMany(['go', 'bad']);
  })
  .then(function (rs) {
    eq(rs[0].ok, true, '成功词带结果');
    eq(rs[0].m, lk.parseEntry(entry13).m, '成功词条目含释义');
    eq(rs[1].ok, false, '失败词标记待补义');
    eq(rs[1].w, 'bad', '失败词保留原词');
  })
  .then(finish);

// ---- 场景14：OCR 小图放大与分块（utils/ocr.js 纯函数，不依赖 wx） ----
// 同步断言先于场景13的异步回调执行，pass/fail 在 finish 前累计完毕
const ocr = require(path.join(__dirname, '..', 'utils', 'ocr.js'));

// upscaleFor：大图不放大、短边已达标不放大、按短边补齐、封顶3倍
eq(ocr.upscaleFor(3000, 826), 1, '大图（长边>1280）不放大');
eq(ocr.upscaleFor(1280, 640), 1, '短边已达 MIN_SHORT_EDGE 不放大');
eq(ocr.upscaleFor(960, 320), 2, '短边不足按 640/短边 放大（320→640 为2倍）');
eq(ocr.upscaleFor(640, 200), 3, '放大倍数封顶3倍');
eq(ocr.upscaleFor(963, 246) > 2.5 && ocr.upscaleFor(963, 246) <= 3, true, 'english.jpg 实例（963×246）放大约2.6倍');
eq(ocr.upscaleFor(500, 480) > 1.3 && ocr.upscaleFor(500, 480) < 1.4, true, '小图短边略缺按比例放大');

// regionsFor：以放大后的有效尺寸切块（963×246 ×2.60 → 2505×640 → 按列5块；
// 2505 = round(963×640/246)，块宽 549/597 与 2026-10-01 真机日志逐块一致）
eq(ocr.regionsFor(900, 1200), [{ x: 0, y: 0, width: 900, height: 1200 }], '小尺寸常规图单块识别（回归）');
eq(ocr.regionsFor(3000, 826).length, 5, '宽版圈选词表原图（3000×826）仍分5块（回归，2026-09-06 修复保持）');
eq(ocr.regionsFor(4000, 3000).length, 12, '大图 4×3 分块（回归）');
eq(ocr.regionsFor(2505, 640).map(function (r) { return [r.width, r.height]; }),
  [[549, 640], [597, 640], [597, 640], [597, 640], [549, 640]],
  'english.jpg 放大后（2505×640）按列分5块、块高=图高、中间块含48px两侧重叠（真机日志实证）');
eq(ocr.regionsFor(2505, 640).every(function (r) { return r.width <= 660; }), true, '分块宽度受 maxTileWidth 约束');

// ---- 场景15：LLM 识别结果解析（utils/llm.js 纯函数，R05-A 2026-10-01） ----
const llmMod = require(path.join(__dirname, '..', 'utils', 'llm.js'));
eq(llmMod.parseWords('["spring","autumn"]'), ['spring', 'autumn'], '标准 JSON 数组解析');
eq(llmMod.parseWords('```json\n["go","goes"]\n```'), ['go', 'goes'], '剥代码围栏');
eq(llmMod.parseWords('好的，识别结果如下：\n["apple", "banana"]\n以上。'), ['apple', 'banana'], '数组外附带说明文字容忍');
eq(llmMod.parseWords('["duty", 123, null, "shade"]'), ['duty', 'shade'], '非字符串项过滤');
eq(llmMod.parseWords('["dialogue","honor"]'), ['dialogue', 'honor'], '拼写注记还原（提示词在模型侧完成）');
eq(llmMod.parseWords('["a","b"'), ['a', 'b'], '非严格 JSON 落兜底引号提取');
eq(llmMod.parseWords(''), [], '空内容安全');
eq(llmMod.parseWords(null), [], 'null 安全');
eq(typeof llmMod.configured(), 'boolean', 'configured 返回布尔值（Key 已配置=true 走 LLM 主路线；为空=false 直接走 VK）');

// R06（2026-10-01 拍板）：识别自评注记 parseEntries / 单词纠错 parseCorrection / AUTO_FIX 开关
eq(llmMod.parseEntries('[{"w":"dialogue","note":"原图 dialog(ue)，已还原"}]'),
  [{ w: 'dialogue', note: '原图 dialog(ue)，已还原' }], 'parseEntries 对象数组（自评注记）');
eq(llmMod.parseEntries('["go", {"w":"honor","note":"还原"}]'),
  [{ w: 'go', note: '' }, { w: 'honor', note: '还原' }], '字符串与对象混排兼容');
eq(llmMod.parseEntries('```json\n[{"w":"spring","note":""}]\n```'),
  [{ w: 'spring', note: '' }], '剥代码围栏');
eq(llmMod.parseEntries('前缀文字 [{"w":"a","note":""}] 后缀'), [{ w: 'a', note: '' }], '数组外附带文字容忍');
eq(llmMod.parseEntries('["x", 123, {"note":"缺w"}]'), [{ w: 'x', note: '' }], '非法项过滤（数字/缺w对象）');
eq(llmMod.parseEntries('spring autumn'), [{ w: 'spring autumn', note: '' }], '无数组时兜底 parseWords 整行');
eq(llmMod.parseCorrection('{"w":"Attack","note":"图中为 attack"}'), { w: 'attack', note: '图中为 attack' }, 'parseCorrection 对象解析+小写化');
eq(llmMod.parseCorrection('```json\n{"w":"dialogue"}\n```'), { w: 'dialogue', note: '' }, '纠错剥围栏+缺note容错');
eq(llmMod.parseCorrection('图中单词是 "manner" 吧'), { w: 'manner', note: '' }, '纠错兜底引号提取');
eq(llmMod.parseCorrection('没有词'), null, '纠错无结果返回 null');
eq(llmMod.AUTO_FIX, false, 'R06-B 开关默认关闭（查义失败词不自动拉取建议）');

// ---- 场景16：拍照词删除联动清理（R14：removeWords 同步队列；R15 会话整体出批） ----
storage.vocab_photo_words_junior = [];
const words16 = [];
for (let i = 1; i <= 40; i++) {
  const n = i < 10 ? '0' + i : '' + i;
  words16.push({ w: 'qword' + n, m: 'n. 词' + n });
}
eq(store.addToAccountPhoto(words16), 40, '收录40词');
const b16 = store.nextBatch();
eq(b16.photo, true, '拍照批优先出批');
eq(b16.words.length, 40, 'R15：一次收录整体成批，不受35词上限（识别多少学多少）');
setDay(2027, 1, 1);
store.saveLearnedBatch(b16); // 拍照批：qword01~qword40 整批
setDay(2027, 1, 2);
store.finishReview(store.buildReviewSession(), { qword01: true, qword02: true });
eq(store.getRecords().slice(-1)[0].wrongPool.length, 2, '复习忘2词入遗忘池');

// 删除：已学在池 qword01 + 已学不在池 qword05 + 已学不在池 qword40（对象/字符串入参混用）
const r16 = store.removeWords([{ w: 'qword01' }, { w: 'qword05' }, 'qword40']);
eq(r16.removed, 3, '删除3词');
eq(r16.learned, 3, '其中已学3词（R15 整批学习后全为已学）');
eq(store.getAccountPhotoWords('junior').length, 37, '队列剩37');
eq(store.getAccountPhotoWords('junior').some(w => ['qword01', 'qword05', 'qword40'].indexOf(w.w) !== -1), false, '三词已移出队列');
const rec16 = store.getRecords().slice(-1)[0];
eq(rec16.words.length, 37, '拍照批快照移除3词');
eq(rec16.wrongPool.map(w => w.w).join(','), 'qword02', '遗忘池同步移除已删词');
eq(store.getWrongWords().some(w => w.word === 'qword01'), false, '错词本不含已删词');

// 总览快照化：拍照批按快照37词；会话学完后回落静态（无待学拍照批）
const ov16 = store.getOverview();
const qBatch16 = ov16.batches.filter(b => b.words.some(w => w.w === 'qword02'))[0];
eq(qBatch16.count, 37, '总览：拍照批按快照37词');
eq(qBatch16.wrongCount, 1, '总览：拍照批遗忘池1词');
const cur16 = ov16.batches.filter(b => b.state === 'current')[0];
eq(cur16.words[0].w, store.nextBatch().words[0].w, '总览：会话学完后当前批回落静态（与 nextBatch 一致）');
// 词库页数据：拍照词条目打 photo 标，状态快照反查
const e16 = {};
store.getBankEntries().forEach(function (e) { e16[e.w] = e; });
eq(e16['qword02'].learned, true, '词库页：已学拍照词 learned=true');
eq(e16['qword02'].photo, true, '词库页：拍照词带 photo 标');
eq(e16['qword36'].learned, true, '词库页：R15 整批40词，qword36 也已学（不再切35待学）');

// 边界：删不存在词 / 空入参为空操作
eq(store.removeWords(['nope']).removed, 0, '删不存在词为空操作');
eq(store.removeWords([]).removed, 0, '空入参安全');
// 清场：队列清空，避免影响后续场景的静态批次断言
storage.vocab_photo_words_junior = [];

// 静态账号：词库页数据 = 当前账号词库 + 快照反查状态（入口在首页「词库总量」，删除仅拍照本开放）
store.switchAccount('junior');
const recJ16 = store.getRecords()[0];
const eJ16 = {};
store.getBankEntries().forEach(function (x) { eJ16[x.w] = x; });
eq(store.getBankEntries().length, store.currentAccount().bank.length, '词库页=当前账号词库全量');
eq(eJ16[recJ16.words[0].w].learned, true, '静态账号已学词带状态');
eq(eJ16[recJ16.words[0].w].batchNo, recJ16.batchNo, '静态账号来源批次正确');
eq(eJ16[store.currentAccount().bank[store.getOverview().learned].w].learned, false, '游标处词为待学习');

// 静态词与拍照词混合删除：静态走软删除 + 游标左移，拍照只清队列（放在静态断言之后避免污染）
const jrBank16 = store.currentAccount().bank;
eq(store.addToAccountPhoto([{ w: 'mmix', m: 'n. 混合' }]), 1, '补1个拍照词');
const mixed16 = store.removeWords([{ w: 'mmix' }, jrBank16[1].w]);
eq(mixed16.removed, 2, '混合删除2词（1拍照+1静态）');
eq(storage.vocab_deleted_junior.indexOf(jrBank16[1].w) !== -1, true, '静态词进软删除集');
eq(store.getAccountPhotoWords('junior').some(x => x.w === 'mmix'), false, '拍照词从队列移除');
storage.vocab_photo_words_junior = []; // 清场

// ---- 场景17：静态词库删除联动（R09-2：全账号可删，静态=软删除） ----
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
storage.vocab_deleted_junior = [];
setDay(2027, 2, 1);
const b17 = store.nextBatch();
store.saveLearnedBatch(b17); // 批1：junior 前35词
setDay(2027, 2, 2);
const f17 = {};
f17[b17.words[0].w] = true; f17[b17.words[1].w] = true;
store.finishReview(store.buildReviewSession(), f17);
eq(store.getRecords()[0].wrongPool.length, 2, '静态库复习忘2词入遗忘池');

// 删：已学在池词0 + 已学不在池词2 + 待学词（原库第36词），字符串/对象入参混用
const junior17 = store.currentAccount().bank;
const r17 = store.removeWords([b17.words[0].w, { w: junior17[35].w }, b17.words[2].w]);
eq(r17.removed, 3, '静态库删3词');
eq(r17.learned, 2, '其中已学2词');
eq(store.currentBank().length, junior17.length - 3, '有效词库=原库-3（源文件不动）');
eq(storage.vocab_deleted_junior.length, 3, '软删除集记录3词');
const nb17 = store.nextBatch();
eq(nb17.start, 33, '游标左移后下一批起点=33');
eq(nb17.words[0].w, junior17[36].w, '下一批首词为原库第37词（无跳词/重复）');
const rec17 = store.getRecords()[0];
eq(rec17.words.length, 33, '批1快照移除2词');
eq(rec17.wrongPool.map(w => w.w).join(','), b17.words[1].w, '遗忘池只剩未删错词');
eq(store.getWrongWords().some(w => w.word === b17.words[0].w), false, '错词本不含已删词');
eq(store.removeWords([b17.words[0].w]).removed, 0, '已删词重复删除为空操作');
// 拍照「已收录」命中基于有效库：已删内置词可重新收录
eq(store.bankOf('junior').length, junior17.length - 3, 'bankOf=有效库');
eq(store.bankOf('junior').some(x => x.w === junior17[35].w), false, '已删词不在有效库');
// 总览快照化对静态账号同样成立
const ov17 = store.getOverview();
eq(ov17.batches[0].count, 33, '总览批1按快照33词');
eq(ov17.totalWords, junior17.length - 3, '总览总词数=有效库');

// ---- 场景18：单词拓展卡解析与缓存（utils/lookup.js R10；样本为 2026-10-02 接口实测摘录） ----
const smp18 = require(path.join(__dirname, 'link-samples.json'));

// happy：衍生词两组、近义词一组恰好 4 个、例句 3 条按长度升序
const l18h = lk.parseLinks(smp18.happy);
eq(l18h.rels.length, 2, 'happy 衍生词两组');
eq(l18h.rels[0], { pos: 'adv.', words: [{ w: 'happily', m: '快乐地；幸福地；幸运地；恰当地' }] }, '衍生词规范化（tran 去首空格）');
eq(l18h.rels[1].words[0].w, 'happiness', '名词衍生 happiness');
eq(l18h.synos, [{ pos: 'adj.', tran: '幸福的；高兴的；巧妙的', ws: ['pleased', 'glad', 'blessed', 'smart'] }], '近义词按词性分组、ws 数组化');
eq(l18h.sents.length, 3, '例句 3 条');
eq(l18h.sents.map(s => s.en.length).join(','), '26,26,27', '例句按长度升序（等长保持原序）');
eq(l18h.sents.every(s => s.hl.indexOf('<b>') >= 0), true, '例句高亮字段保留目标词加粗');

// increase：近义词原始每组 5 个 → 截断为 4
const l18i = lk.parseLinks(smp18.increase);
eq(l18i.synos[0].ws.length, 4, '近义词每组最多 4 个');
eq(l18i.synos[0].ws.indexOf('advance'), -1, '超出部分丢弃');
eq(l18i.synos.length, 3, 'increase 近义词三组（n./vi./vt.）');

// develop：例句原始顺序非升序，解析后重排
const l18d = lk.parseLinks(smp18.develop);
eq(l18d.sents.map(s => s.en.length).join(','), '35,36,46', '例句按长度升序重排');
eq(l18d.rels[0].words.length, 3, 'adj. 衍生组 3 词（developed/developing/developmental）');

// apple：无 rel_word 字段 → 衍生词为空数组，但例句仍 3 条 → 整体可用
const l18a = lk.parseLinks(smp18.apple);
eq(l18a.rels.length, 0, 'apple 无衍生词字段 → 空数组（页面按有无渲染）');
eq(l18a.sents.length, 3, 'apple 例句仍 3 条');

// 边界
eq(lk.parseLinks(null), null, '空数据安全');
eq(lk.parseLinks({ input: 'x' }), null, '三段全缺返回 null');

// 缓存命中不联网（复用场景 13 的 wx.request stub 与 calls13 计数；微任务先于 finish 执行）
storage.vocab_link_cache = { happy: l18h };
const calls18before = calls13.length;
lk.lookupLinks('happy').then(function (r) {
  eq(r.ok && r.cached, true, '拓展缓存命中');
  eq(r.links, l18h, '命中返回缓存内容');
  eq(calls13.length, calls18before, '缓存命中不发请求');
});

// ---- 场景19：学习日历日期集合（R11 打卡日历数据源，utils/store.js getActiveDays） ----
// junior 账号在场景17后：2027-02-01 学批次1、2027-02-02 完成第1次复习
eq(store.getActiveDays().join(','), '2027-02-01,2027-02-02', '学习日 = 批次创建日 + 复习日（去重升序）');

// ---- 场景20：宠物养成档位（R12，store.getPetInfo；场景17 后 junior 已学 33 词） ----
const pet20 = store.getPetInfo();
eq(pet20.stage, 0, '33 词 → 蛋阶段');
eq(pet20.emoji, '🥚', '蛋阶段 emoji');
eq(pet20.remaining, 2, '距破壳还差 2 词');
eq(pet20.pct, 94, '蛋阶段进度 = 33/35 ≈ 94%');
eq(store.PET_STAGES.length, 6, '六档形态');

// ---- 场景21：家庭榜跨账号汇总（R13，store.getAccountsOverview 不切账号） ----
const fam21 = store.getAccountsOverview();
eq(fam21.length, 2, '两账号都在榜（R14 photo 账号退役）');
const j21 = fam21.find(function (x) { return x.id === 'junior'; });
eq(j21.learned, 33, 'junior 已学 33 词（读指定账号存储键）');
eq(j21.petEmoji, '🥚', 'junior 宠物档位随榜带出');
const p21 = fam21.find(function (x) { return x.id === 'primary'; });
eq(p21.learned, 35, 'primary 已学 35 词（场景5 存量，未被场景17 重置）');
const descOk = fam21.every(function (x, i) { return i === 0 || fam21[i - 1].learned >= x.learned; });
eq(descOk, true, '按已学词数降序（primary 35 > junior 33）');
eq(store.currentAccount().id, 'junior', '汇总过程未切换当前账号');

// ---- 场景22：旧 photo 账号数据迁移（R14 migratePhotoAccount，app.js onLaunch 调用） ----
storage.vocab_photo_words_junior = []; // 清队列便于断言
storage.vocab_photo_migrated = '';     // 清迁移标记
storage.vocab_photo_bank = [
  { w: 'old1', m: 'n. 旧词1', addedAt: 1 },
  { w: 'old2', m: 'n. 旧词2', addedAt: 2 },
  { w: 'old3', m: 'n. 旧词3', addedAt: 3 },
  { w: 'spell', m: 'v. 拼写', addedAt: 4 } // 命中 junior 静态库 → 跳过（name 已被场景17 删，故用 spell）
];
storage.vocab_records_photo = [{
  batchId: 'bold1', batchNo: 1, date: '2026-09-10', start: 0, end: 1,
  words: [{ w: 'old1', m: 'n. 旧词1' }, { w: 'old2', m: 'n. 旧词2' }],
  reviewsDone: 1,
  wrongPool: [{ w: 'old1', m: 'n. 旧词1' }],
  reviewHistory: [{ date: '2026-09-11', round: 1, total: 2, wrong: 1 }]
}];
const before22 = store.getRecords().length;
eq(store.migratePhotoAccount('junior'), true, '迁移执行');
eq(store.getAccountPhotoWords('junior').map(x => x.w).join(','), 'old3',
  '未学词入队（已学2词靠记录迁移不重复入队；命中静态库的 spell 跳过）');
const rs22 = store.getRecords();
eq(rs22.length, before22 + 1, 'photo 学习记录追加1批');
const m22 = rs22[rs22.length - 1];
eq(m22.batchNo, before22 + 1, '批次号接续重排');
eq(m22.words.length, 2, '迁移批快照2词');
eq(m22.wrongPool.length, 1, '遗忘池随迁');
eq(m22.reviewHistory.length, 1, '复习历史随迁');
eq(m22.date, '2026-09-10', '学习日期保留');
eq(store.unlearnedPhotoWords().map(x => x.w).join(','), 'old3', '迁移的未学词进入优先队列');
const pb22 = store.nextBatch();
eq(pb22.photo === true && pb22.words.map(x => x.w).join(','), 'old3',
  'R15：会话键已初始化时迁移未学词同步包成会话，nextBatch 整体出批');
// 防重跑：再次调用为空操作；源键保留（误迁可清标记换目标重跑）
eq(store.migratePhotoAccount('junior'), false, '已迁移标记防重跑');
eq(storage.vocab_photo_bank.length, 4, '源词库键保留不删');

// ---- 场景23：拍照会话整体出批（R15：一次拍照 = 一个学习单元，灰词随批学） ----
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
storage.vocab_photo_words_junior = [];
storage.vocab_photo_sessions_junior = []; // 显式初始化（跳过 legacy 包裹路径）
setDay(2027, 3, 1);
const bank23 = store.currentBank().slice(); // 场景17 删除后的有效库（快照用）

// 前置：队列灰词 = 已学过的拍照词 grayq；再学一批静态词（bank23[0] 在其中、bank23[40] 不在其中）
eq(store.addToAccountPhoto([{ w: 'grayq', m: 'n. 队列灰词', p: 'ɡreɪ' }]), 1, '前置：队列造1词');
store.saveLearnedBatch(store.nextBatch());          // 拍照批：grayq
store.saveLearnedBatch(store.nextBatch());          // 静态批1：bank23[0~34]

// 一次拍照：2 新词 + 2 教材灰词 + 1 队列灰词，按照片出现顺序交错
const r23 = store.savePhotoSession([
  { w: 'newa', m: 'n. 新A', p: 'pA' },
  { w: bank23[0].w, gray: true },   // 教材灰词（静态批1已学）
  { w: 'grayq', gray: true },       // 队列灰词（拍照已学）
  { w: bank23[40].w, gray: true },  // 教材灰词（待学，游标后 → 顺带巩固）
  { w: 'newb', m: 'n. 新B' }        // 新词无音标
]);
eq(r23, { added: 2, gray: 3, total: 5 }, '收录结果：新收2 + 灰词3 = 会话5词');
eq(store.getAccountPhotoWords('junior').length, 3, '队列只增新词（grayq/newa/newb，灰词不入队）');
const ses23 = store.getPhotoSessions('junior');
eq(ses23.length, 1, '收录后1个待学会话');
eq(ses23[0].words.map(w => w.w).join(','),
  ['newa', bank23[0].w, 'grayq', bank23[40].w, 'newb'].join(','),
  '会话词单按照片出现顺序（新词灰词交错）');
eq(ses23[0].words[0].m, 'n. 新A', '新词带查义释义');
eq(ses23[0].words[1].m, bank23[0].m, '教材灰词取教材释义快照');
eq(ses23[0].words[2].m, 'n. 队列灰词', '队列灰词取队列释义快照');
eq(ses23[0].words[2].p, 'ɡreɪ', '灰词音标随快照带入');

// 出批：会话整体成批（batchNo 接续 = 第3批）
const b23 = store.nextBatch();
eq(b23.photo === true && b23.words.length === 5 && b23.batchNo === 3, true, '会话整体出批（5词，不受35上限）');
// 总览：当前批 = 待学会话；已学按词去重（灰词不重复计）
const ov23 = store.getOverview();
eq(ov23.learned, 36, '已学36词（35静态+grayq），灰词未入批前不虚增');
const cur23 = ov23.batches.filter(b => b.state === 'current')[0];
eq(cur23.count, 5, '总览：待学会话整体成批5词');
eq(cur23.words.some(w => w.w === 'grayq'), true, '总览当前批含队列灰词');
// 学完会话移除，回落静态（游标不动、顺带巩固不跳词）
store.saveLearnedBatch(b23);
eq(store.getPhotoSessions('junior').length, 0, '学完会话自动移除');
const b23n = store.nextBatch();
eq(b23n.photo, undefined, '会话学完回落静态批次');
eq(b23n.start, 35, '静态游标不受拍照批影响（第35位起）');
eq(b23n.words[0].w, bank23[35].w, '静态顺序不跳词（bank23[40] 留在原顺序，走到再学）');
// 统计按词去重：36 + 2 新词 + 1 个首次学习的教材灰词（bank23[40]）= 39；灰词重复不计
eq(store.getStats().learned, 39, '统计已学按词去重（拍照批含灰词不重复计数）');
eq(store.getPetInfo().learned, 39, '宠物成长口径同步去重');
eq(store.getAccountsOverview().find(x => x.id === 'junior').learned, 39, '家庭榜口径同步去重');

// 复习：同词多批同日到期 → 按词去重只复习一次，结果同步应用各批
setDay(2027, 3, 2);
const s23 = store.buildReviewSession();
eq(s23.due.length, 3, '3批同日到期（拍照grayq批 + 静态批1 + 拍照会话批）');
eq(s23.items.length, 39, '复习条目按词去重：35静态 + grayq + newa/bank23[40]/newb');
store.finishReview(s23, { newa: true });
eq(store.getRecords()[2].wrongPool.map(w => w.w).join(','), 'newa', '答错词进拍照批遗忘池');
eq(store.getRecords()[0].wrongPool.length, 0, '灰词答对不污染旧批遗忘池');
eq(store.getWrongWords().find(w => w.word === 'newa').batches.join(','), '3', '错词本标记拍照批号');

// 删除联动：待学会话词单同步清理，会话删空自动移除
eq(store.addToAccountPhoto([{ w: 'pd1', m: 'n. 待删1' }, { w: 'pd2', m: 'n. 待删2' }, { w: 'pd3', m: 'n. 待删3' }]), 3, '再造待学会话');
store.removeWords(['pd2']);
eq(store.getPhotoSessions('junior')[0].words.map(w => w.w).join(','), 'pd1,pd3', '会话词单同步移除已删词');
store.removeWords(['pd1', 'pd3']);
eq(store.getPhotoSessions('junior').length, 0, '会话删空自动移除');

// ---- 场景24：会话键首次读取的 legacy 初始化（R14 队列未学词自动包会话） ----
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
storage.vocab_photo_words_junior = [
  { w: 'lg1', m: 'n. 旧1', addedAt: 1 },
  { w: 'lg2', m: 'n. 旧2', addedAt: 2 }
];
delete storage.vocab_photo_sessions_junior; // 模拟升级后首次读取（键不存在）
const ses24 = store.getPhotoSessions('junior');
eq(ses24.length, 1, 'legacy 初始化：未学队列词包成1个历史会话');
eq(ses24[0].words.map(w => w.w).join(','), 'lg1,lg2', '会话含全部未学队列词');
const pb24 = store.nextBatch();
eq(pb24.photo === true && pb24.words.length === 2, true, 'legacy 会话整体优先出批');
// 已进学习记录的队列词不重复入会话
storage.vocab_records_junior = [{
  batchId: 'blg', batchNo: 1, date: '2027-03-01', start: -1, end: -1,
  words: [{ w: 'lg1', m: 'n. 旧1' }], reviewsDone: 1, wrongPool: [], reviewHistory: []
}];
delete storage.vocab_photo_sessions_junior;
eq(store.getPhotoSessions('junior')[0].words.map(w => w.w).join(','), 'lg2', '已学词不进 legacy 会话');

// ---- 场景25：正确率聚合 / 排期推演 / 逐词忘记记录 / 顽固词（R21） ----
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
storage.vocab_photo_words_junior = [];
storage.vocab_photo_sessions_junior = [];
setDay(2027, 4, 1);
store.saveLearnedBatch(store.nextBatch()); // 静态批1：2027-04-01 学习，35词

// 25a 逐词忘记记录 + 批次正确率（第1轮忘5 → 86%）
setDay(2027, 4, 2);
let s25 = store.buildReviewSession();
const f25a = {};
s25.items.slice(0, 5).forEach(function (i) { f25a[i.word] = true; });
store.finishReview(s25, f25a);
let rec25 = store.getRecords()[0];
eq(rec25.reviewHistory[0].forgot.length, 5, 'R21 逐词记录：第1轮忘记的5词落库');
eq(rec25.reviewHistory[0].forgot.join(','),
  s25.items.slice(0, 5).map(function (i) { return i.word; }).join(','), '忘记词名单正确');
let acc25 = store.getBatchAccuracy(rec25);
eq(acc25.rounds, 1, '已复习1轮');
eq(acc25.acc, 86, '第1轮 30/35 → 综合正确率86');
eq(acc25.lastAcc, 86, '最近一次=唯一一次=86');
eq(acc25.trend, null, '首轮无趋势可比');

// 第2轮全对 → 综合93、最近100、趋势 up（同全量轮口径 86→100）
setDay(2027, 4, 3);
s25 = store.buildReviewSession();
store.finishReview(s25, {});
acc25 = store.getBatchAccuracy(store.getRecords()[0]);
eq(acc25.acc, 93, '两轮加权 65/70 → 93');
eq(acc25.lastAcc, 100, '最近一次全对 → 100');
eq(acc25.trend, 'up', '同口径（全量轮）86→100 趋势上升');

// 第3轮忘2词（已在池，标错不清零），第4轮（遗忘轮考遗忘池5词，+5天）忘1 → lastAcc=20，
// 此前无遗忘轮 → trend=null（口径分段，不与全量轮比较、不误报退步）
setDay(2027, 4, 4);
s25 = store.buildReviewSession();
const f25c = {};
s25.items.slice(0, 2).forEach(function (i) { f25c[i.word] = true; });
store.finishReview(s25, f25c);
setDay(2027, 4, 6);
s25 = store.buildReviewSession();
eq(s25.items.length, 5, '第4轮考遗忘池5词（累计制下前5词计数未达5仍留池）');
const pool25 = store.getRecords()[0].wrongPool.map(function (w) { return w.w; });
const f25d = {};
f25d[pool25[0]] = true;
store.finishReview(s25, f25d);
acc25 = store.getBatchAccuracy(store.getRecords()[0]);
eq(acc25.lastAcc, 80, '遗忘轮 4/5 → 最近正确率80');
eq(acc25.trend, null, '口径分段：首次遗忘轮趋势null（不与全量轮86/100比较）');

// 25b 排期推演：批1（date 4/1、reviewsDone=4、池5词）+ 新学批2（date 4/6）
store.saveLearnedBatch(store.nextBatch()); // 静态批2：2027-04-06
let fc25 = store.getReviewForecast(7);     // 今天=4/6
eq(fc25.length, 2, '排期：两个未来节点');
eq(fc25[0].date, '2027-04-07', '批2第1轮在4/7（全量轮）');
eq(fc25[0].words, 35, '批2到期词数=全量35');
eq(fc25[0].overdue, false, '未逾期');
eq(fc25[1].date, '2027-04-08', '批1第5轮在4/8');
eq(fc25[1].words, 5, '批1到期词数=遗忘池5词（遗忘轮口径）');

// 逾期：两批节点均已过 → 归入今天并标 overdue，同日聚合
setDay(2027, 4, 10);
const fc25b = store.getReviewForecast(7);
eq(fc25b.length, 1, '逾期批次归入今天聚合');
eq(fc25b[0].date, '2027-04-10', '聚合在今天');
eq(fc25b[0].days, 0, 'days=0');
eq(fc25b[0].overdue, true, '标记逾期');
eq(fc25b[0].words, 40, '同日两批合计40词（池5+全量35，无重复词）');
eq(fc25b[0].batches.length, 2, '批次明细保留两批');
eq(store.getReviewForecast(0).length, 1, 'days=0 只含今天');

// 25c 同词跨批去重（R15 灰词场景，手工构造同日到期且含同词的两批）
storage.vocab_records_junior = [
  { batchId: 't25x', batchNo: 1, date: '2027-04-01', start: -1, end: -1,
    words: [{ w: 'dup', m: 'x' }, { w: 'onlya', m: 'x' }], reviewsDone: 0, wrongPool: [], reviewHistory: [] },
  { batchId: 't25y', batchNo: 2, date: '2027-04-01', start: -1, end: -1,
    words: [{ w: 'dup', m: 'x' }, { w: 'onlyb', m: 'x' }], reviewsDone: 0, wrongPool: [], reviewHistory: [] }
];
setDay(2027, 4, 2);
const fc25c = store.getReviewForecast(7);
eq(fc25c.length, 1, '同日到期聚合一条');
eq(fc25c[0].words, 3, '同词去重：dup 只计一次（共3词）');
eq(fc25c[0].batches.length, 2, '批次明细保留两批');

// 25d 全局正确率汇总（手工构造：批1 两轮、批2 一轮，w2 跨批反复答错）
storage.vocab_records_junior = [
  { batchId: 's25a', batchNo: 1, date: '2027-04-01', start: -1, end: -1,
    words: [{ w: 'w1', m: 'n. 一' }, { w: 'w2', m: 'n. 二' }, { w: 'ok1', m: '' }, { w: 'ok2', m: '' }, { w: 'ok3', m: '' }],
    reviewsDone: 2, wrongPool: [],
    reviewHistory: [
      { date: '2027-04-02', round: 1, total: 5, wrong: 2, forgot: ['w1', 'w2'] },
      { date: '2027-04-03', round: 2, total: 5, wrong: 1, forgot: ['w2'] }
    ] },
  { batchId: 's25b', batchNo: 2, date: '2027-04-02', start: -1, end: -1,
    words: [{ w: 'w2', m: 'n. 二' }, { w: 'w3', m: 'n. 三' }, { w: 'w4', m: 'n. 四' }, { w: 'w5', m: 'n. 五' }, { w: 'w6', m: 'n. 六' }],
    reviewsDone: 1, wrongPool: [{ w: 'w2', m: 'n. 二' }],
    reviewHistory: [
      { date: '2027-04-05', round: 1, total: 5, wrong: 4, forgot: ['w2', 'w3', 'w4', 'w5'] }
    ] }
];
const sum25 = store.getAccuracySummary();
eq(sum25.acc, 53, '全局加权 8/15 → 53');
eq(sum25.batchesCounted, 2, '两批有复习记录参评');
eq(sum25.bestBatch.batchNo, 1, '最佳批=第1批（70）');
eq(sum25.weakBatches.length, 2, '仅两批参评，最需巩固取2');
eq(sum25.weakBatches[0].batchNo, 2, '最需巩固榜首=第2批（20）');
eq(sum25.byRound.length, 2, '轮次分布两条');
eq(sum25.byRound[0].full, true, '第1轮属全量轮');
eq(sum25.byRound[1].round, 2, '轮次升序');

// 25e 顽固词：w2 历史答错3次居首（批1两次+批2一次），仍在批2遗忘池；
// w1/w3/w4/w5 只错一次且已出池 → 不占位
const stub25 = store.getStubbornWords();
eq(stub25.length, 1, '只有 w2 反复答错（≥2次）');
eq(stub25[0].word, 'w2', 'w2 居首');
eq(stub25[0].count, 3, '历史答错3次');
eq(stub25[0].inPool, true, '当前仍在遗忘池');
eq(stub25[0].meaning, 'n. 二', '释义取最近一次答错所在批（批2）的快照');
eq(stub25[0].batches.join(','), '1,2', '跨批统计来源批次');

// 25f 空数据与旧记录容错
storage.vocab_records_junior = [];
eq(store.getAccuracySummary().acc, null, '无记录：全局正确率null');
eq(store.getReviewForecast(7).length, 0, '无记录：排期为空');
eq(store.getStubbornWords().length, 0, '无记录：无顽固词');
eq(store.getBatchAccuracy(null).acc, null, 'null record 安全');
storage.vocab_records_junior = [{
  batchId: 'old25', batchNo: 1, date: '2027-04-01', start: -1, end: -1,
  words: [{ w: 'oldw', m: '' }], reviewsDone: 1, wrongPool: [],
  reviewHistory: [{ date: '2027-04-02', round: 1, total: 4, wrong: 1 }] // R21 前旧记录无 forgot
}];
eq(store.getAccuracySummary().acc, 75, '旧记录（无forgot）正确率正常 3/4');
eq(store.getStubbornWords().length, 0, '旧记录无逐词数据不进顽固词（不炸）');
 
 
 

// ---- R22：全量复习轮也累计遗忘词答对计数（答错不清零，累计达 POOL_EXIT_CORRECTS 出池）----
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
setDay(2027, 5, 1);
store.saveLearnedBatch(store.nextBatch());
setDay(2027, 5, 2);
let s22 = store.buildReviewSession();
const f22 = {}; f22[s22.items[0].word] = true;
store.finishReview(s22, f22);
setDay(2027, 5, 3);
s22 = store.buildReviewSession();
store.finishReview(s22, {});
eq(store.getRecords()[0].wrongPool.length, 1, '全量轮首次答对后遗忘词仍保留');
setDay(2027, 5, 4);
s22 = store.buildReviewSession();
store.finishReview(s22, {});
eq(store.getRecords()[0].wrongPool.length, 1, '全量轮累计答对2次仍未达5：保留遗忘池');
eq(store.getRecords()[0].correctStreak[s22.items[0].word], 2, '全量轮逐轮累计计数：2次');

// ---- 场景26：新单词页增删本批单词（手动补充词 + 会话追加 + 删除联动，2026-10-27） ----
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
storage.vocab_photo_words_junior = [];
storage.vocab_photo_sessions_junior = [];
delete storage.vocab_batch_extras_junior;
setDay(2027, 6, 1);
const bank26 = store.currentBank().slice();

// 26a 教材批加词：并入当前批末尾、入拍照队列；重复加词被拒
eq(store.addToCurrentBatch({ w: 'exa', m: 'n. 补充A', p: 'pA' }), true, '加词返回true');
eq(store.addToCurrentBatch({ w: 'exa', m: 'x' }), false, '重复词返回false');
const b26 = store.nextBatch();
eq(b26.photo, undefined, '无会话时仍为教材批');
eq(b26.words.length, 36, '当前批 = 35 + 1 补充词');
eq(b26.words[35], { w: 'exa', m: 'n. 补充A', p: 'pA' }, '补充词带释义音标置于批末');
eq(b26.end - b26.start + 1, 35, 'start/end 保持教材切片口径');
eq(store.getAccountPhotoWords('junior').some(x => x.w === 'exa'), true, '补充词入拍照队列');
eq(store.getStats().totalWords, bank26.length + 1, '词库总量 +1');
const ov26 = store.getOverview();
eq(ov26.batches.filter(x => x.state === 'current')[0].count, 36, '总览当前批含补充词（与 nextBatch 同口径）');

// 26a2 加静态库已有词：取词库快照、不入队列（随批再学）
const bk26 = bank26[100];
eq(store.addToCurrentBatch({ w: bk26.w, m: '' }), true, '加库中已有词');
const b26b = store.nextBatch();
eq(b26b.words.length, 37, '再并入1词');
eq(b26b.words[36].w, bk26.w, '库中词并入批末');
eq(b26b.words[36].m, bk26.m, '释义取词库快照（非传入空值）');
eq(store.getAccountPhotoWords('junior').length, 1, '库中词不入队列');

// 26b 删除联动：删库中补充词 → extras 同步清理 + 静态软删除
store.removeWords([bk26.w]);
eq(storage.vocab_batch_extras_junior.length, 1, 'extras 移除被删词');
const b26c = store.nextBatch();
eq(b26c.words.length, 36, '批内不再含被删词');

// 26c 完成学习：快照含补充词、extras 清空、游标推进不含补充词
store.saveLearnedBatch(b26c);
eq(store.getRecords()[0].words.length, 36, '快照 36 词（35 静态 + exa）');
eq(storage.vocab_batch_extras_junior, [], '完成学习清空 extras');
eq(storage.vocab_cursor_junior, 35, '游标推进 35（补充词不占游标）');
const b26d = store.nextBatch();
eq(b26d.start, 35, '下一批从第 35 位继续');
eq(b26d.words.some(x => x.w === 'exa'), false, '补充词不重复进后续批');

// 26d 拍照批加词：追加进当前会话；新词入队列、库中词取快照
store.savePhotoSession([{ w: 'ph1', m: 'n. 照1' }]);
const bk26b = store.currentBank()[40]; // 已删1词后重取（删除位置在100，不影响前段）
eq(store.addToCurrentBatch({ w: 'ph2', m: 'n. 照2', p: 'p2' }), true, '拍照批加新词');
eq(store.addToCurrentBatch({ w: bk26b.w, m: '' }), true, '拍照批加库中词');
const ses26 = store.getPhotoSessions('junior');
eq(ses26[ses26.length - 1].words.map(w => w.w).join(','), ['ph1', 'ph2', bk26b.w].join(','), '会话词单按序追加');
eq(ses26[ses26.length - 1].words[2].m, bk26b.m, '库中词取快照释义');
eq(store.getAccountPhotoWords('junior').filter(x => x.w === 'ph2').length, 1, '新词入队列');
eq(store.getAccountPhotoWords('junior').some(x => x.w === bk26b.w), false, '库中词不入队列');
// 删会话词：队列与会话同步清理
store.removeWords(['ph2']);
const ses26b = store.getPhotoSessions('junior');
eq(ses26b[ses26b.length - 1].words.map(w => w.w).join(','), ['ph1', bk26b.w].join(','), '会话移除被删词');
eq(store.getAccountPhotoWords('junior').some(x => x.w === 'ph2'), false, '队列移除被删词');

// 26e extras-only 边界：库尽后补充词仍可出批，记入后游标不动
store.removeWords(['ph1', bk26b.w]); // 清空会话（bk26b 静态词同步软删除）
eq(store.getPhotoSessions('junior').length, 0, '会话删空移除');
storage.vocab_cursor_junior = store.currentBank().length; // 游标推到库尾
eq(store.nextBatch(), null, '库尾无补充词 → null');
eq(store.addToCurrentBatch({ w: 'exz', m: 'n. 边界' }), true, '库尾仍可加词');
const b26e = store.nextBatch();
eq(b26e !== null && b26e.words.length === 1 && b26e.words[0].w === 'exz', true, '纯补充词成批');
eq(b26e.start - b26e.end, 1, '空切片区间（start = end + 1）');
store.saveLearnedBatch(b26e);
eq(storage.vocab_cursor_junior, store.currentBank().length, '完成学习游标不动');
eq(store.nextBatch(), null, 'extras 清空后回到 null');

// ---- 场景27：两账号来回切换的数据隔离与一键初始化（resetAccountProgress，2026-11-09） ----
// 账号级键按「vocab_ 前缀 + _<账号id> 后缀」取全集：新增账号级键而漏进初始化清单时同样会失败
function accKeys27(id) {
  const o = {};
  Object.keys(storage).sort().forEach(function (k) {
    if (k.indexOf('vocab_') === 0 && k.slice(-(id.length + 1)) === '_' + id) o[k] = storage[k];
  });
  return JSON.stringify(o);
}
function exceptPointer27() {
  const o = {};
  Object.keys(storage).sort().forEach(function (k) { if (k !== 'vocab_account') o[k] = storage[k]; });
  return JSON.stringify(o);
}
['junior', 'primary'].forEach(function (id) {
  Object.keys(storage).forEach(function (k) { if (k.slice(-(id.length + 1)) === '_' + id) delete storage[k]; });
});
store.switchAccount('junior');
setDay(2027, 7, 1);

// 27a 初中：学一批、改视图偏好、删一个已学词、手动补词、拍照收词
const jBank27 = store.currentBank().slice();
const jb27 = store.nextBatch();
store.saveLearnedBatch(jb27);
store.setReviewView('list');
eq(store.removeWords([jb27.words[0].w]), { removed: 1, learned: 1 }, '初中删1个已学词');
eq(store.addToCurrentBatch({ w: 'exj', m: 'n. 初中补充' }), true, '初中手动补充词');
eq(store.savePhotoSession([{ w: 'phj1', m: 'n. 初中拍照1' }, { w: 'phj2', m: 'n. 初中拍照2' }]).added, 2, '初中拍照收2词');
const J27 = accKeys27('junior');

// 27b 切到小学：看不到初中的任何数据，初中存储不被改动
eq(store.switchAccount('primary'), true, '切到小学');
eq(store.getRecords().length, 0, '小学无学习记录');
const pb27 = store.nextBatch();
eq([pb27.batchNo, pb27.start, pb27.words[0].w, !!pb27.photo], [1, 0, store.currentAccount().bank[0].w, false], '小学从自己词库第1批第1词开始');
eq(pb27.words.some(x => ['exj', 'phj1', 'phj2'].indexOf(x.w) !== -1), false, '小学批次不含初中补充词/拍照词');
eq(store.getReviewView(), 'card', '小学不继承初中的视图偏好');
eq(store.getStats().totalWords, store.currentAccount().bank.length, '小学词库总量不含初中拍照词');
eq(store.inCurrentBank('phj1'), false, '初中拍照词不算小学已收录');
eq(store.getWrongWords().length, 0, '小学错词本为空');
eq(accKeys27('junior'), J27, '切换并读取小学后，初中存储不变');

// 27c 小学：学习、复习忘3词、删1个未学词、拍照收1词 → 只写小学的键
store.saveLearnedBatch(pb27);
setDay(2027, 7, 2);
const ps27 = store.buildReviewSession();
const pf27 = {};
ps27.items.slice(0, 3).forEach(function (it) { pf27[it.word] = true; });
store.finishReview(ps27, pf27);
eq(store.getWrongWords().length, 3, '小学错词本3词');
eq(store.removeWords([store.currentBank()[100].w]), { removed: 1, learned: 0 }, '小学删1个未学词');
eq(store.savePhotoSession([{ w: 'php1', m: 'n. 小学拍照1' }]).added, 1, '小学拍照收1词');
eq(accKeys27('junior'), J27, '小学的学习/复习/删词/收词不改初中存储');
const P27 = accKeys27('primary');

// 27d 切回初中：数据原样恢复
store.switchAccount('junior');
eq([store.getRecords().length, store.getRecords()[0].words.length], [1, 34], '初中仍为1批、删词后34词');
eq(store.getReviewView(), 'list', '初中视图偏好仍为列表');
eq(store.getWrongWords().length, 0, '初中错词本不含小学错词');
eq(store.getStats().totalWords, jBank27.length - 1 + 3, '初中词库总量 = 有效库 + 自己的拍照队列');
const jn27 = store.nextBatch();
eq([!!jn27.photo, jn27.words.map(x => x.w)], [true, ['phj1', 'phj2']], '初中优先出自己的拍照批');
eq(accKeys27('primary'), P27, '切回初中后，小学存储不变');

// 27e 家庭榜与各账号统计一致；来回切换（含首页同款读取）除当前账号指针外零写入
const fam27 = store.getAccountsOverview();
eq(fam27.find(f => f.id === 'junior').learned, store.getStats().learned, '家庭榜初中已学 = 初中统计');
store.switchAccount('primary');
eq(fam27.find(f => f.id === 'primary').learned, store.getStats().learned, '家庭榜小学已学 = 小学统计');
const before27 = exceptPointer27();
for (let i = 0; i < 20; i++) {
  store.switchAccount(i % 2 ? 'primary' : 'junior');
  store.getStats(); store.getOverview(); store.nextBatch(); store.getPetInfo(); store.getAccountsOverview();
}
eq(exceptPointer27(), before27, '来回切换20次后存储零变化（仅当前账号指针改变）');
eq([store.switchAccount('nobody'), store.currentAccount().id], [false, 'primary'], '未知账号 id 被拒，当前账号不变');

// 27f 一键初始化：只清当前账号的全部账号级键（含首页写入的宠物档位），另一账号与全局键不动
store.switchAccount('junior');
storage.vocab_pet_stage_junior = 1; // 首页 checkPetUp 写入的档位
storage.vocab_pet_stage_primary = 1;
const all27 = exceptPointer27();
eq(store.resetAccountProgress('nobody'), false, '未知账号初始化被拒');
eq(exceptPointer27(), all27, '被拒时不删任何键');
const P27b = accKeys27('primary');
const migrated27 = storage.vocab_photo_migrated;
eq(store.resetAccountProgress('junior'), true, '初始化初中');
eq(accKeys27('junior'), '{}', '初中账号级键全部清空');
eq(accKeys27('primary'), P27b, '小学数据不受影响');
eq([storage.vocab_photo_migrated, store.currentAccount().id], [migrated27, 'junior'], '迁移标记与当前账号保留');
const jr27 = store.nextBatch();
eq([jr27.batchNo, jr27.start, jr27.words[0].w, !!jr27.photo], [1, 0, jBank27[0].w, false], '初中回到第1批第1词（已删词恢复）');
eq([store.getStats().learned, store.getReviewView(), store.getWrongWords().length], [0, 'card', 0], '初中统计、偏好、错词本回到初始');

// ---- 场景28：已收录词可选随批学 + 手动录入会话 + 跨账号隔离与冷启动持久化（2026-11-10） ----
// 拍照页把「勾选」落到 store 的方式 = 只把勾选的词传给 savePhotoSession（已收录词带 gray）；
// 手动录入 = 同一函数第二参数 manual=true。本场景锁定这两条 store 契约及其账号隔离
['junior', 'primary'].forEach(function (id) {
  Object.keys(storage).forEach(function (k) { if (k.slice(-(id.length + 1)) === '_' + id) delete storage[k]; });
});
store.switchAccount('junior');
setDay(2027, 8, 1);
const jBank28 = store.currentBank().slice();
eq([store.nextBatch().start, store.getPhotoSessions('junior').length], [0, 0], '28 起点：初中教材第1批、无待学会话（同首页先读一次）');

// 28a 一次拍照识别到 3 个已收录词 + 1 个新词，用户取消勾选其中 1 个已收录词 → 页面只传勾选的 3 项
const r28a = store.savePhotoSession([
  { w: jBank28[0].w, gray: true },
  { w: 'pk1', m: 'n. 拍一', p: 'pk' },
  { w: jBank28[2].w, gray: true }
]);
eq(r28a, { added: 1, gray: 2, total: 3 }, '28a 勾选的已收录词2 + 新词1 = 会话3词');
let ses28 = store.getPhotoSessions('junior');
eq(ses28[0].words.map(w => w.w), [jBank28[0].w, 'pk1', jBank28[2].w], '28a 会话词单 = 勾选的词（保持出现顺序）');
eq(ses28[0].words.some(w => w.w === jBank28[1].w), false, '28a 未勾选的已收录词不进本次学习计划');
eq(store.getAccountPhotoWords('junior').map(x => x.w), ['pk1'], '28a 已收录词不重复入库（队列只增新词）');
eq([!!ses28[0].manual, store.currentBank().length], [false, jBank28.length], '28a 拍照会话不带手动标、教材库不受影响');

// 28a2 只勾选已收录词（教材词 + 队列词）也能成会话：纯复习批，不入队
eq(store.savePhotoSession([{ w: jBank28[5].w, gray: true }, { w: 'pk1', gray: true }]),
  { added: 0, gray: 2, total: 2 }, '28a2 纯已收录词会话（无新词）');
eq(store.getAccountPhotoWords('junior').length, 1, '28a2 纯已收录词会话不入队');
eq(store.savePhotoSession([]), { added: 0, gray: 0, total: 0 }, '28a2 一个都不勾选 → 不生成会话');
eq(store.getPhotoSessions('junior').length, 2, '28a2 空收录不产生空会话');

// 28b 手动录入会话：新词入队 + 会话，二者带 manual 标；库中已有词取快照不入队
eq(store.savePhotoSession([{ w: 'mn1', m: 'n. 手一', p: 'mn' }, { w: jBank28[9].w, gray: true }], true),
  { added: 1, gray: 1, total: 2 }, '28b 手动录入：新词1 + 已收录1');
ses28 = store.getPhotoSessions('junior');
eq(ses28.map(s => !!s.manual), [false, false, true], '28b 仅手动会话带 manual 标');
eq(store.getAccountPhotoWords('junior').map(x => [x.w, !!x.manual]), [['pk1', false], ['mn1', true]], '28b 仅手录词条带 manual 标');
let nb28 = store.nextBatch();
eq([nb28.photo, !!nb28.manual, nb28.words.length], [true, false, 3], '28b 会话先进先出：拍照会话先出批、无手动标');
store.saveLearnedBatch(nb28);              // 批1：拍照会话（3词）
store.saveLearnedBatch(store.nextBatch()); // 批2：纯已收录词会话（2词）
nb28 = store.nextBatch();
eq([nb28.photo, nb28.manual, nb28.words.map(w => w.w)], [true, true, ['mn1', jBank28[9].w]], '28b 手动会话出批带 manual 标（页面批次头据此标注）');
eq(nb28.words[1].m, jBank28[9].m, '28b 手动会话中的已收录词取词库释义快照');
const e28 = {};
store.getBankEntries().forEach(function (x) { e28[x.w] = x; });
eq([e28.pk1.photo, e28.pk1.manual, e28.mn1.photo, e28.mn1.manual, !!e28[jBank28[0].w].manual],
  [true, false, true, true, false], '28b 词库页：拍照词 / 手录词 / 教材词来源标');

// 28b2 新单词页「添加单词」入队同样带手动标；删会话词后会话的手动标保留
eq(store.addToCurrentBatch({ w: 'mn2', m: 'n. 手二' }), true, '28b2 新单词页加词进当前手动会话');
eq(store.getAccountPhotoWords('junior').filter(x => x.w === 'mn2')[0].manual, true, '28b2 新单词页添加的词入队带手动标');
eq(store.removeWords(['mn2']), { removed: 1, learned: 0 }, '28b2 删掉刚加的词');
ses28 = store.getPhotoSessions('junior');
eq([ses28.length, ses28[0].manual, ses28[0].words.map(w => w.w)], [1, true, ['mn1', jBank28[9].w]], '28b2 删会话词后手动标与其余词保留');

// 28c 跨账号：小学看不到初中的会话 / 队列；另一账号的同名词在本账号算新词、释义各自独立
const J28 = accKeys27('junior');
eq(store.switchAccount('primary'), true, '28c 切到小学');
const pBank28 = store.currentBank().slice();
const pn28 = store.nextBatch();
eq([!!pn28.photo, !!pn28.manual, pn28.start, pn28.words[0].w], [false, false, 0, pBank28[0].w], '28c 小学出自己的教材第1批（看不到初中的手动会话）');
eq(store.getPhotoSessions('primary').length, 0, '28c 小学无待学会话');
eq([store.inCurrentBank('mn1'), store.inCurrentBank('pk1')], [false, false], '28c 初中的手录词 / 拍照词不算小学已收录');
eq(store.getStats().totalWords, pBank28.length, '28c 小学词库总量不含初中收词');
eq(accKeys27('junior'), J28, '28c 切换并读取小学后，初中存储不变');
eq(store.savePhotoSession([{ w: 'mn1', m: 'n. 小学版手一' }, { w: pBank28[3].w, gray: true }], true),
  { added: 1, gray: 1, total: 2 }, '28c 小学手动录入：初中已有的手录词在小学算新词');
eq(accKeys27('junior'), J28, '28c 小学收词不改初中存储');
const P28 = accKeys27('primary');
store.switchAccount('junior');
const jn28 = store.nextBatch();
eq([jn28.manual, jn28.words.map(w => w.w)], [true, ['mn1', jBank28[9].w]], '28c 切回初中：手动会话原样');
eq(store.getAccountPhotoWords('junior').filter(x => x.w === 'mn1')[0].m, 'n. 手一', '28c 同名词各账号释义快照独立');
eq(store.getRecords().length, 2, '28c 初中学习记录仍为2批');
eq(accKeys27('primary'), P28, '28c 切回初中后，小学存储不变');
store.switchAccount('primary');
const pn28b = store.nextBatch();
eq([pn28b.manual, pn28b.words.map(w => w.w), pn28b.words[0].m], [true, ['mn1', pBank28[3].w], 'n. 小学版手一'], '28c 再切小学：自己的手动会话与释义');
eq(store.getRecords().length, 0, '28c 小学仍无学习记录');

// 28d 冷启动持久化：丢弃模块缓存重新加载 store（模拟杀进程重开），词库与学习计划全部来自存储
const storePath28 = require.resolve(path.join(__dirname, '..', 'utils', 'store.js'));
delete require.cache[storePath28];
const store28 = require(storePath28);
eq(store28 === store, false, '28d 重新加载得到全新模块实例（无内存残留）');
eq(store28.currentAccount().id, 'primary', '28d 冷启动后当前账号指针仍在');
eq(store28.nextBatch().words.map(w => w.w), ['mn1', pBank28[3].w], '28d 冷启动后小学学习计划仍在');
store28.switchAccount('junior');
eq([store28.getRecords().length, store28.nextBatch().manual, store28.getAccountPhotoWords('junior').map(x => x.w)],
  [2, true, ['pk1', 'mn1']], '28d 冷启动后初中学习记录 / 学习计划 / 词库仍在');
const before28 = exceptPointer27();
for (let i = 0; i < 20; i++) {
  store28.switchAccount(i % 2 ? 'primary' : 'junior');
  store28.getStats(); store28.getOverview(); store28.nextBatch(); store28.getBankEntries(); store28.getAccountsOverview();
}
eq(exceptPointer27(), before28, '28d 带手动会话来回切换20次后存储零变化（仅当前账号指针改变）');

// 28e 一键初始化只清当前账号的手动会话与手录词，另一账号的不受影响
store28.switchAccount('junior');
eq(store28.resetAccountProgress('junior'), true, '28e 初始化初中');
eq([!!store28.nextBatch().photo, store28.getAccountPhotoWords('junior').length, store28.getRecords().length],
  [false, 0, 0], '28e 初中的手动会话 / 手录词 / 记录清空，回落教材批');
eq(accKeys27('primary'), P28, '28e 小学的手动会话与词库不受影响');



// ---- 场景29：初学「未掌握」登记（R22：快测标忘/默写拼错落池 markBatchWordsForgot）----
// 28e 后初中账号已初始化：从这里开始干净批次。锁定契约：登记即刻进错词本、幂等、
// 批外词忽略、跨账号隔离；标忘不清零累计计数（2026-12-20 新规：累计答对5次出池、
// 答错不清零）；finishReview 返回 {addedWords, removedWords, remaining} 对象。
eq(store.currentAccount().id, 'junior', '29 当前为初中账号（28e 初始化后）');
setDay(2027, 5, 1);
store.saveLearnedBatch(store.nextBatch()); // 初中批1（35词，2027-05-01 学习）
const bid29 = store.getRecords()[0].batchId;
const m29 = store.getRecords()[0].words.slice(0, 3).map(w => w.w);
eq(store.markBatchWordsForgot(bid29, m29), 3, '29 标记3词落池，新入池3');
eq(store.getWrongWords().length, 3, '29 登记即刻进错词本（3词）');
eq(store.getRecords()[0].wrongPool.map(w => w.w), m29, '29 池内容=标记词');
eq(store.markBatchWordsForgot(bid29, m29), 0, '29 重复登记幂等：新入池0');
eq(store.getRecords()[0].wrongPool.length, 3, '29 幂等：池不变');
eq(store.markBatchWordsForgot(bid29, ['zzz-not-in-batch']), 0, '29 批内不存在的词不落池');
store.switchAccount('primary');
eq(store.getWrongWords().length, 0, '29 跨账号隔离：小学错词本不含初中登记词');
store.switchAccount('junior');
// 第1轮全量复习（5/2）：登记3词答对→streak=1 留池；第4词新忘入池
setDay(2027, 5, 2);
let s29 = store.buildReviewSession();
eq(s29.items.length, 35, '29 第1轮全量35词（登记不改变轮次内容）');
const f29a = {};
f29a[s29.items[3].word] = true;
eq(store.finishReview(s29, f29a).removedWords.length, 0, '29 首轮答对计数1未达5 → 出池0');
eq(store.getRecords()[0].wrongPool.length, 4, '29 池=3登记+1新忘');
eq(store.getRecords()[0].correctStreak[m29[0]], 1, '29 登记词累计答对1次');
// 第2轮全量（5/3）：登记3词答对（累计2）、上轮新忘词答对（累计1）、再新忘1词（入池不清零）
setDay(2027, 5, 3);
s29 = store.buildReviewSession();
const f29b = {};
f29b[s29.items[4].word] = true; // 第5词本轮新忘
const ret29b = store.finishReview(s29, f29b);
eq(ret29b.removedWords.length, 0, '29 累计未达5不出池：removedWords=0');
eq(ret29b.addedWords.length, 1, '29 本轮新忘1词计入 addedWords');
eq(store.getRecords()[0].wrongPool.length, 5, '29 池=3登记+上轮新忘+本轮新忘（答错不清零计数保留）');
eq(store.getWrongWords().length, 5, '29 错词本5词');

// ---- 场景30：巩固循环（R22：十轮完成后池非空的批每 7 天一轮，直至池空结业）----
// 手工构造：批1十轮完成、池2词（word4 已累计答对4次、w10 累计0次），末次复习 2027-05-20
const rs30 = store.getRecords();
const pool30a = rs30[0].wrongPool[0];
const pool30b = rs30[0].words[10];
rs30[0].reviewsDone = 10;
rs30[0].wrongPool = [pool30a, pool30b];
rs30[0].correctStreak = {};
rs30[0].correctStreak[pool30a.w] = 4;
rs30[0].correctStreak[pool30b.w] = 0;
rs30[0].reviewHistory = [{ date: '2027-05-20', round: 10, total: 1, wrong: 0, forgot: [] }];
storage.vocab_records_junior = rs30;
setDay(2027, 5, 26);
eq(store.getDueBatches().length, 0, '30 距末次复习<7天：无巩固任务');
const nd30 = store.getNextDueInfo();
eq([nd30.batchNo, nd30.date, nd30.days], [1, '2027-05-27', 1], '30 下一节点=巩固日5/27');
const fc30 = store.getReviewForecast(7);
eq(fc30.length, 1, '30 排期含巩固节点');
eq([fc30[0].date, fc30[0].words], ['2027-05-27', 2], '30 巩固节点=5/27 考池中2词');
eq(store.buildBatchReviewSession(bid29).items.length, 2, '30 指定批次复习放行巩固批（池非空）');
setDay(2027, 5, 27);
const s30 = store.buildReviewSession();
eq(s30.items.length, 2, '30 巩固轮只考遗忘池2词');
const ret30 = store.finishReview(s30, {});
eq(ret30.removedWords.length, 1, '30 全对：累计达5的词出池，另一词计数1留池');
eq(ret30.removedWords[0].w, pool30a.w, '30 出池名单=计数达阈值的词');
const r30 = store.getRecords()[0];
eq([r30.reviewsDone, r30.wrongPool.length], [11, 1], '30 巩固轮计入第11次，池剩1词');
eq(r30.reviewHistory[r30.reviewHistory.length - 1].round, 11, '30 历史记录 round=11（巩固轮口径）');
eq(store.getDueBatches().length, 0, '30 当天做完后未满7天：无新任务');
// 自由复习移出最后一词（主动自测口径：1 次答对即信任）→ 彻底结业
const free30 = store.buildFreeReviewSession();
eq(free30.items.length, 1, '30 自由复习=剩余池词');
eq(store.finishFreeReview(free30, {}), 1, '30 自由复习答对移出，返回1');
setDay(2027, 6, 5);
eq(store.getDueBatches().length, 0, '30 池空后不再产生巩固任务');
eq(store.getNextDueInfo(), null, '30 结业：无下一节点');
eq(store.getReviewForecast(7).length, 0, '30 结业：排期空');
eq(store.getStats().mastered, 35, '30 十轮+池空 → 全批词计入已掌握');

// ---- 场景31：LLM 请求回退链构建（utils/llm.js chainFrom 纯函数，不依赖 wx） ----
const llm = require(path.join(__dirname, '..', 'utils', 'llm.js'));
const key = (p, s) => p.repeat(32) + '.' + s.repeat(16); // 49 字符，满足 ≥20 长度校验
const chain31 = llm.chainFrom({
  apiKey: key('a', 'x'), model: 'glm-4.6v',
  fallbacks: [{ apiKey: key('b', 'y') }, { apiKey: 'short' }, null, { apiKey: key('c', 'z'), model: 'glm-5v-turbo' }, { model: 'glm-4.6v' }]
});
eq(chain31.length, 3, '31 主配置+两个有效 fallback 入链，无效项（短Key/null/无Key）被过滤');
eq(chain31[0].model, 'glm-4.6v', '31 主配置（收费模型）排链首');
eq(chain31[1].apiKey, key('b', 'y'), '31 fallback 按数组顺序排布（靠前优先）');
eq(chain31[1].model, 'glm-4.6v', '31 fallback 未写 model 时缺省主模型 glm-4.6v');
eq(chain31[2].model, 'glm-5v-turbo', '31 fallback 显式 model 按配置');
eq(llm.chainFrom({ apiKey: '', fallbacks: [{ apiKey: key('b', 'y') }] }).length, 1, '31 主 Key 无效但 fallback 有效时收费顶替入链');
eq(llm.chainFrom(null).length, 0, '31 配置缺失时空链不抛错');
eq(llm.chainFrom({ apiKey: key('a', 'x') })[0].model, 'glm-4.6v', '31 主配置未写 model 时缺省收费模型 glm-4.6v（2026-12-20 起无免费主路线）');
// 本地真实配置（gitignored，可能存在）：链首必为收费主路线 glm-4.6v（若已配置）
const real31 = llm.buildChain();
if (real31.length) eq(real31[0].model, 'glm-4.6v', '31 本地真实配置链首=收费主路线 glm-4.6v');

// ---- 场景31b：欠费/额度用尽分类（utils/llm.js isArrears 纯函数，2026-12-20 官方错误码表） ----
eq(llm.isArrears(429, 1113, '您的账户已欠费，请充值后重试'), true, '31b 1113 欠费=欠费类');
eq(llm.isArrears(429, 1308, '已达到 28000 credit 的使用上限。您的限额将在 2026-12-22 15:24 重置'), true, '31b 1308 额度窗口用尽=欠费类');
eq(llm.isArrears(429, 1310, '您已达到每周使用上限，您的限额将在下周重置'), true, '31b 1310 周/月上限=欠费类');
eq(llm.isArrears(429, 1316, '已达到 5 小时使用上限。主账号余额不足，无法使用超额按量付费。'), true, '31b 1316 上限+余额不足=欠费类');
eq(llm.isArrears(429, '1113', '您的账户已欠费，请充值后重试'), true, '31b 业务码为字符串时按数字归一');
eq(llm.isArrears(429, undefined, '您的账户已欠费，请充值后重试'), true, '31b 无业务码时 message 关键词兜底');
eq(llm.isArrears(429, 1302, '您的账户已达到速率限制，请您控制请求频率'), false, '31b 1302 限流不算欠费（重试类）');
eq(llm.isArrears(429, 1305, '该模型当前访问量过大，请您稍后再试'), false, '31b 1305 过载不算欠费（重试类）');
eq(llm.isArrears(401, 1000, '身份验证失败。'), false, '31b 401 鉴权失败不算欠费（配置问题）');
eq(llm.isArrears(500, 1200, 'API 调用失败'), false, '31b 500 服务端错误不算欠费');
eq(llm.isArrears(429, undefined, ''), false, '31b 无码无信息不算欠费');

// ---- 场景32（R23）：词库页分类与首页统计同源同口径 ----
// 直接铺两批记录：批1 十轮完成且池空（毕业）；批2 十轮完成但池中1词（R22 巩固中）。
// 验证 getBankEntries.mastered / 分类计数与 getStats 完全一致（首页四格 → 词库页 chips）。
setDay(2026, 11, 23);
storage.vocab_account = 'junior';
storage.vocab_deleted_junior = [];       // 清软删与队列，本场景只看静态库口径
storage.vocab_photo_words_junior = [];
const bk32 = store.currentBank();
storage.vocab_records_junior = [
  { batchId: 'b32-1', batchNo: 1, date: '2026-09-01', start: 0, end: 2,
    words: bk32.slice(0, 3), reviewsDone: 10, wrongPool: [], correctStreak: {},
    reviewHistory: [{ date: '2026-09-22', round: 10, total: 3, wrong: 0 }] },
  { batchId: 'b32-2', batchNo: 2, date: '2026-09-05', start: 3, end: 5,
    words: bk32.slice(3, 6), reviewsDone: 10, wrongPool: [bk32[5]], correctStreak: {},
    reviewHistory: [{ date: '2026-09-26', round: 10, total: 3, wrong: 1 }] }
];
const st32 = store.getStats();
eq([st32.learned, st32.learning, st32.mastered], [6, 3, 3], '32 统计：6学/3复习中/3掌握');
const e32 = {};
store.getBankEntries().forEach(function (x) { e32[x.w] = x; });
eq([e32[bk32[0].w].learned, e32[bk32[0].w].mastered], [true, true], '32 十轮+池空批的词 mastered=true');
eq([e32[bk32[4].w].learned, e32[bk32[4].w].mastered], [true, false], '32 同批池未空：批内其余词也未毕业（复习中）');
eq(e32[bk32[5].w].mastered, false, '32 遗忘池中的词不算已掌握');
eq(e32[bk32[6].w].learned, false, '32 未学词 learned=false');
// chips 计数（页面按 entries 现算）与 getStats 完全一致 = 单一分类来源
let cl32 = 0, cg32 = 0, cm32 = 0;
store.getBankEntries().forEach(function (x) {
  if (!x.learned) return;
  cl32++;
  if (x.mastered) cm32++; else cg32++;
});
eq([cl32, cg32, cm32], [st32.learned, st32.learning, st32.mastered], '32 词库页 chips 计数=首页统计（同源）');
// 批2 池非空产生巩固任务（「复习中」口径的调度面：毕业不只看轮数）
setDay(2026, 10, 3);
eq(store.getDueBatches().length, 1, '32 批2 到巩固节点产生任务，批1 池空无任务');

// ---- 场景33（R24）：新复习间隔 + 今日任务三态 + 并行批次进度推演 ----
eq(store.OFFSETS, [1, 2, 3, 5, 7, 9, 12, 14, 17, 21], '33 新间隔生效（第4~9轮各推后1天，第10轮仍21天）');

// 干净环境：2026-11-23 学批1
setDay(2026, 11, 23);
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
storage.vocab_photo_words_junior = [];
storage.vocab_photo_sessions_junior = [];
storage.vocab_deleted_junior = [];
// 33a 学习日（未学前）：todo，任务=新学（当天无复习）
let m33 = store.getTodayMission();
eq([m33.state, m33.hasReview, m33.hasNew, m33.newWords, m33.newBatchNo, m33.estMin],
  ['todo', false, true, 35, 1, 10], '33a 学习日未学：todo，仅新学35词，预计10分钟');
store.saveLearnedBatch(store.nextBatch());
// 学完当批 → done（当天已学不再推新学）+ 明日预告
m33 = store.getTodayMission();
eq([m33.state, m33.hasReview, m33.hasNew, m33.learnedToday, m33.reviewedToday],
  ['done', false, false, true, false], '33a 学完当批当天 → done');
eq([m33.tomorrow.batchNo, m33.tomorrow.round, m33.tomorrow.date, m33.tomorrow.words],
  [1, 1, '2026-11-24', 35], '33a 明日预告=批1第1轮');

// 33b 次日（11-24）：批1第1轮到期 + 新批可学（复习+新学并存）
setDay(2026, 11, 24);
m33 = store.getTodayMission();
eq([m33.state, m33.hasReview, m33.reviewWords, m33.hasNew, m33.newWords, m33.newBatchNo, m33.estMin],
  ['todo', true, 35, true, 35, 2, 15], '33b 次日：todo，复习35+新学35，预计15分钟');
// 做完复习再学批2 → done 态 + 明日预告
const s33 = store.buildReviewSession();
store.finishReview(s33, {});
store.saveLearnedBatch(store.nextBatch()); // 批2：2026-11-24 学
m33 = store.getTodayMission();
eq([m33.state, m33.hasReview, m33.hasNew, m33.reviewedToday, m33.learnedToday],
  ['done', false, false, true, true], '33b 复习+新学都完成 → done（当天已学批不再推新学）');
eq([m33.tomorrow.batchNo, m33.tomorrow.date, m33.tomorrow.days, m33.tomorrow.round, m33.tomorrow.words],
  [1, '2026-11-25', 1, 2, 35], '33b 明日预告=批1第2轮（同日多批取首个到期批）');

// 33c 并行进度：2 批并行，dayN/毕业日/时间线
const pb33 = store.getParallelBatches();
eq([pb33.activeCount, pb33.graduated.length], [2, 0], '33c 2批并行、无毕业批');
const b1_33 = pb33.active[0];
eq([b1_33.batchNo, b1_33.date, b1_33.dayN, b1_33.state, b1_33.reviewsDone],
  [1, '2026-11-23', 2, 'learning', 1], '33c 批1：第2天、learning、已复习1轮');
eq([b1_33.nextRound, b1_33.nextDate, b1_33.nextWords, b1_33.finalDate],
  [2, '2026-11-25', 35, '2026-12-14'], '33c 批1：下轮11-25考35词，毕业日=学习日+21');
eq(b1_33.timeline[0],
  { round: 1, planDate: '2026-11-24', doneDate: '2026-11-24', status: 'done', cons: false },
  '33c 批1第1轮：已完成（实际日期）');
eq([b1_33.timeline[1].planDate, b1_33.timeline[1].status], ['2026-11-25', 'future'], '33c 批1第2轮：future');
eq([b1_33.timeline[9].round, b1_33.timeline[9].planDate], [10, '2026-12-14'], '33c 时间线共10轮，末轮=毕业日');
const b2_33 = pb33.active[1];
eq([b2_33.dayN, b2_33.nextDate, b2_33.finalDate], [1, '2026-11-25', '2026-12-15'], '33c 批2：当天第1天，下轮与毕业日各晚一天');

// 33d 逾期标记：11-26 两批的 11-25 节点均未做
setDay(2026, 11, 26);
const pb33b = store.getParallelBatches();
eq(pb33b.active[0].timeline[1].status, 'overdue', '33d 批1第2轮逾期');
eq([pb33b.active[0].nextOverdueDays, pb33b.active[0].nextDueToday], [1, true], '33d 逾期1天、节点已到');
m33 = store.getTodayMission();
eq([m33.state, m33.hasReview, m33.reviewWords], ['todo', true, 70], '33d 逾期合并：两批70词今日待复习');

// 33e 全部毕业：库尽 + 十轮完成池空 → graduated
storage.vocab_cursor_junior = store.currentBank().length; // 静态词全部出批（游标到尾）
const g33 = store.getRecords();
g33.forEach(function (r) {
  r.reviewsDone = 10;
  r.wrongPool = [];
  r.reviewHistory = [{ date: '2026-11-20', round: 10, total: 35, wrong: 0, forgot: [] }];
});
storage.vocab_records_junior = g33;
m33 = store.getTodayMission();
eq(m33.state, 'graduated', '33e 无可学新批且无任何节点 → graduated');
eq(store.getParallelBatches().activeCount, 0, '33e 并行批清零');
eq(store.getParallelBatches().graduated.length, 2, '33e 两批全部毕业归组');
const g33t = store.getParallelBatches().graduated[0].timeline[9];
eq([g33t.status, g33t.doneDate], ['done', '2026-11-20'], '33e 毕业批末轮 done=实际完成日');

// ---- 场景34：错词本累计计数边界（连续答对4次留池 → 答错不清零 → 第5次答对出池）----
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
storage.vocab_photo_words_junior = [];
storage.vocab_photo_sessions_junior = [];
storage.vocab_deleted_junior = [];
delete storage.vocab_batch_extras_junior;
setDay(2027, 8, 1);
store.saveLearnedBatch(store.nextBatch()); // 批1：2027-08-01 学习
const w34 = store.getRecords()[0].words[0].w;
// 第1轮（8/2）：忘 w34 入池
setDay(2027, 8, 2);
let f34 = {}; f34[w34] = true;
store.finishReview(store.buildReviewSession(), f34);
// 第2~5轮连对：计数 1→4 递增、始终留池（阈值 5 未到不出池）
setDay(2027, 8, 3); // 第2轮（全量）
store.finishReview(store.buildReviewSession(), {});
eq(store.getRecords()[0].correctStreak[w34], 1, '34 答对1次：计数1、仍在池');
eq(store.getRecords()[0].wrongPool.length, 1, '34 计数1未达5：留池');
setDay(2027, 8, 4); // 第3轮（全量）
store.finishReview(store.buildReviewSession(), {});
eq(store.getRecords()[0].correctStreak[w34], 2, '34 答对2次：计数2');
setDay(2027, 8, 6); // 第4轮（遗忘轮，只考池）
eq(store.buildReviewSession().items.length, 1, '34 第4轮只考遗忘池1词');
store.finishReview(store.buildReviewSession(), {});
eq(store.getRecords()[0].correctStreak[w34], 3, '34 答对3次：计数3、留池');
setDay(2027, 8, 8); // 第5轮（遗忘轮）
store.finishReview(store.buildReviewSession(), {});
eq([store.getRecords()[0].correctStreak[w34], store.getRecords()[0].wrongPool.length],
  [4, 1], '34 答对4次：计数4、仍留池（差1次达阈值）');
// 第6轮答错：计数保留 4 不清零、留池
setDay(2027, 8, 10); // 第6轮（遗忘轮）
f34 = {}; f34[w34] = true;
const ret34 = store.finishReview(store.buildReviewSession(), f34);
eq([store.getRecords()[0].correctStreak[w34], store.getRecords()[0].wrongPool.length],
  [4, 1], '34 答错不清零：计数仍4、留池');
eq([ret34.addedWords.length, ret34.removedWords.length], [0, 0],
  '34 已在池的词答错：不重复计 added、不出池');
// 第7轮再答对：计数 5 → 达阈值自动出池
setDay(2027, 8, 13); // 第7轮（遗忘轮）
const ret34b = store.finishReview(store.buildReviewSession(), {});
eq(store.getRecords()[0].wrongPool.length, 0, '34 累计答对5次：出池');
eq(ret34b.removedWords.map(w => w.w).join(','), w34, '34 removedWords=达阈值词');
eq(store.inWrongPool(w34), false, '34 已不在错词本');

// ---- 场景35：finishReview 返回结构（多批到期合并会话：三段内容、跨批去重、corrects 取跨批最大）----
storage.vocab_records_junior = [
  { batchId: 'r35x', batchNo: 1, date: '2027-09-01', start: -1, end: -1,
    words: [{ w: 'dup', m: 'n. 批一', p: 'pd' }, { w: 'ax', m: 'n. 艾克斯' }],
    reviewsDone: 0, wrongPool: [], correctStreak: {}, reviewHistory: [] },
  { batchId: 'r35y', batchNo: 2, date: '2027-09-01', start: -1, end: -1,
    words: [{ w: 'dup', m: 'n. 批二' }, { w: 'by', m: 'n. 白洋' }],
    reviewsDone: 0, wrongPool: [], correctStreak: {}, reviewHistory: [] }
];
setDay(2027, 9, 2); // 两批第1轮同日到期
let s35 = store.buildReviewSession();
eq(s35.items.length, 3, '35 两批同日到期合并、dup 跨批去重');
const ret35a = store.finishReview(s35, { dup: true, ax: true });
eq(ret35a.addedWords.length, 2, '35 addedWords 跨批按词去重（dup 两批同入只计1条）');
eq(ret35a.addedWords.map(w => w.w).join(','), 'dup,ax', '35 新入池名单');
eq(ret35a.removedWords.length, 0, '35 removedWords 空');
eq(ret35a.remaining.length, 2, '35 remaining 跨批按词去重');
eq(ret35a.remaining.map(w => w.w).join(','), 'dup,ax', '35 remaining=仍在池词');
setDay(2027, 9, 3); // 第2轮全对：各词计数1
store.finishReview(store.buildReviewSession(), {});
// 直写制造跨批计数差（场景30 同款手法）：批1 dup=4、批2 dup=2
const rs35 = store.getRecords();
rs35[0].correctStreak.dup = 4;
rs35[1].correctStreak.dup = 2;
storage.vocab_records_junior = rs35;
setDay(2027, 9, 4); // 第3轮（全量）：dup 两批同答错
const ret35c = store.finishReview(store.buildReviewSession(), { dup: true });
eq(ret35c.addedWords.length, 0, '35 已在池的词答错不重复计入 added');
eq(ret35c.removedWords.length, 0, '35 答错不出池（计数保留）');
const dup35 = ret35c.remaining.filter(w => w.w === 'dup');
eq(dup35.length, 1, '35 remaining dup 跨批去重为一条');
eq(dup35[0].corrects, 4, '35 remaining corrects=跨批最大 max(4,2)');
setDay(2027, 9, 6); // 第4轮（遗忘轮，OFFSETS[3]=+5）：批1 dup 计数5 达阈值
const ret35d = store.finishReview(store.buildReviewSession(), {});
eq(ret35d.removedWords.length, 1, '35 批1 dup 计数5 达阈值出池');
eq(ret35d.removedWords[0].w, 'dup', '35 removed 词条=出池词');
eq(ret35d.removedWords[0].m, 'n. 批一', '35 removed 词条 m/p 取批次池内快照');
eq(ret35d.remaining.filter(w => w.w === 'dup')[0].corrects, 3, '35 批2 dup 仍留池（计数3）');

// ---- 场景36：标忘不清零累计计数（markBatchWordsForgot 幂等登记、不动 correctStreak，2026-12-20）----
storage.vocab_records_junior = []; storage.vocab_cursor_junior = 0;
storage.vocab_photo_words_junior = [];
storage.vocab_photo_sessions_junior = [];
storage.vocab_deleted_junior = [];
delete storage.vocab_batch_extras_junior;
setDay(2027, 10, 1);
store.saveLearnedBatch(store.nextBatch()); // 批1：2027-10-01
const bid36 = store.getRecords()[0].batchId;
const w36 = store.getRecords()[0].words[1].w;
setDay(2027, 10, 2);
store.finishReview(store.buildReviewSession(), {}); // 第1轮全对：各词计数1
setDay(2027, 10, 3);
store.finishReview(store.buildReviewSession(), {}); // 第2轮全对：各词计数2
eq(store.getRecords()[0].correctStreak[w36], 2, '36 前置：复习答对2次建立累计计数');
eq(store.markBatchWordsForgot(bid36, [w36]), 1, '36 标忘入池，新入池1');
eq(store.getRecords()[0].correctStreak[w36], 2, '36 标忘不清零：计数仍为2');
eq(store.inWrongPool(w36), true, '36 已入错词本');
eq(store.markBatchWordsForgot(bid36, [w36]), 0, '36 重复标忘幂等：新入池0');
eq(store.getRecords()[0].correctStreak[w36], 2, '36 幂等重标同样不清零');

// ---- 场景37：getTodayMission 空轮口径（到期但遗忘池全空也算复习任务，2026-12-20）----
storage.vocab_records_junior = [{
  batchId: 'r37', batchNo: 1, date: '2027-11-01', start: -1, end: -1,
  words: [{ w: 'w37', m: 'n. 三七' }], reviewsDone: 3, wrongPool: [], correctStreak: {},
  reviewHistory: [{ date: '2027-11-04', round: 3, total: 1, wrong: 0, forgot: [] }]
}];
storage.vocab_cursor_junior = store.currentBank().length; // 库尽 → 排除新学任务干扰
storage.vocab_photo_words_junior = [];
storage.vocab_photo_sessions_junior = [];
delete storage.vocab_batch_extras_junior;
setDay(2027, 11, 6); // 学习日+5 = OFFSETS[3] 到期，但池空（空轮）
const m37 = store.getTodayMission();
eq([m37.hasReview, m37.state, m37.reviewWords, m37.dueCount], [true, 'todo', 0, 1],
  '37 空轮口径：hasReview 按到期批判定（旧 items 门控下空轮恒 false、轮次冻结）');
const s37 = store.buildReviewSession();
eq(s37.items.length, 0, '37 空轮无复习词');
store.finishReview(s37, {});
eq(store.getRecords()[0].reviewsDone, 4, '37 空轮自动完成：reviewsDone 推进为4');

// ---- 场景38：getWrongWords 聚合 corrects 字段（多批取最大计数、旧记录缺省0）----
storage.vocab_records_junior = [
  { batchId: 'r38a', batchNo: 1, date: '2027-12-01', start: -1, end: -1,
    words: [{ w: 'cw', m: 'n. 西', p: 'pc' }, { w: 'onlya', m: 'n. 甲' }],
    reviewsDone: 3, wrongPool: [{ w: 'cw', m: 'n. 西', p: 'pc' }],
    correctStreak: { cw: 3 }, reviewHistory: [] },
  { batchId: 'r38b', batchNo: 2, date: '2027-12-01', start: -1, end: -1,
    words: [{ w: 'cw', m: 'n. 西' }, { w: 'onlyb', m: 'n. 乙' }],
    reviewsDone: 3, wrongPool: [{ w: 'cw', m: 'n. 西' }, { w: 'onlyb', m: 'n. 乙' }],
    correctStreak: { cw: 1, onlyb: 2 }, reviewHistory: [] }
];
const ww38 = store.getWrongWords();
const cw38 = ww38.filter(w => w.word === 'cw')[0];
eq(cw38.corrects, 3, '38 corrects=该词各批计数的最大值（max(3,1)）');
eq(cw38.batches.join(','), '1,2', '38 来源批次聚合不变');
eq(ww38.filter(w => w.word === 'onlyb')[0].corrects, 2, '38 单批词 corrects=本批计数');
// 旧记录无 correctStreak 字段 → 缺省 0（存量数据零迁移）
storage.vocab_records_junior = [{
  batchId: 'r38c', batchNo: 1, date: '2027-12-01', start: -1, end: -1,
  words: [{ w: 'legacy', m: '' }], reviewsDone: 1, wrongPool: [{ w: 'legacy', m: '' }],
  reviewHistory: [{ date: '2027-12-02', round: 1, total: 1, wrong: 1 }]
}];
eq(store.getWrongWords()[0].corrects, 0, '38 旧记录缺 correctStreak 缺省0');

