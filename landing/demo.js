/*
 * OtoHUD 紹介ページの体験デモ。
 *
 * 見た目: アプリのオーバーレイ（既定のデザイン・キーの札の形「バッジ」）の DOM と値を写した物（index.html の .hud-*）。
 * 音: アプリの内蔵の音（synth.js = アプリの synth.ts をまとめた物）を、アプリと同じ決まりで呼ぶ。
 *   - 枠に入っている間だけキーを取る。Esc で止めて枠から出る。ブラウザの大事な操作は取らない
 *   - Enter・Space・Tab と、Ctrl+S などのショートカットは、内蔵の音ではチャイム（shortcut_matched。300ms の間引き・離す音なし）
 *   - ふつうのキーは key_default（80ms の間引き）、離すと key_default_up
 *   - クリックは mouse_click / mouse_click_up、ホイールは mouse_scroll_up / mouse_scroll_down（速さで大きさと高さが変わる）
 *   - ドラッグ（ボタンを押したまま動かす）は、内蔵のループ（createBuiltinDragLoop。速さで大きさが変わる。式は dragVelocityGain）。
 *     無料の公式パックにはドラッグ中の音が無いので、パックを選んでいても内蔵のループが鳴る（アプリと同じ）
 * いま選んでいる音は、枠の左上に出す。パックを選ぶと、その表紙を枠の後ろに敷く（宣伝の動画のパックの場面と同じ見え方）。
 * HUD の色は、後ろが明るいとき Dark×Sky、暗いとき（表紙を敷いたとき）Palette×Sky（index.html の .hud の色）。
 * 無料の公式パック3本は、キーの音を数本ずつ（audio/<パック>/）。パックを選ぶと、アプリと同じく離す音は鳴らない。
 * 音は、利用者がデモの枠を押してから鳴る（AudioContext は、そのときに初めて作る）。
 */
