// 本地导入页：所有文献只在浏览器内存中处理；不请求后端、不调用模型、不上传文件。
import * as pdfjs from "./vendor/pdf.min.js";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.js", import.meta.url).href;
const CMAP_URL = new URL("./vendor/cmaps/", import.meta.url).href;

const MAX_ITEMS = 200;
const MAX_BYTES = 30 * 1024 * 1024;
const MAX_ZIP_BYTES = 300 * 1024 * 1024;
const ZIP_UNPACK_MAX = 400 * 1024 * 1024;
const ZIP_ENTRY_MAX = 500;
const SCAN_CHARS_PER_PAGE = 50;
const EXCERPT_MAX = 8;

const papers = []; // { id, name, size, hash, blob, status, error, pages, excerpts, lang, terms, url }
let busy = false;
let seq = 0;

const $ = (id) => document.getElementById(id);
const el = (tag, attrs, kids) => {
  const n = document.createElement(tag);
  if (attrs) for (const k of Object.keys(attrs)) {
    if (k === "class") n.className = attrs[k];
    else if (k === "dataset") Object.assign(n.dataset, attrs[k]);
    else n.setAttribute(k, attrs[k]);
  }
  for (const c of kids || []) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return n;
};

// ---------- 工具 ----------
const norm = (s) => s.normalize("NFKC").replace(/[\s­​-‏\u2028- 　﻿]+/g, "");
const fmtMB = (b) => (b / 1024 / 1024).toFixed(2) + " MB";

// ZIP 旧版文件名（未置 UTF-8 标志）会被按 latin1 读取，这里尝试还原。
function decodeName(name) {
  if (/^[\x00-\x7f]*$/.test(name) || ![...name].every((c) => c.charCodeAt(0) <= 255)) return name;
  const bytes = Uint8Array.from(name, (c) => c.charCodeAt(0));
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { /* 非 UTF-8 */ }
  try { return new TextDecoder("gb18030").decode(bytes); } catch { return name; }
}

