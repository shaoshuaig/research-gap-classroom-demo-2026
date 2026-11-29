// 缺口引擎 v0.2（本地、规则式、无外发）。只读原文；所有引文均取自原页并逐字核验。
// 规则：全部页扫描；参考文献标题之后不再计入；否定表述跳过。
// 题目：从原句的完整子句（未来研究的动宾结构、局限的限制子句、未决问题）改写为可回答的问题，
//       文献对象取自文件名（去编号与年份），不使用「该主题」之类占位词。
// 跨篇：只有同类表述、来自不同文献、且共享至少 3 个实词（或 1 个英文长词）时才列为「同主题候选」，需人工判断。

export const KIND_TEXT = { future: "未来研究", limit: "研究局限", open: "待解问题" };

const SIG = {
  future: /未来(?:的)?研究|后续(?:研究|工作)|今后(?:的)?研究|future (?:research|studies|work|investigations?)|further (?:research|investigation|studies)/i,
  limit: /局限性|局限在于|受限于|仅限于|样本(?:仅限|局限)|limitations? (?:of|include|is|are)|limited to|we (?:could not|did not) \w+/i,
  open: /尚不清楚|仍不清楚|尚缺乏|鲜有研究|研究不足|尚未.{0,12}?(?:研究|检验|探讨|明确)|little is known|remains? (?:unclear|unknown|underexplored)|lack of (?:evidence|research)|few studies have/i,
};
const ORDER = ["future", "limit", "open"];
const CJK = /[㐀-鿿]/;

// 核验键：NFKC、去掉所有空白。连字符断行已在 joinLines 中还原。
export function normKey(s) {
  return s.normalize("NFKC").replace(/\s+/g, "");
}

// 软换行连接：汉字之间直接连接，其余以空格连接；英文行尾连字符断词还原。
export function joinLines(raw) {
  const t = raw.replace(/\r/g, "").replace(/([A-Za-z])-\s*\n\s*([a-z])/g, "$1$2");
  return t
    .replace(/([^\n])\n(?!\n)([^\n])/g, (m, a, b) => (CJK.test(a) && CJK.test(b) ? a + b : a + " " + b))
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/([㐀-鿿])\s+(?=[㐀-鿿　-〿＀-￯])/g, "$1")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

// 句子切分：中文句末标点；英文句末句点（后接空格加大写或结尾，且前为字母数字）。
export function sentencesOf(text) {
  const out = [];
  const re = /.+?(?:[。！？；;!?]+|(?<=[A-Za-z0-9)\]"'])\.(?=\s+[A-Z"(\[]|\s*$)|$)/gs;
  let m;
  while ((m = re.exec(text))) {
    if (m[0].length === 0) { re.lastIndex++; continue; }
    const s = m[0].replace(/\s+/g, " ").trim();
    if (s.length >= 12 && s.length <= 600) out.push(s);
  }
  return out;
}

const REF_LINE = /^\s*(?:references|bibliography|参考文献)\s*[:：]?\s*$/im;
const JUNK = /^(?:limitations?|future (?:work|research)|局限性|未来研究)[.。:：]?$/i;

// 否定：信号词前紧邻「无/没有/不存在/no/without」则跳过（例：“没有局限”）。
function negated(s, index) {
  return /(?:无|没有|不存在|\bno|\bwithout)\s*$/i.test(s.slice(Math.max(0, index - 6), index));
}

// 扫描全部页。pages 为原始页文本数组；页码从 1 开始。
export function scanPages(pages) {
  const hits = [];
  const seen = new Set();
  let stop = false;
  pages.forEach((raw, i) => {
    if (stop) return;
    const ref = REF_LINE.exec(raw);
    const body = ref ? raw.slice(0, ref.index) : raw;
    if (ref) stop = true;
    const full = normKey(joinLines(raw));
    for (const s of sentencesOf(joinLines(body))) {
      const key = normKey(s);
      if (seen.has(key) || JUNK.test(s)) continue;
      for (const kind of ORDER) {
        const m = SIG[kind].exec(s);
        if (!m) continue;
        if (negated(s, m.index)) break;
        hits.push({ page: i + 1, kind, quote: s, verified: full.includes(key), lang: CJK.test(s) ? "zh" : "en" });
        seen.add(key);
        break;
      }
    }
  });
  return hits;
}

