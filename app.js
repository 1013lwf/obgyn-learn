(() => {
  const C = window.CHAPTERS || [];
  const PARTS = window.PARTS || [];
  const app = document.getElementById("app");
  const KEY = "obgyn-learn-state-v1";

  const QMAP = {};
  const ALL_QS = [];
  C.forEach((ch) => {
    (ch.questions || []).forEach((q) => {
      QMAP[q.id] = { q, ch };
      ALL_QS.push({ q, ch });
    });
  });

  const CMB_META = [
    { key: "guipei", title: "规培结业", short: "规培", desc: "住院医师规范化培训结业考核", total: 796, single: 765, multi: 31 },
    { key: "zhuzhi", title: "主治医师", short: "主治", desc: "妇产科中级职称资格考试", total: 2631, single: 2370, multi: 261 },
    { key: "fugao", title: "副高（副主任/主任医师）", short: "副高", desc: "妇产科学高级职称资格考试", total: 3245, single: 2462, multi: 783 }
  ];
  const CMB_TOTAL = CMB_META.reduce((s, m) => s + m.total, 0);
  const CMB_CACHE = {};
  let CASES_CACHE = null;

  const defaultState = () => ({
    xp: 0,
    totalAnswered: 0,
    totalRight: 0,
    bestCombo: 0,
    muted: false,
    mastered: {},
    lessonSeen: {},
    lastRoundIds: {},
    mistakes: {},
    cmbMastered: {},
    cmbMistakes: {},
    cmbPrefs: { level: "zhuzhi", qtype: "all", size: 20, order: "unseen", scoreMode: "strict" },
    caseProgress: {},
    caseMistakes: {},
    casePrefs: { scoreMode: "deduct", category: "all", level: "all" }
  });

  function loadState() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || "null");
      const base = defaultState();
      if (!raw) return base;
      const merged = Object.assign(base, raw);
      merged.cmbMastered = merged.cmbMastered || {};
      merged.cmbMistakes = merged.cmbMistakes || {};
      merged.cmbPrefs = Object.assign(base.cmbPrefs, raw.cmbPrefs || {});
      merged.caseProgress = merged.caseProgress || {};
      merged.caseMistakes = merged.caseMistakes || {};
      merged.casePrefs = Object.assign(base.casePrefs, raw.casePrefs || {});
      return merged;
    } catch {
      return defaultState();
    }
  }
  let S = loadState();
  let homeTab = "chapters";
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };

  const LEVELS = [
    { lv: 1, xp: 0, title: "见习医师" },
    { lv: 2, xp: 120, title: "住院医师" },
    { lv: 3, xp: 300, title: "主治医师" },
    { lv: 4, xp: 550, title: "副主任医师" },
    { lv: 5, xp: 850, title: "主任医师" },
    { lv: 6, xp: 1200, title: "妇产科学专家" }
  ];
  function getLevel(xp) {
    let cur = LEVELS[0], next = LEVELS[1];
    for (let i = 0; i < LEVELS.length; i++) {
      if (xp >= LEVELS[i].xp) { cur = LEVELS[i]; next = LEVELS[i + 1] || null; }
    }
    const pct = next ? Math.min(100, Math.round(((xp - cur.xp) / (next.xp - cur.xp)) * 100)) : 100;
    return { cur, next, pct };
  }

  let actx = null;
  function audio() {
    if (S.muted) return null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!actx) actx = new AC();
      if (actx.state === "suspended") actx.resume();
      return actx;
    } catch { return null; }
  }
  function tone(freq, dur, type = "sine", vol = 0.12, delay = 0) {
    const ctx = audio();
    if (!ctx) return;
    try {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t = ctx.currentTime + delay;
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(t); o.stop(t + dur + 0.02);
    } catch {}
  }
  const SFX = {
    click() { tone(520, 0.05, "triangle", 0.08); },
    ok() { tone(660, 0.08, "sine", 0.1); tone(880, 0.12, "sine", 0.08, 0.07); },
    bad() { tone(220, 0.16, "sawtooth", 0.06); },
    done() { tone(523, 0.08); tone(659, 0.08, "sine", 0.1, 0.08); tone(784, 0.14, "sine", 0.1, 0.16); }
  };

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function roundSize(len) { return len; }

  function normalizeAnswer(q) {
    if (Array.isArray(q.answer)) return q.answer.slice().sort((a, b) => a - b);
    return [q.answer];
  }

  function typeLabel(t) {
    if (t === "multi") return "多项选择";
    if (t === "indefinite") return "不定项选择";
    return "单项选择";
  }

  function typeHint(t, scoreMode) {
    if (t === "multi") {
      return scoreMode === "deduct"
        ? "多项选择（选错扣分制）：每选对一项得分，选错一项扣同分，最低 0 分"
        : "请选出所有正确答案（至少两项），选全且不错才得分";
    }
    if (t === "indefinite") {
      return scoreMode === "deduct"
        ? "不定项选择（选错扣分制）：答案可能是一项或多项，选错扣分、最低 0 分"
        : "正确答案可能是一项或多项，请选出全部正确项";
    }
    return "请选择唯一正确答案";
  }

  function scoreQuestion(answerArr, selectedArr, qType, scoreMode) {
    const correctSet = new Set(answerArr);
    const selSet = new Set(selectedArr || []);
    const isExact = correctSet.size === selSet.size && [...correctSet].every((x) => selSet.has(x));
    if (qType === "single" || scoreMode === "strict") {
      return {
        points: isExact ? 1 : 0,
        maxPoints: 1,
        isExact,
        correctHits: isExact ? correctSet.size : 0,
        wrongHits: isExact ? 0 : selSet.size
      };
    }
    let correctHits = 0;
    let wrongHits = 0;
    selSet.forEach((idx) => {
      if (correctSet.has(idx)) correctHits++;
      else wrongHits++;
    });
    const unit = 1 / Math.max(1, correctSet.size);
    const raw = (correctHits - wrongHits) * unit;
    const points = Math.max(0, Math.round(raw * 100) / 100);
    return { points, maxPoints: 1, isExact, correctHits, wrongHits };
  }
  window.__OBGYN_SCORE__ = scoreQuestion;

  function prepareQuestion(q) {
    const ansSet = new Set(normalizeAnswer(q));
    const indexed = q.options.map((text, idx) => ({ text, isAns: ansSet.has(idx) }));
    const sh = q.noShuffle ? indexed : shuffle(indexed);
    const newAnswer = [];
    sh.forEach((x, i) => { if (x.isAns) newAnswer.push(i); });
    return Object.assign({}, q, {
      options: sh.map((x) => x.text),
      answer: q.type === "single" ? newAnswer[0] : newAnswer
    });
  }

  function drawChapterRound(ch) {
    const size = roundSize(ch.questions.length);
    const prev = new Set(S.lastRoundIds[ch.id] || []);
    const fresh = shuffle(ch.questions.filter((q) => !prev.has(q.id)));
    const old = shuffle(ch.questions.filter((q) => prev.has(q.id)));
    const picked = fresh.concat(old).slice(0, size);
    S.lastRoundIds[ch.id] = picked.map((q) => q.id);
    save();
    return picked.map(prepareQuestion);
  }

  function chapterStats(ch) {
    let mastered = 0;
    ch.questions.forEach((q) => { if (S.mastered[q.id]) mastered++; });
    return { mastered, total: ch.questions.length };
  }
  function stars(s) {
    if (!s.mastered) return "";
    const r = s.mastered / s.total;
    return r >= 0.85 ? "★★★" : r >= 0.45 ? "★★☆" : "★☆☆";
  }

  function formatSource(q) {
    const raw = q && (q.source || q.src) ? String(q.source || q.src).trim() : "";
    if (!raw) return "";
    if (raw.startsWith("《") || raw.startsWith("临床基础") || raw.startsWith("相关学科")) return raw;
    return "《妇产科学》（第10版）" + raw;
  }

  function renderFeedbackDetail(q, isCmb) {
    const explainHtml = q.explain
      ? '<div class="fb-explain"><span class="fb-label">💡 答案解析：</span>' + esc(q.explain) + '</div>'
      : (isCmb
          ? '<div class="fb-explain fb-pending"><span class="fb-label">💡 答案解析：</span>逐题详解正在按主治/副高批次补充中，可先参考下方第10版教材对应章节。</div>'
          : '');
    const srcText = formatSource(q);
    const srcHtml = srcText
      ? '<div class="fb-src"><span class="fb-src-label">📖 教材出处：</span>' + esc(srcText) + '</div>'
      : '';
    return explainHtml + srcHtml;
  }

  function formatAnswer(q) {
    const idxs = normalizeAnswer(q);
    const letters = "ABCDEFGH";
    return idxs.map((i) => letters[i] + ". " + q.options[i]).join("；");
  }

  function totalMistakeCount() {
    return Object.keys(S.mistakes).length + Object.keys(S.cmbMistakes).length + Object.keys(S.caseMistakes).length;
  }

  function recordOutcome(q, chId, correct, userText, isMistakeReview) {
    S.totalAnswered++;
    if (correct) {
      S.totalRight++;
      S.mastered[q.id] = true;
      if (isMistakeReview && S.mistakes[q.id]) delete S.mistakes[q.id];
    } else {
      const prev = S.mistakes[q.id];
      S.mistakes[q.id] = {
        id: q.id,
        chId,
        wrongCount: (prev ? prev.wrongCount : 0) + 1,
        lastWrong: userText || "",
        lastAt: Date.now()
      };
    }
    save();
  }

  function recordCmbOutcome(q, levelKey, isExact, isMistakeReview) {
    S.totalAnswered++;
    if (isExact) {
      S.totalRight++;
      S.cmbMastered[q.id] = true;
      if (isMistakeReview && S.cmbMistakes[q.id]) delete S.cmbMistakes[q.id];
    } else {
      const prev = S.cmbMistakes[q.id];
      S.cmbMistakes[q.id] = {
        id: q.id,
        level: levelKey,
        type: q.type,
        q: q.q,
        options: q.options,
        answer: q.answer,
        explain: q.explain || "",
        source: formatSource(q),
        wrongCount: (prev ? prev.wrongCount : 0) + 1,
        lastAt: Date.now()
      };
    }
    save();
  }

  function recordCaseSubOutcome(caseObj, sq, isExact, isMistakeReview) {
    S.totalAnswered++;
    if (isExact) {
      S.totalRight++;
      if (isMistakeReview && S.caseMistakes[sq.id]) delete S.caseMistakes[sq.id];
    } else {
      const prev = S.caseMistakes[sq.id];
      S.caseMistakes[sq.id] = {
        id: sq.id,
        caseId: caseObj.id,
        caseTitle: caseObj.title,
        level: caseObj.level,
        category: caseObj.category,
        type: sq.type,
        q: "【" + caseObj.title + "】" + sq.prompt,
        options: sq.options,
        answer: sq.answer,
        explain: sq.explain || "",
        source: formatSource(sq),
        wrongCount: (prev ? prev.wrongCount : 0) + 1,
        lastAt: Date.now()
      };
    }
    save();
  }

  function accuracy() {
    if (!S.totalAnswered) return 0;
    return Math.round((S.totalRight / S.totalAnswered) * 100);
  }

  function header() {
    const lv = getLevel(S.xp);
    const mist = totalMistakeCount();
    return '<div class="top">' +
      '<div class="brand" id="goHome"><span class="mark">妇</span>妇产医考晋阶</div>' +
      '<div class="top-stats">' +
        '<span class="pill lv">Lv.' + lv.cur.lv + ' ' + esc(lv.cur.title) + '</span>' +
        '<span class="pill xp">XP ' + S.xp + '</span>' +
        '<span class="pill acc">正确率 ' + accuracy() + '%</span>' +
        (mist ? '<span class="pill" style="background:#ffebee;border-color:#ef9a9a;color:#c62828">错题 ' + mist + '</span>' : '') +
        '<button class="icon-btn" id="toggleMute" title="音效">' + (S.muted ? "🔇" : "🔊") + '</button>' +
      '</div></div>';
  }

  function bindCommon() {
    const home = document.getElementById("goHome");
    if (home) home.onclick = () => { SFX.click(); menu(); };
    const mute = document.getElementById("toggleMute");
    if (mute) mute.onclick = () => { S.muted = !S.muted; save(); SFX.click(); mute.textContent = S.muted ? "🔇" : "🔊"; };
    app.querySelectorAll("[data-go=menu]").forEach((b) => {
      b.onclick = () => { SFX.click(); menu(); };
    });
  }

  function chById(id) { return C.find((c) => c.id === id); }
  function chIndex(id) { return C.findIndex((c) => c.id === id); }

  async function loadCmbLevel(levelKey) {
    if (CMB_CACHE[levelKey]) return CMB_CACHE[levelKey];
    const res = await fetch("./data/cmb/" + levelKey + ".json");
    if (!res.ok) throw new Error("加载题库失败（HTTP " + res.status + "）");
    const data = await res.json();
    CMB_CACHE[levelKey] = data;
    return data;
  }

  async function loadCases() {
    if (CASES_CACHE) return CASES_CACHE;
    const res = await fetch("./data/cases.json");
    if (!res.ok) throw new Error("加载病例库失败（HTTP " + res.status + "）");
    const data = await res.json();
    CASES_CACHE = data;
    return data;
  }

  function cmbLevelMasteredCount(levelKey) {
    const prefix = "cmb-" + levelKey + "-";
    let n = 0;
    Object.keys(S.cmbMastered).forEach((k) => { if (k.startsWith(prefix)) n++; });
    return n;
  }

  function renderChaptersSection() {
    const partsHtml = (PARTS.length ? PARTS : [{ id: "all", title: "全部章节", chapterIds: C.map((c) => c.id) }]).map((part) => {
      const chs = part.chapterIds.map((id) => chById(id)).filter(Boolean);
      const cards = chs.map((ch) => {
        const st = chapterStats(ch);
        const pct = st.total ? Math.round((st.mastered / st.total) * 100) : 0;
        return '<button class="ch-card" data-ch="' + esc(ch.id) + '">' +
          '<div class="num">第' + ch.no + '章</div>' +
          '<div class="title">' + esc(ch.title) + '</div>' +
          '<div class="prog"><span>' + st.mastered + '/' + st.total + ' 已掌握</span><span class="stars">' + stars(st) + '</span></div>' +
          '<div class="bar"><i style="width:' + pct + '%"></i></div>' +
        '</button>';
      }).join("");
      return '<section class="part">' +
        '<div class="part-h">' + esc(part.title) + '<span class="n">' + chs.length + ' 章</span></div>' +
        '<div class="grid">' + cards + '</div></section>';
    }).join("");
    return '<div class="sec-head"><h2>教材 37 章地图</h2><span>每章：学一学 → 练一练（共 ' + ALL_QS.length + ' 题）</span></div>' + partsHtml;
  }

  function renderCmbSection() {
    const p = S.cmbPrefs;
    const cards = CMB_META.map((m) => {
      const done = cmbLevelMasteredCount(m.key);
      const pct = Math.round((done / m.total) * 100);
      return '<button class="level-card' + (p.level === m.key ? " active" : "") + '" data-cmb-lvl="' + m.key + '">' +
        '<span class="lc-badge ' + m.key + '">' + esc(m.short) + '</span>' +
        '<div class="lc-title">' + esc(m.title) + '</div>' +
        '<div class="lc-meta">' + esc(m.desc) + '</div>' +
        '<div class="lc-meta" style="margin-top:6px;font-weight:700;color:#0f4c5c">共 ' + m.total + ' 题 · 单选 ' + m.single + ' / 多选 ' + m.multi + '</div>' +
        '<div class="lc-meta">已掌握 ' + done + ' / ' + m.total + ' (' + pct + '%)</div>' +
      '</button>';
    }).join("");

    const chip = (attr, val, cur, label) =>
      '<button class="chip-btn' + (cur === val ? " active" : "") + '" data-' + attr + '="' + val + '">' + esc(label) + '</button>';

    return '<div class="sec-head"><h2>真题题库 · 规培 / 主治 / 副高</h2><span>按需加载 · 共 ' + CMB_TOTAL + ' 道医师真题</span></div>' +
      '<div class="level-grid">' + cards + '</div>' +
      '<div class="cfg-box">' +
        '<div class="cfg-row"><span class="cfg-label">题型筛选</span>' +
          chip("cmb-type", "all", p.qtype, "全部题型") +
          chip("cmb-type", "single", p.qtype, "单项选择") +
          chip("cmb-type", "multi", p.qtype, "多项选择") +
        '</div>' +
        '<div class="cfg-row"><span class="cfg-label">每轮题量</span>' +
          chip("cmb-size", "10", String(p.size), "10 题") +
          chip("cmb-size", "20", String(p.size), "20 题") +
          chip("cmb-size", "30", String(p.size), "30 题") +
        '</div>' +
        '<div class="cfg-row"><span class="cfg-label">抽题策略</span>' +
          chip("cmb-order", "unseen", p.order, "优先未做与错题") +
          chip("cmb-order", "random", p.order, "完全随机抽题") +
        '</div>' +
        '<div class="cfg-row"><span class="cfg-label">多选计分</span>' +
          chip("cmb-score", "strict", p.scoreMode, "严格全对得分") +
          chip("cmb-score", "deduct", p.scoreMode, "选错扣分（最低0分）") +
        '</div>' +
        '<div class="actions" style="margin-top:12px">' +
          '<button class="primary" id="startCmbBtn">开始真题刷题 →</button>' +
          '<span id="cmbLoadingMsg" style="font-size:13px;color:#607d8b;align-self:center"></span>' +
        '</div>' +
      '</div>' +
      '<div class="credit-note">题库来源：<strong>FreedomIntelligence/CMB</strong>（Apache-2.0 协议），已按规培结业、主治医师、副高（副主任/主任医师）分类并去重清洗。全部 6,672 道真题均已配备逐题医学解析与《妇产科学》（第10版）章节出处；答错题目会自动进入错题本。</div>';
  }

  function renderCasesSection() {
    const p = S.casePrefs;
    const chip = (attr, val, cur, label) =>
      '<button class="chip-btn' + (cur === val ? " active" : "") + '" data-' + attr + '="' + val + '">' + esc(label) + '</button>';

    let listHtml = '<div class="empty" id="casesLoading">正在加载病例库…</div>';
    if (CASES_CACHE) {
      const filtered = CASES_CACHE.filter((c) => {
        if (p.category !== "all" && c.category !== p.category) return false;
        if (p.level !== "all" && c.level !== p.level) return false;
        return true;
      });
      if (!filtered.length) {
        listHtml = '<div class="empty">当前筛选条件下暂无病例，请切换分类或级别。</div>';
      } else {
        listHtml = '<div class="case-grid">' + filtered.map((c) => {
          const prog = S.caseProgress[c.id];
          const lvlCls = c.level === "副高" ? "rose" : c.level === "主治" ? "green" : "blue";
          return '<button class="case-card" data-case-id="' + esc(c.id) + '">' +
            '<div class="cc-tags">' +
              '<span class="tag ' + lvlCls + '">' + esc(c.level) + '</span>' +
              '<span class="tag">' + esc(c.category) + '</span>' +
              '<span class="tag amber">' + c.sub_questions.length + ' 小题</span>' +
            '</div>' +
            '<div class="cc-title">' + esc(c.title) + '</div>' +
            '<div class="cc-stem">' + esc(c.stem) + '</div>' +
            '<div class="cc-foot">' +
              '<span>🔒 不可回退</span>' +
              (prog ? '<span style="color:#2e7d32;font-weight:700">最佳 ' + prog.bestScore.toFixed(2) + '/' + prog.maxScore.toFixed(0) + '</span>' : '<span>未作答</span>') +
            '</div>' +
          '</button>';
        }).join("") + '</div>';
      }
    }

    return '<div class="sec-head"><h2>病例分析题（不可回退 · 人机对话）</h2><span>15 组高危临床病例 · 60 道连续小题</span></div>' +
      '<div class="cfg-box">' +
        '<div class="cfg-row"><span class="cfg-label">计分规则</span>' +
          chip("case-score", "deduct", p.scoreMode, "人机对话扣分制（选错扣分·最低0分）") +
          chip("case-score", "strict", p.scoreMode, "严格全对得分") +
        '</div>' +
        '<div class="cfg-row"><span class="cfg-label">专科分类</span>' +
          chip("case-cat", "all", p.category, "全部") +
          chip("case-cat", "产科", p.category, "产科") +
          chip("case-cat", "妇科", p.category, "妇科") +
          chip("case-cat", "妇科肿瘤", p.category, "妇科肿瘤") +
          chip("case-cat", "生殖内分泌", p.category, "生殖内分泌") +
        '</div>' +
        '<div class="cfg-row"><span class="cfg-label">考试级别</span>' +
          chip("case-lvl", "all", p.level, "全部级别") +
          chip("case-lvl", "规培", p.level, "规培") +
          chip("case-lvl", "主治", p.level, "主治") +
          chip("case-lvl", "副高", p.level, "副高") +
        '</div>' +
      '</div>' +
      listHtml +
      '<div class="credit-note">原创病例依据《妇产科学》（第10版）与临床指南编写；不可回退交互与多选扣分逻辑参考 <strong>zyh001/med-exam-kit</strong>（MIT 协议）设计理念。每提交一小题即锁定不可回退，未作答前无法进入下一小题。</div>';
  }

  function menu(tabOverride) {
    if (tabOverride) homeTab = tabOverride;
    const totalQ = ALL_QS.length;
    const masteredN = Object.keys(S.mastered).length;
    const cmbMasteredN = Object.keys(S.cmbMastered).length;
    const caseDoneN = Object.keys(S.caseProgress).length;
    const mistakeCount = totalMistakeCount();
    const lv = getLevel(S.xp);

    const bodyHtml = homeTab === "cmb"
      ? renderCmbSection()
      : homeTab === "cases"
        ? renderCasesSection()
        : renderChaptersSection();

    app.innerHTML = header() +
      '<main>' +
        '<section class="hero">' +
          '<h1>妇产医考晋阶</h1>' +
          '<p>规培 · 主治 · 副高 真题与病例人机实战，配套《妇产科学》（第10版）37 章精学精练。</p>' +
          '<div class="meta">' +
            '<span class="chip">教材 37 章 · ' + totalQ + ' 题（已掌握 ' + masteredN + '）</span>' +
            '<span class="chip">真题 ' + CMB_TOTAL + ' 题（已掌握 ' + cmbMasteredN + '）</span>' +
            '<span class="chip">病例 15 组 / 60 小题（已完成 ' + caseDoneN + '）</span>' +
            '<span class="chip">' + esc(lv.cur.title) + ' · 下一级 ' + (lv.next ? lv.next.xp + " XP" : "已满级") + '</span>' +
          '</div>' +
        '</section>' +
        '<nav class="nav-tabs" role="tablist">' +
          '<button class="nav-tab' + (homeTab === "chapters" ? " active" : "") + '" data-tab="chapters">' +
            '<span class="nt-title">📖 教材 37 章</span><span class="nt-sub">学一学 · 296 题</span>' +
          '</button>' +
          '<button class="nav-tab' + (homeTab === "cmb" ? " active" : "") + '" data-tab="cmb">' +
            '<span class="nt-title">🏥 真题题库</span><span class="nt-sub">规培/主治/副高 · ' + CMB_TOTAL + ' 题</span>' +
          '</button>' +
          '<button class="nav-tab' + (homeTab === "cases" ? " active" : "") + '" data-tab="cases">' +
            '<span class="nt-title">🩺 病例分析</span><span class="nt-sub">不可回退 · 15 组病例</span>' +
          '</button>' +
        '</nav>' +
        '<section class="modes">' +
          '<button class="mode-card" id="goMistakes">' +
            '<span class="mode-ico">📋</span>' +
            '<div><div class="mode-name">错题复习</div><div class="mode-sub">教材 · 真题 · 病例错题统一回顾</div></div>' +
            (mistakeCount > 0 ? '<span class="badge-count">' + mistakeCount + '</span>' : '') +
          '</button>' +
          '<button class="mode-card" id="goAbout">' +
            '<span class="mode-ico">ℹ️</span>' +
            '<div><div class="mode-name">题型与计分说明</div><div class="mode-sub">单选 · 多选 · 不定项 · 不可回退扣分</div></div>' +
          '</button>' +
        '</section>' +
        bodyHtml +
        '<div class="menu-foot"><button class="ghost" id="reset">重置全部进度</button></div>' +
      '</main>';

    app.querySelectorAll("[data-tab]").forEach((b) => {
      b.onclick = () => {
        SFX.click();
        homeTab = b.dataset.tab;
        menu();
      };
    });

    if (homeTab === "chapters") {
      app.querySelectorAll("[data-ch]").forEach((b) => {
        b.onclick = () => { SFX.click(); lesson(b.dataset.ch); };
      });
    } else if (homeTab === "cmb") {
      app.querySelectorAll("[data-cmb-lvl]").forEach((b) => {
        b.onclick = () => { SFX.click(); S.cmbPrefs.level = b.dataset.cmbLvl; save(); menu(); };
      });
      app.querySelectorAll("[data-cmb-type]").forEach((b) => {
        b.onclick = () => { SFX.click(); S.cmbPrefs.qtype = b.dataset.cmbType; save(); menu(); };
      });
      app.querySelectorAll("[data-cmb-size]").forEach((b) => {
        b.onclick = () => { SFX.click(); S.cmbPrefs.size = Number(b.dataset.cmbSize); save(); menu(); };
      });
      app.querySelectorAll("[data-cmb-order]").forEach((b) => {
        b.onclick = () => { SFX.click(); S.cmbPrefs.order = b.dataset.cmbOrder; save(); menu(); };
      });
      app.querySelectorAll("[data-cmb-score]").forEach((b) => {
        b.onclick = () => { SFX.click(); S.cmbPrefs.scoreMode = b.dataset.cmbScore; save(); menu(); };
      });
      const startBtn = document.getElementById("startCmbBtn");
      if (startBtn) startBtn.onclick = () => { SFX.click(); startCmbRound(); };
    } else if (homeTab === "cases") {
      app.querySelectorAll("[data-case-score]").forEach((b) => {
        b.onclick = () => { SFX.click(); S.casePrefs.scoreMode = b.dataset.caseScore; save(); menu(); };
      });
      app.querySelectorAll("[data-case-cat]").forEach((b) => {
        b.onclick = () => { SFX.click(); S.casePrefs.category = b.dataset.caseCat; save(); menu(); };
      });
      app.querySelectorAll("[data-case-lvl]").forEach((b) => {
        b.onclick = () => { SFX.click(); S.casePrefs.level = b.dataset.caseLvl; save(); menu(); };
      });
      if (!CASES_CACHE) {
        loadCases().then(() => {
          if (homeTab === "cases") menu();
        }).catch((err) => {
          const el = document.getElementById("casesLoading");
          if (el) el.textContent = "加载失败：" + err.message;
        });
      } else {
        app.querySelectorAll("[data-case-id]").forEach((b) => {
          b.onclick = () => {
            SFX.click();
            const found = CASES_CACHE.find((c) => c.id === b.dataset.caseId);
            if (found) startCase(found);
          };
        });
      }
    }

    document.getElementById("goMistakes").onclick = () => { SFX.click(); mistakesView("all"); };
    document.getElementById("goAbout").onclick = () => { SFX.click(); aboutView(); };
    document.getElementById("reset").onclick = () => {
      if (confirm("确定清空全部学习进度、真题记录、病例记录与错题本？")) {
        S = defaultState(); save(); menu();
      }
    };
    bindCommon();
    window.scrollTo(0, 0);
  }

  function aboutView() {
    app.innerHTML = header() +
      '<main class="panel">' +
        '<div class="row"><button class="ghost" data-go="menu">← 返回</button><span class="tag">题型与计分说明</span></div>' +
        '<h2>选择题型</h2>' +
        '<ul class="points">' +
          '<li><strong>单项选择</strong>：每题仅一项正确，选对得 1 分。</li>' +
          '<li><strong>多项选择</strong>：正确答案为两项或以上。</li>' +
          '<li><strong>不定项选择</strong>：正确答案可能是一项或多项（病例分析高频题型）。</li>' +
        '</ul>' +
        '<h2 style="margin-top:16px">两种多选/不定项计分规则</h2>' +
        '<ul class="points">' +
          '<li><strong>人机对话扣分制（选错扣分，最低 0 分）</strong>：设正确选项数为 K，每选对一项得 1/K 分，每选错一项扣 1/K 分，最低扣至 0 分（不倒扣）。例如正确答案 4 项，选对 2 项得 0.50 分；选对 2 项且错选 1 项得 0.25 分。</li>' +
          '<li><strong>严格全对得分</strong>：所选集合与标准答案完全一致得 1.00 分，漏选或多选均得 0 分。</li>' +
        '</ul>' +
        '<h2 style="margin-top:16px">不可回退病例分析机制</h2>' +
        '<ul class="points">' +
          '<li>模拟副高/主治人机对话考试：共用临床题干并随小题推进披露最新检查与病情进展，不设“上一题”按钮，提交即锁定不可修改，必须提交当前小题后方可进入下一小题。</li>' +
        '</ul>' +
        '<div class="actions"><button class="primary" data-go="menu">返回首页</button></div>' +
      '</main>';
    bindCommon();
  }

  /* ==================== 教材 37 章（原有完整保留） ==================== */
  function lesson(chId) {
    const ch = chById(chId);
    if (!ch) return menu();
    S.lessonSeen[ch.id] = true;
    save();
    const st = chapterStats(ch);
    const idx = chIndex(chId);
    const prev = idx > 0 ? C[idx - 1] : null;
    const next = idx < C.length - 1 ? C[idx + 1] : null;

    app.innerHTML = header() +
      '<main class="panel">' +
        '<div class="row">' +
          '<button class="ghost" data-go="menu">← 章节地图</button>' +
          '<span class="tag">第' + ch.no + '章</span>' +
          '<span class="tag green">已掌握 ' + st.mastered + '/' + st.total + '</span>' +
        '</div>' +
        '<h2>' + esc(ch.title) + '</h2>' +
        '<p style="color:#546e7a;margin-top:4px">' + esc(ch.lesson.intro || "") + '</p>' +
        '<ul class="points">' + (ch.lesson.points || []).map((p) => '<li>' + esc(p) + '</li>').join("") + '</ul>' +
        (ch.lesson.note ? '<div class="lesson-note">' + esc(ch.lesson.note) + '</div>' : '') +
        '<div class="actions">' +
          '<button class="primary" id="startQuiz">开始练一练（' + ch.questions.length + ' 题）→</button>' +
          (prev ? '<button class="ghost" id="prevCh">← 上一章</button>' : '') +
          (next ? '<button class="ghost" id="nextCh">下一章 →</button>' : '') +
        '</div>' +
      '</main>';

    document.getElementById("startQuiz").onclick = () => { SFX.click(); startChapterRound(ch.id); };
    if (prev) document.getElementById("prevCh").onclick = () => { SFX.click(); lesson(prev.id); };
    if (next) document.getElementById("nextCh").onclick = () => { SFX.click(); lesson(next.id); };
    bindCommon();
    window.scrollTo(0, 0);
  }

  function startChapterRound(chId) {
    const ch = chById(chId);
    if (!ch) return menu();
    const qs = drawChapterRound(ch);
    runRound({
      mode: "chapter",
      title: "第" + ch.no + "章 · " + ch.title,
      ch,
      qs,
      scoreMode: "strict",
      isMistakeReview: false
    });
  }

  /* ==================== CMB 真题题库 ==================== */
  async function startCmbRound() {
    const p = S.cmbPrefs;
    const msg = document.getElementById("cmbLoadingMsg");
    if (msg) msg.textContent = "正在加载题库…";
    try {
      const bank = await loadCmbLevel(p.level);
      let pool = bank;
      if (p.qtype === "single") pool = bank.filter((q) => q.type === "single");
      else if (p.qtype === "multi") pool = bank.filter((q) => q.type === "multi");
      if (!pool.length) {
        if (msg) msg.textContent = "该筛选条件下暂无题目。";
        return;
      }
      let picked;
      if (p.order === "unseen") {
        const wrong = shuffle(pool.filter((q) => S.cmbMistakes[q.id]));
        const unseen = shuffle(pool.filter((q) => !S.cmbMastered[q.id] && !S.cmbMistakes[q.id]));
        const done = shuffle(pool.filter((q) => S.cmbMastered[q.id] && !S.cmbMistakes[q.id]));
        picked = wrong.concat(unseen, done).slice(0, p.size);
      } else {
        picked = shuffle(pool).slice(0, p.size);
      }
      const meta = CMB_META.find((m) => m.key === p.level);
      runRound({
        mode: "cmb",
        cmbLevel: p.level,
        title: "真题 · " + (meta ? meta.title : p.level),
        qs: picked.map(prepareQuestion),
        scoreMode: p.scoreMode,
        isMistakeReview: false
      });
    } catch (err) {
      if (msg) msg.textContent = err.message || "加载失败";
    }
  }

  /* ==================== 通用刷题引擎（教材 / CMB / 错题本） ==================== */
  function runRound(cfg) {
    const { mode, title, ch, cmbLevel, qs, scoreMode, isMistakeReview } = cfg;
    let idx = 0;
    let rightCount = 0;
    let totalScore = 0;
    let combo = 0;
    let gainedXp = 0;
    const letters = "ABCDEFGH";

    function renderQ() {
      const q = qs[idx];
      let selected = new Set();
      let submitted = false;

      function paint() {
        const ans = normalizeAnswer(q);
        const ansSet = new Set(ans);
        const isSingle = q.type === "single";

        const optsHtml = q.options.map((text, i) => {
          let cls = "opt " + q.type;
          if (!submitted && selected.has(i)) cls += " selected";
          if (submitted) {
            const picked = selected.has(i);
            const isAns = ansSet.has(i);
            if (picked && isAns) cls += " correct";
            else if (picked && !isAns) cls += " wrong";
            else if (!picked && isAns) cls += " missed";
          }
          return '<button class="' + cls + '" data-i="' + i + '"' + (submitted ? " disabled" : "") + '>' +
            '<span class="mark">' + letters[i] + '</span>' +
            '<span>' + esc(text) + '</span></button>';
        }).join("");

        let fbHtml = "";
        if (submitted) {
          const sc = scoreQuestion(ans, [...selected], q.type, scoreMode);
          const fbCls = sc.isExact ? "ok" : sc.points > 0 ? "partial" : "bad";
          const fbTitle = sc.isExact
            ? "✅ 回答正确！"
            : sc.points > 0
              ? "🟡 部分正确（选错扣分制得分：" + sc.points.toFixed(2) + " / 1.00 分）"
              : "❌ 回答有误";
          const isCmbQ = mode === "cmb" || q._origin === "cmb";
          fbHtml = '<div class="feedback ' + fbCls + '">' +
            '<div class="fb-title">' + fbTitle +
              (scoreMode === "deduct" && q.type !== "single" ? '<span class="score-pill">+' + sc.points.toFixed(2) + ' 分</span>' : '') +
            '</div>' +
            '<div class="fb-ans"><strong>参考答案：</strong>' + esc(formatAnswer(q)) + '</div>' +
            renderFeedbackDetail(q, isCmbQ) +
          '</div>';
        }

        const modeTag = mode === "cmb"
          ? '<span class="tag blue">' + (scoreMode === "deduct" ? "多选扣分制" : "严格计分") + '</span>'
          : '';

        app.innerHTML = header() +
          '<main class="panel">' +
            '<div class="row">' +
              '<button class="ghost" data-go="menu">← 返回</button>' +
              '<span class="tag">' + esc(title) + '</span>' +
              modeTag +
              (combo >= 2 ? '<span class="tag amber">🔥 ' + combo + ' 连对</span>' : '') +
              '<span class="q-progress">第 ' + (idx + 1) + ' / ' + qs.length + ' 题</span>' +
            '</div>' +
            '<div class="q-head">' +
              '<span class="q-type ' + q.type + '">' + typeLabel(q.type) + '</span>' +
              '<span style="font-size:12px;color:#78909c">' + typeHint(q.type, scoreMode) + '</span>' +
            '</div>' +
            '<div class="q-stem">' + esc(q.q) + '</div>' +
            '<div class="opts">' + optsHtml + '</div>' +
            fbHtml +
            '<div class="actions">' +
              (!submitted
                ? '<button class="submit" id="submitBtn"' + (selected.size ? "" : " disabled") + '>提交答案</button>'
                : '<button class="primary" id="nextBtn">' + (idx + 1 < qs.length ? "下一题 →" : "查看本轮总结") + '</button>') +
            '</div>' +
          '</main>';

        if (!submitted) {
          app.querySelectorAll("[data-i]").forEach((b) => {
            b.onclick = () => {
              const i = Number(b.dataset.i);
              SFX.click();
              if (isSingle) {
                selected = new Set([i]);
              } else {
                if (selected.has(i)) selected.delete(i);
                else selected.add(i);
              }
              paint();
            };
          });
          const sb = document.getElementById("submitBtn");
          if (sb) sb.onclick = () => {
            if (!selected.size || submitted) return;
            submitted = true;
            const sc = scoreQuestion(ans, [...selected], q.type, scoreMode);
            totalScore += sc.points;
            const userText = [...selected].sort((a, b) => a - b).map((i) => letters[i]).join("");
            if (sc.isExact) {
              rightCount++;
              combo++;
              if (combo > S.bestCombo) S.bestCombo = combo;
              const add = 10 + Math.min(10, (combo - 1) * 2);
              S.xp += add;
              gainedXp += add;
              SFX.ok();
            } else {
              combo = 0;
              if (sc.points > 0) {
                const add = Math.round(sc.points * 8);
                S.xp += add;
                gainedXp += add;
              }
              SFX.bad();
            }

            if (mode === "chapter") {
              const hit = QMAP[q.id];
              recordOutcome(q, ch ? ch.id : (hit ? hit.ch.id : ""), sc.isExact, userText, isMistakeReview);
            } else if (mode === "cmb") {
              recordCmbOutcome(q, cmbLevel || q._cmbLevel || "zhuzhi", sc.isExact, isMistakeReview);
            } else if (mode === "mistake") {
              if (q._origin === "chapter") {
                const hit = QMAP[q.id];
                recordOutcome(q, hit ? hit.ch.id : "", sc.isExact, userText, true);
              } else if (q._origin === "cmb") {
                recordCmbOutcome(q, q._cmbLevel || "zhuzhi", sc.isExact, true);
              } else if (q._origin === "case") {
                S.totalAnswered++;
                if (sc.isExact) {
                  S.totalRight++;
                  delete S.caseMistakes[q.id];
                } else if (S.caseMistakes[q.id]) {
                  S.caseMistakes[q.id].wrongCount++;
                  S.caseMistakes[q.id].lastAt = Date.now();
                }
                save();
              }
            }
            paint();
          };
        } else {
          const nb = document.getElementById("nextBtn");
          if (nb) nb.onclick = () => {
            SFX.click();
            idx++;
            if (idx < qs.length) renderQ();
            else finishRound({ mode, title, ch, rightCount, totalScore, total: qs.length, gainedXp, scoreMode });
          };
        }
        bindCommon();
      }
      paint();
      window.scrollTo(0, 0);
    }
    renderQ();
  }

  function finishRound({ mode, title, ch, rightCount, totalScore, total, gainedXp, scoreMode }) {
    SFX.done();
    const rate = total ? Math.round((totalScore / total) * 100) : 0;
    const scoreDisplay = scoreMode === "deduct" ? totalScore.toFixed(2) + "/" + total : rightCount + "/" + total;
    app.innerHTML = header() +
      '<main class="panel result-card">' +
        '<span class="tag green">本轮完成</span>' +
        '<div class="big">' + esc(title) + '</div>' +
        '<div class="result-grid">' +
          '<div class="cell"><div class="v">' + scoreDisplay + '</div><div class="k">' + (scoreMode === "deduct" ? "折算得分" : "全对题数") + '</div></div>' +
          '<div class="cell"><div class="v">' + rate + '%</div><div class="k">得分率</div></div>' +
          '<div class="cell"><div class="v">+' + gainedXp + '</div><div class="k">获得 XP</div></div>' +
        '</div>' +
        '<div class="actions" style="justify-content:center">' +
          (mode === "chapter" && ch ? '<button class="primary" id="again">再练一轮</button><button class="ghost" id="relesson">回看学一学</button>' : '') +
          (mode === "cmb" ? '<button class="primary" id="againCmb">再来一轮真题</button>' : '') +
          '<button class="accent" data-go="menu">返回首页</button>' +
        '</div>' +
      '</main>';
    const again = document.getElementById("again");
    if (again) again.onclick = () => { SFX.click(); startChapterRound(ch.id); };
    const rel = document.getElementById("relesson");
    if (rel) rel.onclick = () => { SFX.click(); lesson(ch.id); };
    const againCmb = document.getElementById("againCmb");
    if (againCmb) againCmb.onclick = () => { SFX.click(); startCmbRound(); };
    bindCommon();
  }

  /* ==================== 病例分析（不可回退 · 人机对话模式） ==================== */
  function startCase(caseObj) {
    const scoreMode = S.casePrefs.scoreMode || "deduct";
    const subs = caseObj.sub_questions;
    const letters = "ABCDEFGH";
    let cur = 0;
    let totalScore = 0;
    let gainedXp = 0;
    const records = []; // { sq, selected: number[], sc }

    function renderSub() {
      const sq = subs[cur];
      let selected = new Set();
      let locked = false;

      function paint() {
        const ans = normalizeAnswer(sq);
        const ansSet = new Set(ans);
        const isSingle = sq.type === "single";

        // Build chronological updates unlocked up to cur (never leak future updates)
        const updatesHtml = subs.slice(0, cur + 1)
          .map((item, i) => item.update
            ? '<div class="case-update"><strong>第 ' + (i + 1) + ' 步诊疗进展：</strong>' + esc(item.update) + '</div>'
            : "")
          .join("");

        // Step dots (display only, never clickable to go back)
        const dotsHtml = subs.map((_, i) => {
          let cls = "step-dot";
          if (i === cur) cls += " cur";
          else if (i < records.length) {
            const r = records[i];
            cls += r.sc.isExact ? " done-ok" : r.sc.points > 0 ? " done-part" : " done-bad";
          }
          return '<span class="' + cls + '" title="第 ' + (i + 1) + ' 小题">' + (i + 1) + '</span>';
        }).join("");

        const optsHtml = sq.options.map((text, i) => {
          let cls = "opt " + sq.type;
          if (!locked && selected.has(i)) cls += " selected";
          if (locked) {
            const picked = selected.has(i);
            const isAns = ansSet.has(i);
            if (picked && isAns) cls += " correct";
            else if (picked && !isAns) cls += " wrong";
            else if (!picked && isAns) cls += " missed";
          }
          return '<button class="' + cls + '" data-opt="' + i + '"' + (locked ? " disabled" : "") + '>' +
            '<span class="mark">' + letters[i] + '</span>' +
            '<span>' + esc(text) + '</span></button>';
        }).join("");

        let fbHtml = "";
        if (locked) {
          const rec = records[cur];
          const sc = rec.sc;
          const fbCls = sc.isExact ? "ok" : sc.points > 0 ? "partial" : "bad";
          const fbTitle = sc.isExact
            ? "✅ 本小题全对（已锁定）"
            : sc.points > 0
              ? "🟡 部分得分（已锁定 · 选错扣分制）"
              : "❌ 本小题未得分（已锁定）";
          fbHtml = '<div class="feedback ' + fbCls + '">' +
            '<div class="fb-title">' + fbTitle +
              '<span class="score-pill">得分 ' + sc.points.toFixed(2) + ' / 1.00</span>' +
            '</div>' +
            '<div class="fb-ans"><strong>标准答案：</strong>' + esc(formatAnswer(sq)) + '</div>' +
            renderFeedbackDetail(sq, false) +
          '</div>';
        }

        const nextLabel = cur + 1 < subs.length ? "下一小题 →" : "查看病例成绩单 →";

        app.innerHTML = header() +
          '<main class="panel">' +
            '<div class="row">' +
              '<button class="ghost" id="exitCase">← 退出病例</button>' +
              '<span class="noback-badge">🔒 不可回退 · 案例分析</span>' +
              '<span class="tag blue">' + (scoreMode === "deduct" ? "选错扣分·最低0分" : "严格全对得分") + '</span>' +
              '<span class="q-progress">第 ' + (cur + 1) + ' / ' + subs.length + ' 小题</span>' +
            '</div>' +
            '<h2 style="margin:4px 0 6px;font-size:18px;color:#0f4c5c">' + esc(caseObj.title) + '</h2>' +
            '<div class="step-bar">' + dotsHtml + '<span class="step-note">已答小题自动锁定，不可返回修改</span></div>' +
            '<div class="case-stem-box">' +
              '<div class="cs-label">共用病历题干（' + esc(caseObj.level) + ' · ' + esc(caseObj.category) + '）</div>' +
              '<div class="cs-text">' + esc(caseObj.stem) + '</div>' +
              updatesHtml +
            '</div>' +
            '<div class="q-head">' +
              '<span class="q-type ' + sq.type + '">' + typeLabel(sq.type) + '</span>' +
              '<span style="font-size:12px;color:#78909c">' + typeHint(sq.type, scoreMode) + '</span>' +
            '</div>' +
            '<div class="q-stem">' + esc(sq.prompt) + '</div>' +
            '<div class="opts">' + optsHtml + '</div>' +
            fbHtml +
            '<div class="actions">' +
              '<button class="submit" id="caseSubmit"' + (locked || !selected.size ? " disabled" : "") + '>' +
                (locked ? "已提交并锁定" : "提交本题（锁定不可修改）") +
              '</button>' +
              '<button class="primary" id="caseNext"' + (locked ? "" : " disabled") + '>' + nextLabel + '</button>' +
            '</div>' +
          '</main>';

        document.getElementById("exitCase").onclick = () => {
          SFX.click();
          if (locked || records.length === 0 || confirm("退出后本病例当前作答进度将不保留，确定退出？")) {
            menu("cases");
          }
        };

        if (!locked) {
          app.querySelectorAll("[data-opt]").forEach((b) => {
            b.onclick = () => {
              const i = Number(b.dataset.opt);
              SFX.click();
              if (isSingle) {
                selected = new Set([i]);
              } else {
                if (selected.has(i)) selected.delete(i);
                else selected.add(i);
              }
              paint();
            };
          });
          document.getElementById("caseSubmit").onclick = () => {
            if (!selected.size || locked) return;
            locked = true;
            const selArr = [...selected].sort((a, b) => a - b);
            const sc = scoreQuestion(ans, selArr, sq.type, scoreMode);
            records[cur] = { sq, selected: selArr, sc };
            totalScore = Math.round((totalScore + sc.points) * 100) / 100;
            const addXp = Math.round(sc.points * 15);
            if (addXp > 0) { S.xp += addXp; gainedXp += addXp; }
            if (sc.isExact) SFX.ok();
            else SFX.bad();
            recordCaseSubOutcome(caseObj, sq, sc.isExact, false);
            paint();
          };
        } else {
          document.getElementById("caseNext").onclick = () => {
            SFX.click();
            cur++;
            if (cur < subs.length) renderSub();
            else finishCase(caseObj, records, totalScore, gainedXp, scoreMode);
          };
        }
        bindCommon();
      }
      paint();
      window.scrollTo(0, 0);
    }
    renderSub();
  }

  function finishCase(caseObj, records, totalScore, gainedXp, scoreMode) {
    SFX.done();
    const maxScore = records.length;
    const pct = maxScore ? Math.round((totalScore / maxScore) * 100) : 0;
    const prev = S.caseProgress[caseObj.id];
    S.caseProgress[caseObj.id] = {
      bestScore: prev ? Math.max(prev.bestScore, totalScore) : totalScore,
      maxScore,
      lastScore: totalScore,
      attempts: (prev ? prev.attempts : 0) + 1,
      lastAt: Date.now()
    };
    save();

    const letters = "ABCDEFGH";
    const itemsHtml = records.map((r, i) => {
      const userL = r.selected.map((x) => letters[x]).join("");
      const badgeCls = r.sc.isExact ? "green" : r.sc.points > 0 ? "amber" : "rose";
      return '<div class="summary-item">' +
        '<div class="si-head">' +
          '<span class="tag">第 ' + (i + 1) + ' 小题</span>' +
          '<span class="q-type ' + r.sq.type + '">' + typeLabel(r.sq.type) + '</span>' +
          '<span class="tag ' + badgeCls + '">得分 ' + r.sc.points.toFixed(2) + ' / 1.00（你选：' + (userL || "无") + '）</span>' +
        '</div>' +
        '<div class="si-q">' + esc(r.sq.prompt) + '</div>' +
        '<div class="si-a"><strong>标准答案：</strong>' + esc(formatAnswer(r.sq)) + '</div>' +
        '<div class="si-exp"><strong>答案解析：</strong>' + esc(r.sq.explain) + '</div>' +
        (formatSource(r.sq) ? '<div class="si-src">📖 教材出处：' + esc(formatSource(r.sq)) + '</div>' : '') +
      '</div>';
    }).join("");

    app.innerHTML = header() +
      '<main class="panel result-card">' +
        '<span class="noback-badge">病例分析成绩单 · ' + (scoreMode === "deduct" ? "选错扣分制" : "严格全对得分") + '</span>' +
        '<div class="big" style="font-size:22px">' + esc(caseObj.title) + '</div>' +
        '<div class="result-grid">' +
          '<div class="cell"><div class="v">' + totalScore.toFixed(2) + '/' + maxScore + '</div><div class="k">病例总分</div></div>' +
          '<div class="cell"><div class="v">' + pct + '%</div><div class="k">得分率</div></div>' +
          '<div class="cell"><div class="v">+' + gainedXp + '</div><div class="k">获得 XP</div></div>' +
        '</div>' +
        '<div class="summary-list">' + itemsHtml + '</div>' +
        '<div class="actions" style="justify-content:center">' +
          '<button class="primary" id="retryCase">重做本病例</button>' +
          '<button class="accent" id="backCases">返回病例列表</button>' +
        '</div>' +
      '</main>';

    document.getElementById("retryCase").onclick = () => { SFX.click(); startCase(caseObj); };
    document.getElementById("backCases").onclick = () => { SFX.click(); menu("cases"); };
    bindCommon();
    window.scrollTo(0, 0);
  }

  /* ==================== 错题复习（教材 + 真题 + 病例统一管理） ==================== */
  function mistakesView(filterTab) {
    const tab = filterTab || "all";
    const chIds = Object.keys(S.mistakes).filter((id) => QMAP[id]);
    const cmbIds = Object.keys(S.cmbMistakes);
    const caseIds = Object.keys(S.caseMistakes);
    const allCount = chIds.length + cmbIds.length + caseIds.length;

    const chip = (val, label, count) =>
      '<button class="chip-btn' + (tab === val ? " active" : "") + '" data-mtab="' + val + '">' + label + ' (' + count + ')</button>';

    if (!allCount) {
      app.innerHTML = header() +
        '<main class="panel"><div class="row"><button class="ghost" data-go="menu">← 返回</button></div>' +
        '<div class="empty">暂无错题。在教材练习、真题题库或病例分析中答错的题目会自动保存在这里。</div></main>';
      bindCommon();
      return;
    }

    const cards = [];
    if (tab === "all" || tab === "chapter") {
      chIds.forEach((id) => {
        const hit = QMAP[id];
        const m = S.mistakes[id];
        const src = formatSource(hit.q);
        cards.push('<div class="ch-card" style="cursor:default">' +
          '<div class="num">教材 · 第' + hit.ch.no + '章 · ' + esc(typeLabel(hit.q.type)) + ' · 错 ' + m.wrongCount + ' 次</div>' +
          '<div class="title" style="font-size:13px;font-weight:600">' + esc(hit.q.q) + '</div>' +
          (src ? '<div class="mistake-src">📖 ' + esc(src) + '</div>' : '<div class="prog"><span>' + esc(hit.ch.title) + '</span></div>') +
          '</div>');
      });
    }
    if (tab === "all" || tab === "cmb") {
      cmbIds.forEach((id) => {
        const m = S.cmbMistakes[id];
        const meta = CMB_META.find((x) => x.key === m.level);
        const src = formatSource(m);
        cards.push('<div class="ch-card" style="cursor:default">' +
          '<div class="num">真题 · ' + esc(meta ? meta.short : m.level) + ' · ' + esc(typeLabel(m.type)) + ' · 错 ' + m.wrongCount + ' 次</div>' +
          '<div class="title" style="font-size:13px;font-weight:600">' + esc(m.q) + '</div>' +
          (src ? '<div class="mistake-src">📖 ' + esc(src) + '</div>' : '') +
          '</div>');
      });
    }
    if (tab === "all" || tab === "case") {
      caseIds.forEach((id) => {
        const m = S.caseMistakes[id];
        const src = formatSource(m);
        cards.push('<div class="ch-card" style="cursor:default">' +
          '<div class="num">病例 · ' + esc(m.level) + ' · ' + esc(typeLabel(m.type)) + ' · 错 ' + m.wrongCount + ' 次</div>' +
          '<div class="title" style="font-size:13px;font-weight:600">' + esc(m.q) + '</div>' +
          (src ? '<div class="mistake-src">📖 ' + esc(src) + '</div>' : '') +
          '</div>');
      });
    }

    app.innerHTML = header() +
      '<main class="panel">' +
        '<div class="row"><button class="ghost" data-go="menu">← 返回</button><span class="tag rose">错题共 ' + allCount + ' 题</span></div>' +
        '<div class="filter-bar">' +
          chip("all", "全部错题", allCount) +
          chip("chapter", "教材错题", chIds.length) +
          chip("cmb", "真题错题", cmbIds.length) +
          chip("case", "病例错题", caseIds.length) +
        '</div>' +
        '<div class="actions" style="margin-top:8px">' +
          (cards.length ? '<button class="primary" id="drillMistakes">开始复习当前错题（' + cards.length + ' 题）</button>' : '') +
        '</div>' +
        (cards.length ? '<div class="grid" style="padding:12px 0">' + cards.join("") + '</div>' : '<div class="empty">当前分类暂无错题。</div>') +
      '</main>';

    app.querySelectorAll("[data-mtab]").forEach((b) => {
      b.onclick = () => { SFX.click(); mistakesView(b.dataset.mtab); };
    });

    const drillBtn = document.getElementById("drillMistakes");
    if (drillBtn) drillBtn.onclick = () => {
      SFX.click();
      const pool = [];
      if (tab === "all" || tab === "chapter") {
        chIds.forEach((id) => pool.push(Object.assign({}, QMAP[id].q, { _origin: "chapter" })));
      }
      if (tab === "all" || tab === "cmb") {
        cmbIds.forEach((id) => {
          const m = S.cmbMistakes[id];
          pool.push({ id: m.id, type: m.type, q: m.q, options: m.options, answer: m.answer, explain: m.explain, source: m.source || "", _origin: "cmb", _cmbLevel: m.level });
        });
      }
      if (tab === "all" || tab === "case") {
        caseIds.forEach((id) => {
          const m = S.caseMistakes[id];
          pool.push({ id: m.id, type: m.type, q: m.q, options: m.options, answer: m.answer, explain: m.explain, source: m.source || "", noShuffle: true, _origin: "case" });
        });
      }
      if (!pool.length) return;
      runRound({
        mode: "mistake",
        title: "错题复习",
        qs: shuffle(pool).slice(0, 30).map(prepareQuestion),
        scoreMode: "strict",
        isMistakeReview: true
      });
    };
    bindCommon();
  }

  menu();
})();