(function () {
  "use strict";

  // キーボードが無さそうな端末（触って使う画面で、細かいポインターが無い）では、体験デモの代わりに動画を見せる
  try {
    if (navigator.maxTouchPoints > 0 && window.matchMedia && !window.matchMedia("(any-pointer: fine)").matches) {
      document.documentElement.classList.add("no-keyboard");
    }
  } catch (e) { /* 判定できなければ、体験デモのまま */ }

  var stage = document.getElementById("demoStage");
  if (!stage) return;
  var hint = document.getElementById("demoHint");
  var historyEl = document.getElementById("hudHistory");
  var fxEl = document.getElementById("demoFx");
  var volumeEl = document.getElementById("demoVolume");
  var volumeOut = document.getElementById("demoVolumeOut");
  var statusEl = document.getElementById("demoStatus");
  var bgEl = document.getElementById("demoBg");
  var nowEl = document.getElementById("demoNow");
  var trailEl = document.getElementById("demoTrail");
  var chips = Array.prototype.slice.call(document.querySelectorAll("[data-sound]"));
  var mods = { ctrl: q("ctrl"), shift: q("shift"), alt: q("alt"), win: q("win") };
  var btns = { left: m("l"), middle: m("m"), right: m("r") };
  function q(n) { return document.querySelector('[data-mod="' + n + '"]'); }
  function m(n) { return document.querySelector('[data-mouse="' + n + '"]'); }

  // ── アプリの既定の値（設定の既定・useInputEvents.ts・useAsmr.ts から写した物）──
  var HISTORY_COUNT = 5;       // keyboard.historyCount
  var FADE_SECS = 3;           // keyboard.fadeSecs（離してから消え始めるまで）
  var SCROLL_MS = 100;         // mouse.scrollDurationMs
  var TRAIL_MS = 800;          // mouse.trailDurationMs
  var TRAIL_WIDTH = 3;         // mouse.trailWidth
  var TRAIL_RGB = "79,195,247"; // mouse.trailColor（#4FC3F7）
  var DRAG_THROTTLE_MS = 40;   // useAsmr.ts: 動きの間引き
  var DRAG_IDLE_STOP_MS = 140; // useAsmr.ts: 動きが止まったらループを止める
  // いま選んでいる音の見出し（名前とひとことは台帳どおり）
  var NOW = {
    builtin: { name: "内蔵の音", sub: "アプリに最初から入っている音", icon: "img/icon.webp" },
    snappy_tactile: { name: "瞬発タクタイル", sub: "乾いて歯切れのよい、手応えのクリック音", icon: "img/pack-snappy_tactile-icon.webp", cover: "img/pack-snappy_tactile-cover.webp" },
    holographic_neon: { name: "近未来ホログラム", sub: "空気を含んだ、短いデジタルの音", icon: "img/pack-holographic_neon-icon.webp", cover: "img/pack-holographic_neon-cover.webp" },
    wood_bamboo: { name: "木と竹", sub: "竹と木を軽く打つ、やわらかな音", icon: "img/pack-wood_bamboo-icon.webp", cover: "img/pack-wood_bamboo-cover.webp" }
  };
  var COOLDOWN = {             // EVENT_CLASS の seCooldownMs
    key_default: 80, key_backspace: 80, key_delete: 80, key_enter: 80, key_space: 80, key_tab: 150, key_escape: 150,
    key_default_up: 80, shortcut_matched: 300,
    mouse_click: 300, mouse_right_click: 300, mouse_middle_click: 300,
    mouse_click_up: 200, mouse_right_click_up: 200, mouse_middle_click_up: 200
  };
  // アプリの既定のショートカット（Ctrl+F もあるが、デモではブラウザの「ページの中を探す」に渡す）
  var SYSTEM_SHORTCUTS = { "ctrl+s": 1, "ctrl+z": 1, "ctrl+y": 1, "ctrl+c": 1, "ctrl+v": 1, "ctrl+a": 1 };
  var MATCHED_KEYS = { Enter: "key_enter", Space: "key_space", Tab: "key_tab" };
  var PACK_FILES = {
    key_default: ["key_default_01", "key_default_02"],
    key_enter: ["key_enter_01"], key_space: ["key_space_01"], key_tab: ["key_tab_01"],
    key_backspace: ["key_backspace_01"], shortcut_matched: ["shortcut_matched_01"],
    mouse_click: ["mouse_click_01"], mouse_scroll_up: ["mouse_scroll_up_01"], mouse_scroll_down: ["mouse_scroll_down_01"]
  };
  // デモに置いていない音は、同じパックの近い音で代える（アプリでは、それぞれ専用の音が鳴る）
  var PACK_ALIAS = { key_delete: "key_backspace", key_escape: "key_default", mouse_right_click: "mouse_click", mouse_middle_click: "mouse_click" };

  var armed = false;
  var source = "builtin";      // builtin | off | <パックの名前>
  var ctx = null;
  var master = null;
  var packs = {};              // 名前 → { 音の名前 → AudioBuffer }
  var lastPlay = {};
  var lastShortcut = { binding: "", at: -1e9 };
  var held = {};               // e.code → { el, matched }
  var lastScrollAt = -1e9;
  var scrollThrottle = -1e9;
  var scrollTimer = null;
  var pressed = { left: false, right: false };
  var dragLoop = null;         // { src, gain }
  var dragJustStarted = false;
  var dragStarted = false;
  var lastDragAt = 0;
  var lastPos = { x: 0, y: 0 };
  var dragIdleTimer = null;
  var trail = [];
  var trailRunning = false;

  function volume() { return Number(volumeEl ? volumeEl.value : 20) / 100; }

  function ensureAudio() {
    if (!ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { ctx = new AC(); } catch (e) { return null; }
      master = ctx.createGain();
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended" && ctx.resume) ctx.resume();
    return ctx;
  }

  // ── パックの音（押してから読む。頭の無音は切る＝mp3 にしたときに付く間）──
  function trimHead(buf) {
    var first = buf.length;
    for (var c = 0; c < buf.numberOfChannels; c++) {
      var d = buf.getChannelData(c);
      for (var i = 0; i < first; i++) if (Math.abs(d[i]) > 0.002) { first = i; break; }
    }
    first = Math.max(0, first - Math.round(buf.sampleRate * 0.001));
    if (first === 0 || first >= buf.length) return buf;
    var out = ctx.createBuffer(buf.numberOfChannels, buf.length - first, buf.sampleRate);
    for (var ch = 0; ch < buf.numberOfChannels; ch++) out.getChannelData(ch).set(buf.getChannelData(ch).subarray(first));
    return out;
  }
  function decode(data) {
    return new Promise(function (resolve, reject) { ctx.decodeAudioData(data, resolve, reject); });
  }
  function loadPack(name) {
    if (packs[name] || !ensureAudio()) return;
    var bank = (packs[name] = { ready: false });
    var names = [];
    Object.keys(PACK_FILES).forEach(function (k) { PACK_FILES[k].forEach(function (f) { names.push(f); }); });
    setStatus("音を読み込んでいます…");
    Promise.all(names.map(function (f) {
      return fetch("audio/" + name + "/" + f + ".mp3")
        .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); })
        .then(decode)
        .then(function (buf) { bank[f] = trimHead(buf); });
    })).then(function () {
      bank.ready = true;
      if (source === name) setStatus("");
    }, function () {
      delete packs[name];
      if (source === name) setStatus("音を読み込めませんでした。内蔵の音で鳴らします。");
    });
  }
  function packBuffer(eventKey) {
    var bank = packs[source];
    if (!bank || !bank.ready) return undefined;
    var files = PACK_FILES[eventKey] || PACK_FILES[PACK_ALIAS[eventKey]];
    if (!files) return undefined;
    return bank[files[Math.floor(Math.random() * files.length)]];
  }

  /** アプリの playEventKeySe と同じ順: 間引き → パックの音 → （離す音は、押す音がパックにあれば鳴らさない）→ 内蔵の音 */
  function play(eventKey, isRelease, velocity) {
    var now = performance.now();
    var cd = COOLDOWN[eventKey];
    if (cd != null) {
      if (now - (lastPlay[eventKey] || -1e9) < cd) return;
      lastPlay[eventKey] = now;
    }
    if (!armed || source === "off") return;
    if (!ensureAudio()) return;
    var v = velocity == null ? 1 : velocity;
    var gain = volume() * v;
    if (gain <= 0) return;
    var usingPack = source !== "builtin" && packs[source] && packs[source].ready;
    if (usingPack) {
      var buf = packBuffer(eventKey);
      if (buf) {
        var src = ctx.createBufferSource();
        src.buffer = buf;
        var g = ctx.createGain();
        g.gain.value = gain;
        src.connect(g);
        g.connect(master);
        src.start();
        return;
      }
      if (isRelease && packBuffer(eventKey.replace(/_up$/, ""))) return;
    }
    window.OtoSynth.playBuiltIn(ctx, eventKey, gain, v, master);
  }

  // ── キーの名前（アプリの Rust の normalize_key と同じ見せ方）──
  var NAMES = {
    Enter: "Enter", NumpadEnter: "Enter", Space: "Space", Tab: "Tab", Backspace: "⌫", Delete: "Del", Escape: "Esc",
    ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→"
  };
  function isModifier(e) {
    return e.key === "Control" || e.key === "Shift" || e.key === "Alt" || e.key === "Meta" || e.key === "AltGraph";
  }
  function keyName(e) {
    if (NAMES[e.code]) return NAMES[e.code];
    if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3);
    if (/^Digit[0-9]$/.test(e.code)) return e.code.slice(5);
    if (/^Numpad[0-9]$/.test(e.code)) return e.code.slice(6);
    if (e.key && e.key.length === 1) return e.key.toUpperCase();
    if (e.key && e.key !== "Unidentified" && e.key !== "Dead" && e.key.indexOf("rocess") < 0) return e.key;
    return e.code || "?";
  }
  function setMods(e) {
    setOn(mods.ctrl, e.ctrlKey);
    setOn(mods.shift, e.shiftKey);
    setOn(mods.alt, e.altKey);
    setOn(mods.win, e.metaKey);
  }
  function setOn(el, on) { if (el) el.classList.toggle("on", !!on); }

  function addBadge(prefix, name) {
    var el = document.createElement("div");
    el.className = "hud-badge hud-in";
    if (prefix) {
      var p = document.createElement("span");
      p.className = "hud-combo";
      p.textContent = prefix;
      el.appendChild(p);
    }
    var b = document.createElement("span");
    b.className = "hud-key";
    b.textContent = name;
    el.appendChild(b);
    historyEl.appendChild(el);
    while (historyEl.children.length > HISTORY_COUNT) historyEl.removeChild(historyEl.firstChild);
    return el;
  }
  function releaseBadge(el) {
    setTimeout(function () {
      el.classList.remove("hud-in");
      el.classList.add("hud-out");
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 300);
    }, FADE_SECS * 1000);
  }

  // ブラウザの大事な操作（読み直し・タブ・ページの中を探す・印刷・拡大と縮小・戻ると進む）は取らない
  function leaveToBrowser(e) {
    if (/^F\d+$/.test(e.key)) return true;
    if ((e.ctrlKey || e.metaKey) && /^(Key[RWTNLFPGHJD]|Tab|PageUp|PageDown|Equal|Minus|Digit0|NumpadAdd|NumpadSubtract|Numpad0)$/.test(e.code)) return true;
    if (e.altKey && /^(ArrowLeft|ArrowRight|Home|KeyD|F4)$/.test(e.code)) return true;
    return false;
  }

  function onKeyDown(e) {
    if (!armed) {
      // キーボードだけで来た人は、枠に合わせて Enter か Space で始められる
      if (e.code === "Enter" || e.code === "Space") { e.preventDefault(); arm(); }
      return;
    }
    if (leaveToBrowser(e)) return;
    if (e.code === "Escape") {
      // Esc で止めて、枠から出る（キーボードだけの人の出口。この後の Tab は、ふつうに次の所へ進む）
      e.preventDefault();
      pause();
      stage.blur();
      return;
    }
    e.preventDefault();
    setMods(e);
    if (e.repeat || isModifier(e) || held[e.code]) return;
    var name = keyName(e);
    var prefix = (e.ctrlKey ? "Ctrl+" : "") + (e.shiftKey ? "Shift+" : "") + (e.altKey ? "Alt+" : "") + (e.metaKey ? "Win+" : "");
    var binding = prefix + name;
    var el = addBadge(prefix, name);
    var matchedKey = prefix ? null : MATCHED_KEYS[name];
    var matched = !!matchedKey || !!SYSTEM_SHORTCUTS[binding.toLowerCase()];
    held[e.code] = { el: el, matched: matched };
    hideHint();
    if (matched) {
      // アプリの「ショートカット一致」の道: 同じ組み合わせの 80ms 以内の繰り返しは捨てる。パックに音があればそれ、無ければチャイム
      var now = performance.now();
      var repeat = lastShortcut.binding === binding && now - lastShortcut.at < 80;
      lastShortcut = { binding: binding, at: now };
      if (repeat) return;
      if (matchedKey && packBuffer(matchedKey)) play(matchedKey, false);
      else play("shortcut_matched", false);
    } else {
      var k = name === "⌫" ? "key_backspace" : name === "Del" ? "key_delete" : name === "Esc" ? "key_escape" : "key_default";
      play(prefix ? "key_default" : k, false);
    }
  }
  function onKeyUp(e) {
    setMods(e);
    var h = held[e.code];
    if (!h) return;
    delete held[e.code];
    releaseBadge(h.el);
    if (!h.matched) play("key_default_up", true);
  }

  // ── いま選んでいる音（左上の見出しと、後ろの表紙）──
  function showNow() {
    var n = NOW[source] || NOW.builtin;
    if (nowEl) {
      nowEl.classList.remove("show");
      void nowEl.offsetWidth; // 入れ替えのたびに、ふわっと出し直す
      nowEl.querySelector("img").src = n.icon;
      nowEl.querySelector(".t").textContent = n.name;
      nowEl.querySelector(".s").textContent = n.sub;
      nowEl.classList.add("show");
    }
    stage.classList.toggle("dark", !!n.cover);
    if (!bgEl) return;
    // 前の層を消して、新しい層を上に重ねる（表紙が無い音は、枠の元の明るい地に戻る）
    Array.prototype.forEach.call(bgEl.children, function (old) {
      old.classList.remove("show");
      setTimeout(function () { if (old.parentNode) old.parentNode.removeChild(old); }, 450);
    });
    if (n.cover) {
      var layer = document.createElement("div");
      layer.className = "demo-cover";
      layer.style.backgroundImage = 'url("' + n.cover + '")';
      bgEl.appendChild(layer);
      void layer.offsetWidth;
      layer.classList.add("show");
    }
  }

  // ── ドラッグ中の音（アプリの useAsmr.ts の updateBuiltinDragLoop・stopDragLoop と同じ作り）──
  function updateDragLoop(targetGain) {
    if (!armed || source === "off" || !ensureAudio()) return;
    if (dragLoop) {
      dragLoop.gain.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.03);
    } else {
      dragLoop = window.OtoSynth.createBuiltinDragLoop(ctx, targetGain, master);
    }
  }
  function stopDragLoop() {
    clearTimeout(dragIdleTimer);
    dragIdleTimer = null;
    var loop = dragLoop;
    if (!loop) return;
    dragLoop = null;
    loop.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
    setTimeout(function () { try { loop.src.stop(); } catch (e) { /* もう止まっている */ } }, 300);
  }
  function onMouseMove(e) {
    var prev = lastPos;
    lastPos = { x: e.clientX, y: e.clientY };
    if (!armed) return;
    var r = stage.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
      trail.push({ x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now() });
      if (!trailRunning) { trailRunning = true; requestAnimationFrame(drawTrail); }
    }
    if (!pressed.left && !pressed.right) return;
    var now = performance.now();
    // アプリと同じ: ボタンを押してから最初に動いたときがドラッグの始まり。その1回目は速さを出さない
    if (!dragStarted) { dragStarted = true; dragJustStarted = true; }
    if (dragJustStarted) { dragJustStarted = false; lastDragAt = now; return; }
    var elapsed = now - lastDragAt;
    if (elapsed < DRAG_THROTTLE_MS) return;
    lastDragAt = now;
    var dx = lastPos.x - prev.x, dy = lastPos.y - prev.y;
    var velocity = window.OtoSynth.dragVelocityGain(Math.sqrt(dx * dx + dy * dy) / elapsed);
    hideHint();
    updateDragLoop(volume() * velocity);
    clearTimeout(dragIdleTimer);
    dragIdleTimer = setTimeout(stopDragLoop, DRAG_IDLE_STOP_MS);
  }

  // ── マウスの跡（アプリの TrailCanvas と同じ: 線・800ms で消える）──
  function drawTrail() {
    var c = trailEl && trailEl.getContext ? trailEl.getContext("2d") : null;
    if (!c) { trailRunning = false; trail = []; return; }
    var dpr = window.devicePixelRatio || 1;
    var w = Math.round(stage.clientWidth * dpr), h = Math.round(stage.clientHeight * dpr);
    if (trailEl.width !== w || trailEl.height !== h) { trailEl.width = w; trailEl.height = h; }
    var now = performance.now();
    trail = trail.filter(function (p) { return now - p.t < TRAIL_MS; });
    c.clearRect(0, 0, w, h);
    if (!trail.length) { trailRunning = false; return; }
    c.lineWidth = TRAIL_WIDTH * dpr;
    c.lineCap = "round";
    for (var i = 1; i < trail.length; i++) {
      var a = trail[i - 1], b = trail[i];
      c.strokeStyle = "rgba(" + TRAIL_RGB + "," + Math.max(0, 1 - (now - b.t) / TRAIL_MS).toFixed(3) + ")";
      c.beginPath();
      c.moveTo(a.x * dpr, a.y * dpr);
      c.lineTo(b.x * dpr, b.y * dpr);
      c.stroke();
    }
    requestAnimationFrame(drawTrail);
  }

  // ── マウス ──
  var BTN = ["left", "middle", "right"];
  var CLICK_KEY = { left: "mouse_click", middle: "mouse_middle_click", right: "mouse_right_click" };
  var CLICK_COLOR = { left: "#4FC3F7", middle: "#A5D6A7", right: "#FF7043" };
  function ripple(e, color) {
    var r = stage.getBoundingClientRect();
    var el = document.createElement("div");
    el.className = "hud-ripple";
    el.style.left = e.clientX - r.left + "px";
    el.style.top = e.clientY - r.top + "px";
    el.style.borderColor = color;
    el.style.boxShadow = "0 0 10px " + color + "88";
    fxEl.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 650);
  }
  function onMouseDown(e) {
    if (e.target.closest && e.target.closest("[data-demo-ui]")) return;
    var first = !armed;
    arm();
    stage.focus({ preventScroll: true });
    if (first) return; // 1回目の押しは「始める」だけ
    var b = BTN[e.button];
    if (!b) return;
    e.preventDefault();
    setOn(btns[b], true);
    if (b === "left" || b === "right") { pressed[b] = true; dragStarted = false; }
    ripple(e, CLICK_COLOR[b]);
    hideHint();
    play(CLICK_KEY[b], false);
  }
  function onMouseUp(e) {
    var b = BTN[e.button];
    if (!b || !btns[b] || !btns[b].classList.contains("on")) return;
    setOn(btns[b], false);
    if (b === "left" || b === "right") pressed[b] = false;
    if (!pressed.left && !pressed.right) { stopDragLoop(); dragStarted = false; }
    play(CLICK_KEY[b] + "_up", true);
  }
  function onWheel(e) {
    if (!armed || document.activeElement !== stage) return;
    if (e.deltaY === 0 && e.deltaX === 0) return;
    if (e.ctrlKey || e.metaKey) return; // ブラウザの拡大・縮小は取らない
    e.preventDefault();
    // ブラウザの deltaY は下が正。アプリ（Windows）は上が正なので、向きを合わせる
    var up = e.deltaY < 0;
    var mid = btns.middle;
    mid.textContent = up ? "▲" : "▼";
    mid.classList.remove("up", "down");
    mid.classList.add(up ? "up" : "down");
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(function () { mid.classList.remove("up", "down"); mid.textContent = "M"; }, SCROLL_MS);
    var now = performance.now();
    if (now - scrollThrottle < 30) return;
    scrollThrottle = now;
    var elapsed = now - lastScrollAt;
    lastScrollAt = now;
    var velocity = Math.min(1, Math.max(0.4, 100 / Math.max(elapsed, 50)));
    hideHint();
    play(up ? "mouse_scroll_up" : "mouse_scroll_down", false, velocity);
  }

  // ── 始める・止める ──
  function arm() {
    if (armed) return;
    armed = true;
    stage.classList.add("armed");
    ensureAudio();
    if (source !== "builtin" && source !== "off") loadPack(source);
    if (hint) hint.textContent = "キーを打ってみてください。クリック・ドラッグ・ホイールにも反応します。Esc で止まります。";
  }
  function pause() {
    if (!armed) return;
    armed = false;
    stage.classList.remove("armed");
    Object.keys(held).forEach(function (c) { releaseBadge(held[c].el); delete held[c]; });
    setOn(mods.ctrl, false); setOn(mods.shift, false); setOn(mods.alt, false); setOn(mods.win, false);
    BTN.forEach(function (b) { setOn(btns[b], false); });
    pressed.left = pressed.right = false;
    dragStarted = false;
    stopDragLoop();
    if (hint) { hint.textContent = "ここを押すと、もう一度始まります"; hint.hidden = false; }
  }
  function hideHint() { if (hint) hint.hidden = true; }
  function setStatus(t) { if (statusEl) statusEl.textContent = t; }

  stage.addEventListener("mousedown", onMouseDown);
  window.addEventListener("mouseup", onMouseUp);
  window.addEventListener("mousemove", onMouseMove);
  stage.addEventListener("contextmenu", function (e) { if (armed) e.preventDefault(); });
  stage.addEventListener("wheel", onWheel, { passive: false });
  stage.addEventListener("keydown", onKeyDown);
  stage.addEventListener("keyup", onKeyUp);
  stage.addEventListener("blur", pause);

  chips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      source = chip.getAttribute("data-sound");
      chips.forEach(function (c) { c.classList.toggle("active", c === chip); c.setAttribute("aria-pressed", c === chip ? "true" : "false"); });
      setStatus("");
      if (source === "off") stopDragLoop();
      showNow();
      arm();
      if (source !== "builtin" && source !== "off") loadPack(source);
      stage.focus({ preventScroll: true });
    });
  });
  showNow();
  if (volumeEl) {
    var showVolume = function () {
      if (volumeOut) volumeOut.textContent = volumeEl.value + "%";
      volumeEl.style.setProperty("--range-percent", volumeEl.value + "%");
    };
    volumeEl.addEventListener("input", showVolume);
    volumeEl.addEventListener("change", function () { if (armed) stage.focus({ preventScroll: true }); });
    showVolume();
  }

  // ── 動画: ブラウザの標準のコントロールで再生する。再生を始めたら、ほかの動画を止める（勝手には鳴らさない）──
  var videos = Array.prototype.slice.call(document.querySelectorAll("video"));
  videos.forEach(function (video) {
    video.addEventListener("play", function () {
      videos.forEach(function (v) { if (v !== video) v.pause(); });
    });
  });
})();