// 文件名 → 文献对象。只接受含中文且非泛名的题名片段；ASCII 文件名（如 zh-schedule）与泛名不作对象。
const GENERIC_NAME = /文献|论文|样例|样本|合成|演示|课程|讲义|资料|下载|教学|测试|草稿|^研究$|^文件$/;
export function objectOf(name) {
  const base = name.replace(/\.[^.]+$/, "");
  const segs = base.split(/_+/).map((x) => x.trim()).filter((x) => x && !/^(?:19|20)\d{2}$/.test(x) && !/^[A-Za-z]{0,3}\d{1,3}$/.test(x) && !/^[\x00-\x7f]+$/.test(x) && !/等$/.test(x));
  const cjk = segs.filter((x) => CJK.test(x) && !GENERIC_NAME.test(x) && x.length >= 4);
  if (!cjk.length) return "";
  return cjk.reduce((a, b) => (b.length > a.length ? b : a));
}

const clip = (s, n) => (s.length > n ? s.slice(0, n) : s).replace(/[，,、；;：:\s]+$/, "");

// 题目：全部由原句的完整子句改写为问题；只有真实中文题名才作为对象，不混拼中英文。
export function proposeTitle(hit, docName) {
  const obj = objectOf(docName);
  const s = hit.quote;
  if (hit.lang === "zh") {
    if (hit.kind === "future") {
      const m = /(?:未来(?:的)?研究|后续(?:研究|工作)|今后(?:的)?研究)(?:中)?[，,：:]?\s*(?:还|也|则|应|应当|应该|可以|可|需要|宜|有必要|将)*\s*(?:进一步)?(检验|验证|考察|评估|比较|探讨|分析|探索|关注|识别|研究)?\s*(.{4,140}?)(?:[。；;]|$)/.exec(s);
      const target = m ? clip(m[2].replace(/^[的之]/, ""), 90) : "";
      if (target) {
        const verb = m[1] || "";
        if (verb) return `如何${verb}${target}？`;
        return `如何${target}？`;
      }
      return "";
    }
    if (hit.kind === "limit") {
      const m = /(?:局限在于|局限性在于|局限性包括|受限于|仅限于|样本仅限于?|限于)[，,：:]?\s*(.{4,140}?)(?:[。；;]|$)/.exec(s);
      const lim = m ? clip(m[1], 90) : "";
      if (!lim) return `如何检验${obj ? "《" + obj + "》中" : ""}这项限制对结果的影响？——${clip(s, 76)}`;
      return obj ? `在${lim}之外，${obj}的结论是否仍然成立？` : `在${lim}之外，这一发现是否仍然成立？`;
    }
    const m = /(?:尚不清楚|仍不清楚|尚缺乏|鲜有研究|研究不足|尚未.{0,12}?(?:研究|检验|探讨|明确))[，,：:]?\s*(.{4,140}?)(?:[。；;]|$)/.exec(s);
    const open = m ? clip(m[1], 90) : "";
    if (!open) return "";
    return `${open}还需要哪些可检验的证据？`;
  }
  // 英文原句：题目全部英文，不混入中文对象。
  if (hit.kind === "future") {
    const m = /future (?:research|studies|work|investigations?)\s+(?:could|should|may|might|can|needs? to|will|must)\s+(?:also\s+)?(.{5,160}?)(?:[.;]|$)/i.exec(s);
    if (m) return `What research design could ${clip(m[1], 140)}?`;
    const direction = s.match(/(?:^|[,;:]\s*)([A-Za-z][^.;]{10,145}?)\s+is (?:an? |one )?(?:important |promising |key )?(?:direction|avenue|priority) for/i);
    if (direction) return `How could researchers investigate ${direction[1].trim().replace(/[?.]+$/, "")}?`;
    // A general call for more work does not identify a researchable question.
    return "";
  }
  if (hit.kind === "limit") {
    const m = /(?:limited to|limitations? (?:of|include|is|are)|we (?:could not|did not) \w+)\s+(.{4,160}?)(?:[.;]|$)/i.exec(s);
    if (m) return `Does the finding still hold beyond ${clip(m[1], 120)}?`;
    return `How could the limitation described here be tested? — ${clip(s, 110)}`;
  }
  const m = /(?:little is known|remains? (?:unclear|unknown|underexplored)|lack of (?:evidence|research)|few studies have)\s+(?:about|on|regarding|whether)?\s*(.{5,160}?)(?:[.;]|$)/i.exec(s);
  if (m) return `What evidence would resolve ${clip(m[1], 120)}?`;
  return "";
}