async function sha256(buf) {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function notify(messages, kind = "warn") {
  const box = $("notice");
  box.replaceChildren(...messages.map((m) => el("p", { class: kind }, [m])));
}

function uniqueName(name) {
  if (!papers.some((p) => p.name === name)) return name;
  const m = name.match(/^(.*?)(\.pdf)?$/i);
  for (let i = 2; ; i++) {
    const cand = `${m[1]} (${i})${m[2] || ""}`;
    if (!papers.some((p) => p.name === cand)) return cand;
  }
}

// ---------- PDF 解析 ----------
async function parsePdf(bytes) {
  const doc = await pdfjs.getDocument({
    data: bytes, cMapUrl: CMAP_URL, cMapPacked: true, isEvalSupported: false,
    disableAutoFetch: true, disableFontFace: true,
  }).promise;
  const pages = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      pages.push(tc.items.map((it) => it.str + (it.hasEOL ? "\n" : "")).join("").replace(/[ \t]+/g, " "));
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
  return pages;
}

// ---------- 摘录（规则打分，逐篇保留原页码） ----------
const KEY_ZH = ["本文", "本研究", "研究问题", "结果", "发现", "结论", "局限", "未来", "数据", "样本", "方法", "表明", "显示", "影响", "提出"];
const KEY_EN = ["this paper", "this study", "we ", "finding", "result", "limitation", "future", "data", "sample", "method", "show", "suggest", "conclud"];

function sentencesOf(text) {
  return text.split(/(?<=[。！？；!?;])\s*|(?<=\.)\s+(?=[A-Z])/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 15 && s.length <= 220);
}

function scoreOf(s) {
  const low = s.toLowerCase();
  let n = 0;
  for (const k of KEY_ZH) if (s.includes(k)) n++;
  for (const k of KEY_EN) if (low.includes(k)) n++;
  return n;
}

function excerptsOf(pages) {
  const cands = [];
  pages.forEach((text, i) => {
    for (const s of sentencesOf(text)) cands.push({ page: i + 1, text: s, score: scoreOf(s) });
  });
  let chosen = cands.filter((c) => c.score > 0).sort((a, b) => b.score - a.score || a.page - b.page).slice(0, EXCERPT_MAX);
  if (!chosen.length) chosen = cands.slice(0, 3);
  chosen.sort((a, b) => a.page - b.page);
  return chosen.map((c) => ({ ...c, verified: norm(pages[c.page - 1]).includes(norm(c.text)) }));
}

// ---------- 跨篇共现词（规则统计，非模型结论） ----------
const STOP_ZH = new Set(["我们", "本文", "研究", "分析", "影响", "问题", "基于", "通过", "进行", "可以", "如何", "以及", "其中", "一个", "这个", "现有", "已经", "相关", "方面", "结果", "表明", "发现", "提出", "认为", "能够", "不同", "主要", "重要", "目前", "方法", "数据", "模型", "工作", "人工", "智能", "生成", "一定", "因此", "同时", "进一步", "但是", "而且", "如果", "以下", "以上", "第一", "第二", "的人", "的是", "并且", "这些", "那些", "之间", "可能", "需要"]);
const STOP_EN = new Set(["this", "that", "with", "from", "have", "been", "were", "which", "their", "there", "these", "those", "also", "such", "more", "than", "into", "over", "only", "other", "between", "while", "using", "based", "study", "paper", "results", "data", "model", "analysis", "effect", "effects", "however", "therefore", "across", "within", "figure", "table", "about", "where", "when", "what", "they", "them", "will", "would", "could", "should", "using", "shows", "show"]);

function termsOf(pages) {
  const tf = new Map();
  const add = (t) => tf.set(t, (tf.get(t) || 0) + 1);
  for (const text of pages) {
    for (const run of text.match(/[一-鿿]{2,}/g) || []) {
      for (let i = 0; i + 2 <= run.length; i++) {
        const b = run.slice(i, i + 2);
        if (!STOP_ZH.has(b)) add(b);
      }
    }
    for (const w of (text.toLowerCase().match(/[a-z]{4,}/g) || [])) if (!STOP_EN.has(w)) add(w);
  }
  return new Map([...tf.entries()].sort((a, b) => b[1] - a[1]).slice(0, 300));
}

function isZh(pages) {
  const all = pages.join("");
  const cjk = (all.match(/[一-鿿]/g) || []).length;
  return cjk / Math.max(1, all.replace(/\s/g, "").length) > 0.2;
}

// ---------- 导入一份 PDF 字节 ----------
async function addPdf(name, buf, blob, origin) {
  if (papers.length >= MAX_ITEMS) return `${name}：已达 ${MAX_ITEMS} 篇上限，未导入`;
  if (blob.size > MAX_BYTES) return `${name}：大小 ${fmtMB(blob.size)}，超过 30MB，未导入`;
  const head = new TextDecoder("latin1").decode(new Uint8Array(buf, 0, Math.min(1024, buf.byteLength)));
  if (!head.includes("%PDF-")) return `${name}：不是有效的 PDF，未导入`;
  const hash = await sha256(buf);
  const dup = papers.find((p) => p.hash === hash);
  if (dup) return `${name}：与已导入的「${dup.name}」内容相同，已跳过`;
  const p = { id: "P" + (++seq), name: uniqueName(name), size: blob.size, hash, blob, origin, status: "parsing", error: "", pages: [], excerpts: [], lang: "", terms: new Map(), url: "" };
  papers.push(p);
  try {
    const pages = await parsePdf(new Uint8Array(buf.slice(0)));
    p.pages = pages;
    const chars = pages.reduce((n, t) => n + norm(t).length, 0);
    if (!pages.length) throw new Error("没有页面");
    if (chars / pages.length < SCAN_CHARS_PER_PAGE) {
      p.status = "scan";
      p.error = "没有文字层，疑似扫描版；本演示不做文字识别（OCR），已跳过";
    } else {
      p.status = "ok";
      p.lang = isZh(pages) ? "中文" : "英文";
      p.excerpts = excerptsOf(pages);
      p.terms = termsOf(pages);
    }
  } catch (err) {
    p.status = "error";
    p.error = err && err.name === "PasswordException"
      ? "这是加密 PDF，需要密码，本页无法打开"
      : "无法打开：文件可能损坏，或不是标准 PDF";
  }
  return null;
}

// ---------- ZIP：解压前按声明大小预筛 ----------
function zipEntries(bytes) {
  return new Promise((resolve, reject) => {
    const kept = [];
    const names = new Map();
    let declared = 0, stop = "", skipped = 0;
    const reserved = () => papers.length + kept.length;
    window.fflate.unzip(bytes, {
      filter(info) {
        if (stop) return false;
        const name = decodeName(info.name);
        if (name.endsWith("/") || /(^|\/)__MACOSX(\/|$)/.test(name) || name.split("/").some((s) => s.startsWith("."))) return false;
        if (!/\.pdf$/i.test(name)) return false;
        const size = info.originalSize || 0;
        if (size > MAX_BYTES) { skipped++; return false; }
        if (reserved() >= MAX_ITEMS) { stop = `已达 ${MAX_ITEMS} 篇上限，ZIP 中剩余 PDF 未导入`; return false; }
        if (kept.length >= ZIP_ENTRY_MAX) { stop = `ZIP 内 PDF 超过 ${ZIP_ENTRY_MAX} 个，剩余未导入`; return false; }
        if (declared + size > ZIP_UNPACK_MAX) { stop = "ZIP 展开后的声明总量超过 400MB，剩余 PDF 未导入"; return false; }
        declared += size;
        kept.push(info.name);
        names.set(info.name, name);
        return true;
      },
    }, (err, out) => {
      if (err) return reject(err);
      resolve({ out, names, skipped, stop });
    });
  });
}

async function addZip(file, messages) {
  if (file.size > MAX_ZIP_BYTES) { messages.push(`${file.name}：ZIP 超过 300MB，未导入`); return; }
  let res;
  try {
    res = await zipEntries(new Uint8Array(await file.arrayBuffer()));
  } catch {
    messages.push(`${file.name}：ZIP 损坏或无法读取，未导入`);
    return;
  }
  if (res.skipped) messages.push(`${file.name}：${res.skipped} 个 PDF 声明超过 30MB，已跳过`);
  if (res.stop) messages.push(`${file.name}：${res.stop}`);
  let actual = 0;
  for (const raw of Object.keys(res.out)) {
    const bytes = res.out[raw];
    actual += bytes.byteLength;
    if (actual > ZIP_UNPACK_MAX) { messages.push(`${file.name}：实际展开超过 400MB，其余未导入`); break; }
    if (bytes.byteLength > MAX_BYTES) { messages.push(`${res.names.get(raw)}：实际大小超过 30MB，已跳过`); continue; }
    const base = res.names.get(raw).split("/").pop();
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const msg = await addPdf(base, buf, new Blob([buf], { type: "application/pdf" }), file.name);
    if (msg) messages.push(msg);
    if (papers.length >= MAX_ITEMS) break;
  }
}

// ---------- 导入入口（串行，防并发） ----------
async function importFiles(fileList) {
  if (busy) { notify(["上一批仍在解析，请稍候"]); return; }
  busy = true;
  setBusy(true);
  const messages = [];
  try {
    const files = Array.from(fileList || []);
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      notify([`正在处理 ${i + 1}/${files.length}：${f.name}…`], "info");
      if (/\.zip$/i.test(f.name) || f.type === "application/zip" || f.type === "application/x-zip-compressed") {
        await addZip(f, messages);
      } else if (!/\.pdf$/i.test(f.name) && f.type !== "application/pdf") {
        messages.push(`${f.name}：只支持 PDF 或 ZIP，未导入`);
      } else {
        if (f.size > MAX_BYTES) { messages.push(`${f.name}：大小 ${fmtMB(f.size)}，超过 30MB，未导入`); continue; }
        const buf = await f.arrayBuffer();
        const msg = await addPdf(f.name, buf, f, "直接选择");
        if (msg) messages.push(msg);
      }
    }
  } finally {
    busy = false;
    setBusy(false);
    render();
    notify(messages.length ? messages : [], "warn");
  }
}

