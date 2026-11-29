(function () {
  "use strict";
  var D = window.SHOWCASE_DATA;
  var PDF = { P1: { file: "pdf/zh-schedule.pdf", name: "教学合成文献 ZH-01（中文）" }, P2: { file: "pdf/en-risk.pdf", name: "教学合成文献 EN-01（英文）" } };
  var CAT = { theory: "理论视角", method: "研究方法", data: "数据与测度", context: "研究情境", contradiction: "结论矛盾", object: "研究对象空白", practice: "管理实践问题" };
  var CAT_HINT = {
    theory: "现有研究用的理论解释不了的现象",
    method: "大家用的方法有局限，换方法可能有新发现",
    data: "缺少好数据或关键变量测不准",
    context: "某些地区、行业、人群还没人研究",
    contradiction: "不同研究得出相反结论，需要解释原因",
    object: "某类对象或问题几乎没人研究",
    practice: "行业或企业里的真实问题，现有研究还没回应"
  };
  var FIELD = { research_question: "研究问题", data_sample: "数据与样本", method: "方法", findings: "主要结论", limitations: "局限或未来方向", context: "研究情境" };
  var evById = {}, gapById = {}, paperTitle = {};
  D.evidence.forEach(function (e) { evById[e.id] = e; });
  D.gaps.forEach(function (g) { gapById[g.id] = g; });
  D.cards.forEach(function (c) { paperTitle[c.paperId] = c.title; });

  var panel = document.getElementById("panel");
  var viewer = document.getElementById("viewer");
  var frame = document.getElementById("viewer-frame");
  var vTitle = document.getElementById("viewer-title");
  var vQuote = document.getElementById("viewer-quote");

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "class") n.className = attrs[k];
      else if (k === "style") n.style.cssText = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { n.append(c instanceof Node ? c : document.createTextNode(String(c))); });
    return n;
  }
  function chip(evId) {
    var e = evById[evId];
    if (!e) return null;
    var b = el("button", { type: "button", class: "chip", title: "打开 PDF 第 " + e.page + " 页" }, ["第" + e.page + "页 · " + (FIELD[e.field] || e.field)]);
    b.addEventListener("click", function () { openEvidence(e); });
    return b;
  }
  function openEvidence(e) {
    var p = PDF[e.paperId];
    vTitle.textContent = p ? p.name : e.paperId;
    vQuote.textContent = "“" + e.quote + "”" + (e.quoteZh ? "（释义：" + e.quoteZh + "）" : "") + " — 第 " + e.page + " 页";
    frame.src = (p ? p.file : "about:blank") + "#page=" + e.page;
    viewer.hidden = false;
    viewer.scrollIntoView({ block: "nearest" });
  }
  function closeViewer() { viewer.hidden = true; frame.src = "about:blank"; }
  document.getElementById("viewer-close").addEventListener("click", closeViewer);

  function chipRow(ids) {
    var row = el("div", { class: "chips" });
    ids.forEach(function (id) { var c = chip(id); if (c) row.append(c); });
    return row;
  }
  function gapLink(gid) {
    var g = gapById[gid];
    var b = el("button", { type: "button", class: "chip" }, [g ? gid + "：" + g.title : gid]);
    b.addEventListener("click", function () { show("gaps"); var t = document.getElementById("gap-" + gid); if (t) t.scrollIntoView({ block: "start" }); });
    return b;
  }

  function renderTopics() {
    var box = el("div");
    box.append(el("h2", null, ["选题（" + D.topics.length + " 个，均有证据支撑）"]));
    box.append(el("p", { class: "lead" }, ["每个选题都关联至少一条缺口，缺口的每条证据都可点击回到 PDF 原文核对。"]));
    D.topics.forEach(function (t) {
      var card = el("article", { class: "card" });
      card.append(el("h3", null, [t.title]));
      var dl = el("dl");
      [["研究问题", t.researchQuestion], ["建议方法", t.method], ["可用数据", t.data], ["数据可得性", t.dataAvailability], ["新颖性", t.novelty]].forEach(function (r) {
        dl.append(el("dt", null, [r[0]]), el("dd", null, [r[1]]));
      });
      card.append(dl);
      var g = el("div", { class: "chips" }); (t.gapIds || []).forEach(function (id) { g.append(gapLink(id)); });
      card.append(el("p", { class: "muted" }, ["关联缺口："]), g);
      card.append(el("p", { class: "muted" }, ["支撑证据："]), chipRow(t.evidenceIds || []));
      box.append(card);
    });
    if (D.notices && D.notices.length) box.append(el("p", { class: "muted" }, ["说明：" + D.notices.join("；")]));
    return box;
  }

  function renderGaps() {
    var box = el("div");
    box.append(el("h2", null, ["研究缺口（" + D.gaps.length + " 条，每条至少来自 2 篇文献）"]));
    var order = ["theory", "method", "data", "context", "contradiction", "object", "practice"];
    order.forEach(function (cat) {
      var list = D.gaps.filter(function (g) { return g.category === cat; });
      if (!list.length) return;
      box.append(el("h3", { class: "tag-title" }, [CAT[cat] + " · " + CAT_HINT[cat]]));
      list.forEach(function (g) {
        var card = el("article", { class: "card", id: "gap-" + g.id });
        card.append(el("h3", null, [g.id + "　" + g.title]));
        card.append(el("p", null, [g.description]));
        card.append(el("p", { class: "muted" }, ["涉及文献：" + (g.paperIds || []).map(function (p) { return paperTitle[p] || p; }).join("；")]));
        card.append(el("p", { class: "muted" }, ["证据（点击打开原文）："]), chipRow(g.evidenceIds || []));
        box.append(card);
      });
    });
    return box;
  }

  function renderEvidence() {
    var box = el("div");
    box.append(el("h2", null, ["逐篇证据表"]));
    box.append(el("p", { class: "lead" }, ["每个单元格都是经过逐字核验的原句；英文原句附中文释义。"]));
    D.cards.forEach(function (c) {
      box.append(el("h3", null, [paperTitle[c.paperId] || c.paperId]));
      var table = el("table");
      var head = el("tr", null, [el("th", null, ["字段"]), el("th", null, ["原句（点击打开 PDF）"])]);
      table.append(el("thead", null, [head]));
      var body = el("tbody");
      Object.keys(FIELD).forEach(function (f) {
        var ids = (c.fields && c.fields[f]) || [];
        var td = el("td");
        if (!ids.length) td.append(el("span", { class: "empty" }, ["未找到可逐字核验的原句"]));
        ids.forEach(function (id) { var e = evById[id]; if (e) { var k = chip(id); td.append(k); td.append(el("div", { class: "muted" }, ["“" + e.quote.slice(0, 60) + (e.quote.length > 60 ? "…" : "") + "”"])); } });
        body.append(el("tr", null, [el("th", null, [FIELD[f]]), td]));
      });
      table.append(body);
      box.append(table);
    });
    return box;
  }

  function renderPapers() {
    var box = el("div");
    box.append(el("h2", null, ["教学合成文献（可在线浏览原文）"]));
    box.append(el("p", { class: "lead" }, ["两篇均为为本演示撰写的虚构教学文本，用于练习“找缺口、看证据”，不能作为真实研究引用。"]));
    Object.keys(PDF).forEach(function (pid) {
      var p = PDF[pid];
      var card = el("article", { class: "card" });
      card.append(el("h3", null, [p.name]));
      card.append(el("p", null, [paperTitle[pid] || ""]));
      var a = el("a", { class: "btn", href: p.file, target: "_blank", rel: "noopener" }, ["在新窗口打开 PDF"]);
      card.append(a);
      box.append(card);
    });
    var themes = el("div", { class: "card" }, [el("h3", null, ["主题分布"])]);
    D.themes.forEach(function (t) {
      var pct = Math.round((t.paperIds.length / D.cards.length) * 100);
      themes.append(el("div", { class: "theme-row" }, [el("span", null, [t.name]), el("span", null, [t.paperIds.length + " 篇"])]));
      themes.append(el("div", { class: "bar" }, [el("i", { style: "width:" + pct + "%" })]));
    });
    box.append(themes);
    return box;
  }

  var views = { topics: renderTopics, gaps: renderGaps, evidence: renderEvidence, papers: renderPapers };
  function show(name) {
    document.querySelectorAll('[role="tab"]').forEach(function (b) {
      var on = b.getAttribute("data-tab") === name;
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    var sec = document.getElementById("panel");
    sec.setAttribute("aria-labelledby", "tab-" + name);
    sec.replaceChildren(views[name]());
    window.scrollTo({ top: 0 });
  }
  document.querySelectorAll('[role="tab"]').forEach(function (b) {
    b.addEventListener("click", function () { show(b.getAttribute("data-tab")); });
  });
  show("topics");
})();
