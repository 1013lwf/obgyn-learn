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

  const defaultState = () => ({
    xp: 0,
    totalAnswered: 0,
    totalRight: 0,
    bestCombo: 0,
    muted: false,
    mastered: {},
    lessonSeen: {},
    lastRoundIds: {},
    mistakes: {}
  });

  function loadState() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || "null");
      return raw ? Object.assign(defaultState(), raw) : defaultState();
    } catch {
      return defaultState();
    }
  }
  let S = loadState();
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

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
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

  function roundSize(len) {
    // 每章练习覆盖该章全部题目
    return len;
  }

  function normalizeAnswer(q) {
    if (Array.isArray(q.answer)) return q.answer.slice().sort((a, b) => a - b);
    return [q.answer];
  }

  function typeLabel(t) {
    if (t === "multi") return "多项选择";
    if (t === "indefinite") return "不定项选择";
    return "单项选择";
  }

  function typeHint(t) {
    if (t === "multi") return "请选出所有正确答案（至少两项），选全才得分";
    if (t === "indefinite") return "正确答案可能是一项或多项，请选出全部正确项";
    return "请选择唯一正确答案";
  }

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

  function setsEqual(a, b) {
    if (a.length !== b.length) return false;
    const as = a.slice().sort((x, y) => x - y);
    const bs = b.slice().sort((x, y) => x - y);
    return as.every((v, i) => v === bs[i]);
  }

  function checkAnswer(q, selected) {
    const correct = normalizeAnswer(q);
    const sel = (selected || []).slice().sort((a, b) => a - b);
    return setsEqual(correct, sel);
  }

  function formatAnswer(q) {
    const idxs = normalizeAnswer(q);
    const letters = "ABCDEFGH";
    return idxs.map((i) => letters[i] + ". " + q.options[i]).join("；");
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

  function accuracy() {
    if (!S.totalAnswered) return 0;
    return Math.round((S.totalRight / S.totalAnswered) * 100);
  }

  function header() {
    const lv = getLevel(S.xp);
    const mist = Object.keys(S.mistakes).length;
    return '<div class="top">' +
      '<div class="brand" id="goHome"><span class="mark">妇</span>妇产科学乐园</div>' +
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

  function menu() {
    const totalQ = ALL_QS.length;
    const masteredN = Object.keys(S.mastered).length;
    const mistakeCount = Object.keys(S.mistakes).length;
    const lv = getLevel(S.xp);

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

    app.innerHTML = header() +
      '<main>' +
        '<section class="hero">' +
          '<h1>妇产科学 · 边学边玩</h1>' +
          '<p>以《妇产科学》（第10版）为蓝本：先学一学，再练单项 / 多项 / 不定项选择题。进度保存在本机。</p>' +
          '<div class="meta">' +
            '<span class="chip">37 章</span>' +
            '<span class="chip">' + totalQ + ' 题</span>' +
            '<span class="chip">已掌握 ' + masteredN + '</span>' +
            '<span class="chip">' + esc(lv.cur.title) + ' · 下一级 ' + (lv.next ? lv.next.xp + " XP" : "已满级") + '</span>' +
          '</div>' +
        '</section>' +
        '<section class="modes">' +
          '<button class="mode-card" id="goMistakes">' +
            '<span class="mode-ico">📋</span>' +
            '<div><div class="mode-name">错题复习</div><div class="mode-sub">回顾答错题目，选对即移出错题本</div></div>' +
            (mistakeCount > 0 ? '<span class="badge-count">' + mistakeCount + '</span>' : '') +
          '</button>' +
          '<button class="mode-card" id="goAbout">' +
            '<span class="mode-ico">ℹ️</span>' +
            '<div><div class="mode-name">题型说明</div><div class="mode-sub">单项 · 多项 · 不定项</div></div>' +
          '</button>' +
        '</section>' +
        '<div class="sec-head"><h2>章节地图</h2><span>每章：学一学 → 练一练</span></div>' +
        partsHtml +
        '<div class="menu-foot"><button class="ghost" id="reset">重置全部进度</button></div>' +
      '</main>';

    app.querySelectorAll("[data-ch]").forEach((b) => {
      b.onclick = () => { SFX.click(); lesson(b.dataset.ch); };
    });
    document.getElementById("goMistakes").onclick = () => { SFX.click(); mistakesView(); };
    document.getElementById("goAbout").onclick = () => { SFX.click(); aboutView(); };
    document.getElementById("reset").onclick = () => {
      if (confirm("确定清空全部学习进度与错题本？")) {
        S = defaultState(); save(); menu();
      }
    };
    bindCommon();
    window.scrollTo(0, 0);
  }

  function aboutView() {
    app.innerHTML = header() +
      '<main class="panel">' +
        '<div class="row"><button class="ghost" data-go="menu">← 返回</button><span class="tag">题型说明</span></div>' +
        '<h2>三种选择题</h2>' +
        '<ul class="points">' +
          '<li><strong>单项选择</strong>：四个（或若干）选项中仅一项正确，点选后即可提交。</li>' +
          '<li><strong>多项选择</strong>：正确答案为两项或以上，需全部选中且不能多选才算正确。</li>' +
          '<li><strong>不定项选择</strong>：正确答案可能是一项或多项，题干不提示正确项数量；选中集合须与答案完全一致。</li>' +
        '</ul>' +
        '<div class="lesson-note">题目与学一学要点依据《妇产科学》（第10版）章节内容原创改编，不逐字复制教材原文。解析中标注章节出处便于回书核对。</div>' +
        '<div class="actions"><button class="primary" data-go="menu">回到章节菜单</button></div>' +
      '</main>';
    bindCommon();
  }

  function lesson(id) {
    const ch = chById(id);
    if (!ch) return menu();
    S.lessonSeen[id] = true; save();
    const rSize = roundSize(ch.questions.length);
    const types = { single: 0, multi: 0, indefinite: 0 };
    ch.questions.forEach((q) => { types[q.type] = (types[q.type] || 0) + 1; });
    app.innerHTML = header() +
      '<main class="panel">' +
        '<div class="row">' +
          '<button class="ghost" data-go="menu">← 章节菜单</button>' +
          '<span class="tag">第' + ch.no + '章</span>' +
          '<span class="tag blue">题库 ' + ch.questions.length + ' 题 · 本轮 ' + rSize + ' 题</span>' +
          '<span class="tag green">单选' + types.single + '</span>' +
          '<span class="tag rose">多选' + types.multi + '</span>' +
          '<span class="tag amber">不定项' + types.indefinite + '</span>' +
        '</div>' +
        '<h2>学一学：' + esc(ch.lesson.title) + '</h2>' +
        '<ul class="points">' + ch.lesson.points.map((p) => '<li>' + esc(p) + '</li>').join("") + '</ul>' +
        (ch.lesson.note ? '<div class="lesson-note">' + esc(ch.lesson.note) + '</div>' : '') +
        '<div class="actions">' +
          '<button class="primary" id="goPractice">开始练一练（' + rSize + ' 题）→</button>' +
        '</div>' +
      '</main>';
    document.getElementById("goPractice").onclick = () => { SFX.click(); startChapterRound(id); };
    bindCommon();
    window.scrollTo(0, 0);
  }

  let session = null;

  function startChapterRound(chId) {
    const ch = chById(chId);
    session = {
      mode: "chapter",
      chId,
      qs: drawChapterRound(ch),
      idx: 0,
      results: {},
      combo: 0,
      earnedXp: 0,
      selected: [],
      revealed: false
    };
    renderPractice();
  }

  function startMistakeRound() {
    const ids = Object.keys(S.mistakes);
    if (!ids.length) {
      alert("错题本是空的，先去做几道题吧。");
      return menu();
    }
    const qs = shuffle(ids.map((id) => QMAP[id]).filter(Boolean).map((x) => prepareQuestion(x.q)));
    session = {
      mode: "mistakes",
      chId: null,
      qs,
      idx: 0,
      results: {},
      combo: 0,
      earnedXp: 0,
      selected: [],
      revealed: false
    };
    renderPractice();
  }

  function renderPractice() {
    if (!session || !session.qs.length) return menu();
    const q = session.qs[session.idx];
    const ch = session.chId ? chById(session.chId) : (QMAP[q.id] && QMAP[q.id].ch);
    const done = session.revealed;
    const letters = "ABCDEFGH";
    const isMulti = q.type === "multi" || q.type === "indefinite";

    const opts = q.options.map((text, i) => {
      let cls = "opt " + q.type;
      if (session.selected.indexOf(i) >= 0) cls += " selected";
      if (done) {
        const correctSet = new Set(normalizeAnswer(q));
        if (correctSet.has(i)) cls += " correct";
        else if (session.selected.indexOf(i) >= 0) cls += " wrong";
      }
      return '<button class="' + cls + '" data-opt="' + i + '"' + (done ? " disabled" : "") + '>' +
        '<span class="mark">' + letters[i] + '</span><span>' + esc(text) + '</span></button>';
    }).join("");

    let fb = "";
    if (done) {
      const res = session.results[session.idx];
      fb = '<div class="feedback ' + (res.correct ? "ok" : "bad") + '">' +
        '<div class="fb-title">' + (res.correct ? "回答正确" : "回答有误") +
          (session.combo > 1 && res.correct ? ' · <span class="combo">' + session.combo + " 连击</span>" : "") +
        '</div>' +
        '<div>正确答案：' + esc(formatAnswer(q)) + '</div>' +
        '<div class="fb-explain">' + esc(q.explain || "") + '</div>' +
        '<div class="fb-src">出处：' + esc(q.src || ((ch && ("第" + ch.no + "章")) || "")) + '</div>' +
      '</div>';
    }

    app.innerHTML = header() +
      '<main class="panel">' +
        '<div class="row">' +
          '<button class="ghost" data-go="menu">← 菜单</button>' +
          '<span class="tag">' + (session.mode === "mistakes" ? "错题复习" : ("第" + (ch ? ch.no : "?") + "章 · 练一练")) + '</span>' +
          (session.combo > 1 ? '<span class="tag amber">连击 ' + session.combo + '</span>' : '') +
        '</div>' +
        '<div class="q-head">' +
          '<span class="q-type ' + q.type + '">' + typeLabel(q.type) + '</span>' +
          '<span class="tag">' + esc(typeHint(q.type)) + '</span>' +
          '<span class="q-progress">' + (session.idx + 1) + ' / ' + session.qs.length + '</span>' +
        '</div>' +
        '<div class="q-stem">' + esc(q.q) + '</div>' +
        '<div class="opts">' + opts + '</div>' +
        fb +
        '<div class="actions">' +
          (!done
            ? '<button class="submit" id="submitAns"' + (session.selected.length ? "" : " disabled") + '>提交答案</button>' +
              (q.hint ? '<button class="ghost" id="showHint">提示</button>' : '')
            : (session.idx + 1 < session.qs.length
                ? '<button class="primary" id="nextQ">下一题 →</button>'
                : '<button class="primary" id="finishRound">完成本轮 →</button>')) +
        '</div>' +
        '<div id="hintSlot"></div>' +
      '</main>';

    if (!done) {
      app.querySelectorAll("[data-opt]").forEach((btn) => {
        btn.onclick = () => {
          SFX.click();
          const i = Number(btn.dataset.opt);
          if (isMulti) {
            const pos = session.selected.indexOf(i);
            if (pos >= 0) session.selected.splice(pos, 1);
            else session.selected.push(i);
          } else {
            session.selected = [i];
          }
          renderPractice();
        };
      });
      const sub = document.getElementById("submitAns");
      if (sub) sub.onclick = () => submitCurrent();
      const hb = document.getElementById("showHint");
      if (hb) hb.onclick = () => {
        SFX.click();
        document.getElementById("hintSlot").innerHTML =
          '<div class="hint-box">提示：' + esc(q.hint) + '</div>';
      };
    } else {
      const nq = document.getElementById("nextQ");
      if (nq) nq.onclick = () => {
        SFX.click();
        session.idx++;
        session.selected = [];
        session.revealed = false;
        renderPractice();
      };
      const fin = document.getElementById("finishRound");
      if (fin) fin.onclick = () => { SFX.done(); renderResult(); };
    }
    bindCommon();
    window.scrollTo(0, 0);
  }

  function submitCurrent() {
    const q = session.qs[session.idx];
    if (!session.selected.length) return;
    const correct = checkAnswer(q, session.selected);
    const letters = "ABCDEFGH";
    const userText = session.selected.slice().sort((a,b)=>a-b).map((i) => letters[i]).join(",");
    if (correct) {
      session.combo++;
      if (session.combo > S.bestCombo) S.bestCombo = session.combo;
      const gain = 8 + Math.min(6, session.combo);
      S.xp += gain;
      session.earnedXp += gain;
      SFX.ok();
    } else {
      session.combo = 0;
      SFX.bad();
    }
    recordOutcome(q, session.chId || (QMAP[q.id] && QMAP[q.id].ch.id), correct, userText, session.mode === "mistakes");
    session.results[session.idx] = { correct, selected: session.selected.slice() };
    session.revealed = true;
    save();
    renderPractice();
  }

  function renderResult() {
    const total = session.qs.length;
    let right = 0;
    Object.keys(session.results).forEach((k) => { if (session.results[k].correct) right++; });
    const ch = session.chId ? chById(session.chId) : null;
    app.innerHTML = header() +
      '<main class="panel result-card">' +
        '<div class="tag">' + (session.mode === "mistakes" ? "错题复习结算" : ("第" + (ch ? ch.no : "") + "章结算")) + '</div>' +
        '<div class="big">' + right + ' / ' + total + ' 正确</div>' +
        '<div class="result-grid">' +
          '<div class="cell"><div class="v">+' + session.earnedXp + '</div><div class="k">本轮 XP</div></div>' +
          '<div class="cell"><div class="v">' + Math.round((right / total) * 100) + '%</div><div class="k">本轮正确率</div></div>' +
          '<div class="cell"><div class="v">' + S.bestCombo + '</div><div class="k">历史最高连击</div></div>' +
        '</div>' +
        '<div class="actions" style="justify-content:center">' +
          (ch ? '<button class="primary" id="again">再练一轮</button><button class="ghost" id="relesson">回看学一学</button>' : '') +
          '<button class="accent" data-go="menu">返回菜单</button>' +
        '</div>' +
      '</main>';
    const again = document.getElementById("again");
    if (again) again.onclick = () => { SFX.click(); startChapterRound(ch.id); };
    const rel = document.getElementById("relesson");
    if (rel) rel.onclick = () => { SFX.click(); lesson(ch.id); };
    bindCommon();
  }

  function mistakesView() {
    const ids = Object.keys(S.mistakes);
    if (!ids.length) {
      app.innerHTML = header() +
        '<main class="panel"><div class="row"><button class="ghost" data-go="menu">← 返回</button></div>' +
        '<div class="empty">暂无错题。完成练习后，答错的题目会出现在这里。</div></main>';
      bindCommon();
      return;
    }
    const list = ids.map((id) => {
      const hit = QMAP[id];
      if (!hit) return "";
      const m = S.mistakes[id];
      return '<div class="ch-card" style="cursor:default">' +
        '<div class="num">' + esc(typeLabel(hit.q.type)) + ' · 第' + hit.ch.no + '章 · 错 ' + m.wrongCount + ' 次</div>' +
        '<div class="title" style="font-size:13px;font-weight:600">' + esc(hit.q.q) + '</div>' +
        '<div class="prog"><span>' + esc(hit.ch.title) + '</span></div></div>';
    }).join("");
    app.innerHTML = header() +
      '<main class="panel">' +
        '<div class="row"><button class="ghost" data-go="menu">← 返回</button><span class="tag rose">错题 ' + ids.length + '</span></div>' +
        '<div class="actions"><button class="primary" id="drillMistakes">开始错题复习</button></div>' +
        '<div class="grid" style="padding:12px 0">' + list + '</div>' +
      '</main>';
    document.getElementById("drillMistakes").onclick = () => { SFX.click(); startMistakeRound(); };
    bindCommon();
  }

  menu();
})();