function setBusy(on) {
  $("file-input").disabled = on;
  $("dropzone").setAttribute("aria-busy", on ? "true" : "false");
}

// ---------- 原文查看 ----------
function openViewer(p, page, quote) {
  if (!p.url) p.url = URL.createObjectURL(p.blob);
  $("h-viewer").textContent = p.name;
  $("viewer-quote").textContent = quote ? `第 ${page} 页：“${quote}”` : `第 ${page} 页`;
  $("viewer-frame").src = `${p.url}#page=${page}`;
  $("viewer").hidden = false;
  $("viewer").scrollIntoView({ block: "nearest" });
}
function closeViewer() {
  $("viewer").hidden = true;
  $("viewer-frame").src = "about:blank";
}

function removePaper(id) {
  const i = papers.findIndex((p) => p.id === id);
  if (i < 0) return;
  if (papers[i].url) URL.revokeObjectURL(papers[i].url);
  papers.splice(i, 1);
  render();
}

function clearAll() {
  for (const p of papers) if (p.url) URL.revokeObjectURL(p.url);
  papers.length = 0;
  closeViewer();
  render();
  notify([]);
}

// ---------- 渲染 ----------
const STATUS_TEXT = { parsing: "解析中", ok: "可解析", scan: "无文字层", error: "无法打开" };