export function designFor(kind) {
  if (kind === "future") return { method: "在原文提出的后续方向上做可重复的对照或复现研究", sample: "与原研究情境不同的独立样本", metric: "与原文一致的核心变量，报告效应方向与稳健性", next: "先用原文公开数据做可行性检查，再确定样本量" };
  if (kind === "limit") return { method: "只改变原文说明的一个限制条件，其余设计保持一致", sample: "放宽限制后的样本（如地区、规模、对象范围）", metric: "与原文可比的指标，并报告稳健性检验", next: "把原文局限逐条列出，判断哪些能在本研究中解决" };
  return { method: "先梳理已有证据，再设计能回答该问题的实证或案例研究", sample: "待定，取决于可获得的数据", metric: "需与导师确定可测量指标", next: "检索该问题的既有证据，确认确实无人回答" };
}

// 置信理由：只描述证据强弱与局限，不判断真伪。
export function confidenceFor(card) {
  const r = [];
  r.push(card.verified ? "原句已在原页中逐字核验" : "原句未能逐字核验，请勿直接引用");
  r.push(card.supports.length ? `另有 ${new Set(card.supports.map(s => s.paperId)).size} 篇文献的同类句子可比（同主题候选，需人工判断是否同一缺口）` : "目前只有这一篇文献支持，证据较单薄");
  r.push("规则式抽取，题目由原句改写，未经人工判断");
  return r;
}

const GENERIC_ZH = new Set(["研究", "方法", "数据", "影响", "结果", "问题", "本文", "我们", "可以", "进行", "分析", "发现", "表明", "提出", "认为", "能够", "不同", "主要", "重要", "目前", "因此", "同时", "进一步", "但是", "而且", "如果", "以下", "以上", "可能", "需要", "之间", "这些", "那些", "并且", "一定", "样本", "局限", "未来", "后续", "情境", "地区", "行业", "企业", "项目", "工作", "模型", "在于", "仅限", "仍然", "尚未", "尚不", "清楚", "证据"]);
const GENERIC_EN = new Set(["study", "paper", "results", "research", "future", "limitations", "limited", "sample", "findings", "could", "should", "would", "these", "those", "their", "other", "based", "using", "shows", "show"]);

function tokensOf(s) {
  const out = new Set();
  for (const run of s.match(/[\u3400-\u9fff]+/g) || []) {
    for (let i = 0; i + 2 <= run.length; i++) {
      const t = run.slice(i, i + 2);
      if (!GENERIC_ZH.has(t)) out.add(t);
    }
  }
  for (const w of s.toLowerCase().match(/[a-z]{5,}/g) || []) if (!GENERIC_EN.has(w)) out.add(w);
  return out;
}

function sharedTerms(ta, tb) {
  return [...ta].filter((t) => tb.has(t));
}

// 生成候选卡片（确定性）。papers: [{id, name, pages, hits}]
export function buildCards(papers) {
  const cards = [];
  for (const p of papers) {
    for (const h of p.hits) {
      const id = `${p.id}|${h.page}|${h.kind}|${normKey(h.quote).slice(0, 48)}`;
      const title = proposeTitle(h, p.name);
      if (!title) continue;
      cards.push({ id, paper: p, page: h.page, kind: h.kind, quote: h.quote, verified: h.verified, lang: h.lang, title, supports: [] });
    }
  }
  for (const c of cards) c.tok = tokensOf(c.quote);
  for (const c of cards) {
    for (const d of cards) {
      if (d === c || d.paper.id === c.paper.id || d.kind !== c.kind) continue;
      const shared = sharedTerms(c.tok, d.tok);
      const enLong = shared.some((t) => /^[a-z]+$/.test(t));
      if (shared.length >= 3 || enLong) {
        c.supports.push({ paperId: d.paper.id, paperName: d.paper.name, page: d.page, quote: d.quote, verified: d.verified, shared: shared.slice(0, 6) });
      }
    }
  }
  for (const c of cards) {
    delete c.tok;
    c.design = designFor(c.kind);
    c.confidence = confidenceFor(c);
  }
  return cards;
}

// 排序：future 题优先，其次有真实研究对象的题，再是已核验原句；同主题候选不加分（共享词不等于同一缺口）。
export function rankCards(cards) {
  const score = (c) => (c.kind === "future" ? 8 : 0) + (objectOf(c.paper.name) ? 4 : 0) + (c.verified ? 2 : 0) + (c.kind === "limit" ? 1 : 0);
  const ranked = [...cards].sort((a, b) => score(b) - score(a));
  const seen = new Set(), first = [], remaining = [];
  for (const card of ranked) {
    if (seen.has(card.paper.id)) remaining.push(card);
    else { first.push(card); seen.add(card.paper.id); }
  }
  return first.concat(remaining);
}