function renderList() {
  const list = $("paper-list");
  list.replaceChildren();
  if (!papers.length) {
    list.append(el("p", { class: "muted" }, ["还没有导入文献。"]));
    return;
  }
  for (const p of papers) {
    const card = el("article", { class: "paper" + (p.status === "ok" ? "" : " is-bad"), "data-testid": "paper", "data-status": p.status });
    const meta = [fmtMB(p.size), p.pages.length ? `${p.pages.length} 页` : "", p.lang, STATUS_TEXT[p.status]].filter(Boolean).join(" · ");
    card.append(el("div", { class: "paper-head" }, [el("span", { class: "paper-name" }, [p.name]), el("span", { class: "paper-meta" }, [meta])]));
    if (p.error) card.append(el("p", { class: "muted" }, [p.error]));
    const actions = el("div", { class: "paper-actions" });
    const view = el("button", { type: "button", class: "btn-ghost", "data-testid": "open-original" }, ["查看原文"]);
    view.addEventListener("click", () => openViewer(p, 1, ""));
    const rm = el("button", { type: "button", class: "btn-ghost", "data-testid": "remove-paper" }, ["移除"]);
    rm.addEventListener("click", () => removePaper(p.id));
    actions.append(view, rm);
    card.append(actions);
    if (p.status === "ok") {
      const ul = el("ul", { class: "excerpts", "data-testid": "excerpts" });
      for (const ex of p.excerpts) {
        const b = el("button", { type: "button", "data-testid": "excerpt", "data-page": String(ex.page) }, [
          el("span", { class: "ex-page" }, [`第 ${ex.page} 页${ex.verified ? "" : "（未核对）"} · 规则摘录`]),
          el("span", { class: "ex-text" }, [ex.text]),
        ]);
        b.addEventListener("click", () => openViewer(p, ex.page, ex.text));
        ul.append(el("li", null, [b]));
      }
      card.append(el("p", { class: "muted" }, ["摘录按关键词规则挑选，原页码可点击核对："]), ul);
    }
    list.append(card);
  }
}

function renderCross() {
  const ok = papers.filter((p) => p.status === "ok");
  const box = $("cross");
  box.replaceChildren();
  const zh = ok.filter((p) => p.lang === "中文").length;
  const en = ok.length - zh;
  const failed = papers.length - ok.length;
  box.append(el("p", { class: "muted", "data-testid": "stats" }, [
    `已导入 ${papers.length} 篇：可解析 ${ok.length} 篇（中文 ${zh}、英文 ${en}），共 ${ok.reduce((n, p) => n + p.pages.length, 0)} 页；未能解析 ${failed} 篇。`,
  ]));
  if (ok.length < 2) {
    box.append(el("p", { class: "muted" }, ["至少需要 2 篇可解析的文献，才能比较共同用词。"]));
    return;
  }
  const df = new Map();
  for (const p of ok) for (const t of p.terms.keys()) df.set(t, (df.get(t) || 0) + 1);
  const shared = [...df.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const ul = el("ul", { class: "cross-list", "data-testid": "shared-terms" });
  if (!shared.length) ul.append(el("li", null, [el("small", null, ["没有两篇以上共同出现的词。"])]));
  for (const [t, n] of shared) ul.append(el("li", null, [el("span", null, [t]), el("small", null, [`${n} 篇`])]));
  box.append(el("p", { class: "muted" }, ["多篇共同出现的词："]), ul);
  box.append(el("p", { class: "muted" }, ["各篇较有特色的词（在本篇高频、在其他篇较少）："]));
  const half = Math.max(1, Math.floor(ok.length / 2));
  for (const p of ok) {
    const own = [...p.terms.entries()].filter(([t, n]) => n >= 2 && (df.get(t) || 0) <= half).slice(0, 5).map(([t]) => t);
    box.append(el("p", { class: "paper-own" }, [el("strong", null, [p.name + "："]), own.length ? own.join("、") : "无明显特色词"]));
  }
}

function renderSummaryHint() {
  $("summary").textContent = papers.length ? "" : `最多 ${MAX_ITEMS} 篇；选择的 PDF 只在本页解析，不会上传。`;
}

function render() {
  renderSummaryHint();
  renderList();
  renderCross();
}

// ---------- 事件 ----------
$("file-input").addEventListener("change", (e) => {
  const files = e.target.files;
  importFiles(files).finally(() => { e.target.value = ""; });
});
const dz = $("dropzone");
dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("is-over"); });
dz.addEventListener("dragleave", () => dz.classList.remove("is-over"));
dz.addEventListener("drop", (e) => {
  e.preventDefault();
  dz.classList.remove("is-over");
  importFiles(e.dataTransfer && e.dataTransfer.files);
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());
$("viewer-close").addEventListener("click", closeViewer);
$("clear-all").addEventListener("click", clearAll);
window.addEventListener("pagehide", () => { for (const p of papers) if (p.url) URL.revokeObjectURL(p.url); });

render();
