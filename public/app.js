(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  var PERSONAS = {
    jarvis: { name: "J.A.R.V.I.S.", p: [0, 240, 255], s: [255, 184, 0], pitch: 1.0, rate: 1.0, theme: "#050A14", ack: "At your service, sir.", online: "JARVIS online. How may I assist you, sir?" },
    ultron: { name: "U.L.T.R.O.N.", p: [255, 30, 39], s: [255, 85, 0], pitch: 0.35, rate: 0.82, theme: "#0A0203", ack: "I am listening.", online: "I am Ultron. Speak." }
  };

  var APPS = {
    whatsapp: ["com.whatsapp", "https://web.whatsapp.com"],
    youtube: ["com.google.android.youtube", "https://m.youtube.com"],
    instagram: ["com.instagram.android", "https://www.instagram.com"],
    facebook: ["com.facebook.katana", "https://m.facebook.com"],
    gmail: ["com.google.android.gm", "https://mail.google.com"],
    maps: ["com.google.android.apps.maps", "https://maps.google.com"],
    chrome: ["com.android.chrome", "https://www.google.com"],
    spotify: ["com.spotify.music", "https://open.spotify.com"],
    telegram: ["org.telegram.messenger", "https://web.telegram.org"],
    settings: ["com.android.settings", "https://www.google.com"],
    twitter: ["com.twitter.android", "https://x.com"],
    x: ["com.twitter.android", "https://x.com"],
    netflix: ["com.netflix.mediaclient", "https://www.netflix.com"],
    snapchat: ["com.snapchat.android", "https://www.snapchat.com"],
    tiktok: ["com.zhiliaoapp.musically", "https://www.tiktok.com"],
    photos: ["com.google.android.apps.photos", "https://photos.google.com"],
    "play store": ["com.android.vending", "https://play.google.com"]
  };

  var VISION = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
  var WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
  var MODEL = "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";

  var badge = $("badge"), logEl = $("log"), hintEl = $("hint"), video = $("cam");
  var persona = "jarvis", status = "STANDBY";
  var speaking = false, busy = false, mode = "off", alwaysListen = false, recRunning = false, rec = null;
  var micStream = null, analyser = null, audioCtx = null, micData = null;
  var pulse = 0, torchStream = null;
  var camOn = false, camStream = null, gr = null, lastG = "", gCount = 0, lastT = -1;

  function isNative() {
    try { return window.Capacitor?.isNativePlatform?.() === true; } catch (e) { return false; }
  }

  function getUserId() {
    var id = localStorage.getItem("jarvis_user_id");
    if (!id || !/^[a-zA-Z0-9_-]{8,64}$/.test(id)) {
      if (window.crypto && crypto.randomUUID) id = crypto.randomUUID();
      else id = "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
      localStorage.setItem("jarvis_user_id", id);
    }
    return id;
  }
  var userId = getUserId();

  function apiBase() {
    if (isNative() && /^(localhost|127\.)/.test(location.hostname)) {
      var b = localStorage.getItem("jarvis_api_base");
      if (!b) {
        b = (prompt("Enter your Netlify site URL, for example https://your-site.netlify.app") || "").trim().replace(/\/+$/, "");
        if (b) localStorage.setItem("jarvis_api_base", b);
      }
      return b;
    }
    return "";
  }

  function hint(t) { hintEl.textContent = t; }

  function addLog(who, text) {
    var d = document.createElement("div");
    d.className = who;
    d.textContent = (who === "you" ? "> " : "") + text;
    logEl.appendChild(d);
    while (logEl.children.length > 6) logEl.removeChild(logEl.firstChild);
    logEl.scrollTop = logEl.scrollHeight;
  }

  function refresh() {
    status = speaking ? "SPEAKING" : busy ? "PROCESSING" : mode === "command" ? "LISTENING" : "STANDBY";
    badge.textContent = status;
    badge.dataset.s = status;
    $("micBtn").classList.toggle("active", mode === "command");
  }

  function setPersona(id) {
    if (!PERSONAS[id]) return;
    persona = id;
    document.documentElement.dataset.persona = id;
    $("personaName").textContent = PERSONAS[id].name;
    $("btnJ").setAttribute("aria-pressed", id === "jarvis");
    $("btnU").setAttribute("aria-pressed", id === "ultron");
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", PERSONAS[id].theme);
    document.title = PERSONAS[id].name;
    localStorage.setItem("jarvis_persona", id);
  }

  /* ---------- Speech output ---------- */
  function pickVoice() {
    var vs = window.speechSynthesis ? speechSynthesis.getVoices() : [];
    var pats = [/google uk english male/i, /daniel/i, /en[-_]gb/i, /english.*united kingdom/i, /^en/i];
    for (var i = 0; i < pats.length; i++) {
      for (var j = 0; j < vs.length; j++) {
        if (pats[i].test(vs[j].name) || pats[i].test(vs[j].lang)) return vs[j];
      }
    }
    return null;
  }

  function speak(text) {
    return new Promise(function (resolve) {
      var clean = String(text).replace(/[*_`#>]/g, "").trim();
      if (!clean || !window.speechSynthesis) { resolve(); return; }
      stopRec();
      speaking = true;
      refresh();
      var finished = false;
      function done() {
        if (finished) return;
        finished = true;
        speaking = false;
        refresh();
        resolve();
      }
      var u = new SpeechSynthesisUtterance(clean);
      var P = PERSONAS[persona];
      u.pitch = P.pitch;
      u.rate = P.rate;
      u.lang = "en-GB";
      var v = pickVoice();
      if (v) u.voice = v;
      u.onboundary = function () { pulse = 1; };
      u.onend = done;
      u.onerror = done;
      setTimeout(done, Math.min(60000, 2500 + clean.length * 130));
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    });
  }

  async function respond(text) {
    addLog("ai", text);
    await speak(text);
    busy = false;
    refresh();
    resume();
  }

  /* ---------- Microphone level (Web Audio) ---------- */
  async function ensureMic() {
    if (micStream) return;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var src = audioCtx.createMediaStreamSource(micStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      micData = new Uint8Array(analyser.fftSize);
      src.connect(analyser);
    } catch (e) {
      micStream = null;
      analyser = null;
    }
  }

  function micLevel() {
    if (!analyser) return 0.12 + 0.1 * Math.abs(Math.sin(Date.now() / 250));
    analyser.getByteTimeDomainData(micData);
    var sum = 0;
    for (var i = 0; i < micData.length; i++) { var x = (micData[i] - 128) / 128; sum += x * x; }
    return Math.min(1, Math.sqrt(sum / micData.length) * 5);
  }

  /* ---------- Speech recognition / wake word ---------- */
  function startRec() {
    if (!SR) { hint("Speech recognition is not supported in this browser."); return; }
    if (recRunning || speaking || busy) return;
    rec = new SR();
    rec.lang = "en-US";
    rec.continuous = true;
    rec.interimResults = false;
    rec.onstart = function () { recRunning = true; };
    rec.onresult = onResult;
    rec.onerror = function (e) {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        alwaysListen = false;
        mode = "off";
        $("wake").checked = false;
        hint("Microphone permission was denied.");
        refresh();
      }
    };
    rec.onend = function () {
      recRunning = false;
      if ((alwaysListen || mode === "command") && !speaking && !busy) setTimeout(startRec, 300);
      refresh();
    };
    try { rec.start(); } catch (e) {}
  }

  function stopRec() {
    try { if (rec) rec.abort(); } catch (e) {}
    recRunning = false;
  }

  function resume() {
    if (alwaysListen || mode === "command") setTimeout(startRec, 250);
  }

  function onResult(e) {
    for (var i = e.resultIndex; i < e.results.length; i++) {
      if (!e.results[i].isFinal) continue;
      var text = e.results[i][0].transcript.toLowerCase().replace(/[.!?]/g, " ").replace(/\s+/g, " ").trim();
      if (!text) continue;
      var m = text.match(/\bhey[\s,]*(jarvis|ultron)\b/);
      if (m) {
        setPersona(m[1]);
        var rest = text.slice(m.index + m[0].length).replace(/^[\s,]+/, "");
        if (rest.length > 1) { mode = "off"; handleInput(rest); }
        else { mode = "command"; busy = true; respond(PERSONAS[persona].ack); }
        return;
      }
      if (mode === "command") {
        mode = "off";
        handleInput(text);
        return;
      }
    }
  }

  /* ---------- Local offline command router ---------- */
  async function setTorch(on) {
    if (!on) {
      if (torchStream) { torchStream.getTracks().forEach(function (t) { t.stop(); }); torchStream = null; }
      return true;
    }
    try {
      torchStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      var track = torchStream.getVideoTracks()[0];
      await track.applyConstraints({ advanced: [{ torch: true }] });
      return true;
    } catch (e) {
      if (torchStream) { torchStream.getTracks().forEach(function (t) { t.stop(); }); torchStream = null; }
      return false;
    }
  }

  function openApp(name) {
    var k = name.toLowerCase().replace(/^the\s+/, "").replace(/\s+app$/, "").trim();
    var a = APPS[k];
    var android = /android/i.test(navigator.userAgent);
    if (a) {
      if (android) location.href = "intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=" + a[0] + ";end";
      else window.open(a[1], "_blank");
      return true;
    }
    window.open("https://www.google.com/search?q=" + encodeURIComponent(name), "_blank");
    return false;
  }

  function parseAlarm(t) {
    t = String(t).toLowerCase();
    var m = t.match(/in\s+(\d+)\s*(second|sec|minute|min|hour|hr)/);
    if (m) {
      var n = +m[1], u = m[2].charAt(0);
      return { ms: n * (u === "s" ? 1e3 : u === "m" ? 6e4 : 36e5), label: "in " + n + " " + m[2] + (n > 1 ? "s" : "") };
    }
    m = t.match(/(?:at|for)\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?/);
    if (!m) return null;
    var h = +m[1], mi = m[2] ? +m[2] : 0, ap = m[3] ? m[3].charAt(0) : "";
    if (ap === "p" && h < 12) h += 12;
    if (ap === "a" && h === 12) h = 0;
    if (h > 23 || mi > 59) return null;
    var now = new Date(), at = new Date();
    at.setHours(h, mi, 0, 0);
    if (at <= now) at.setDate(at.getDate() + 1);
    return { ms: at - now, label: "for " + at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) };
  }

  function scheduleAlarm(spec) {
    var a = parseAlarm(spec) || parseAlarm("at " + spec);
    if (!a || a.ms <= 0 || a.ms > 864e5) return "Please give a time, for example: set alarm for 7:30 am, or set alarm in 10 minutes.";
    setTimeout(function () {
      if (navigator.vibrate) navigator.vibrate([400, 200, 400, 200, 400]);
      addLog("ai", "ALARM");
      speak("Alarm. Your time is up.");
    }, a.ms);
    return "Alarm set " + a.label + ". It will sound while this app stays open.";
  }

  async function localCommand(raw) {
    var t = raw.toLowerCase().replace(/[.!?,]/g, "").trim();
    var m;
    m = t.match(/(?:switch|change|go)\s*(?:over\s*)?(?:to\s*)?(jarvis|ultron)/) || t.match(/^(?:be|activate)\s+(jarvis|ultron)$/);
    if (m) { setPersona(m[1]); return PERSONAS[m[1]].online; }
    if (/\bwhat time is it\b|\bwhat'?s the time\b|\bwhat is the time\b|\bcurrent time\b|\btell me the time\b/.test(t)) {
      var time = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      return persona === "ultron" ? "The time is " + time + "." : "It is " + time + ", sir.";
    }
    m = t.match(/(?:turn|switch)\s+(on|off)\s+(?:the\s+)?(?:flash\s?light|torch)/) || t.match(/(?:flash\s?light|torch)\s+(on|off)/);
    if (m) {
      var ok = await setTorch(m[1] === "on");
      if (!ok) return "I could not control the flashlight on this device.";
      return "Flashlight " + m[1] + ".";
    }
    if (/\bset (?:an |the |a )?alarm\b/.test(t)) return scheduleAlarm(t);
    m = t.match(/^open\s+(.+)$/);
    if (m) {
      var found = openApp(m[1]);
      return found ? "Opening " + m[1] + "." : "I do not know that app, so I searched the web for " + m[1] + ".";
    }
    return null;
  }

  /* ---------- Native device commands (Capacitor APK only) ---------- */
  async function runDevice(c) {
    if (!c || c.action === "NONE") return;
    if (!isNative()) return;
    var bridge = window.Capacitor?.Plugins?.JarvisBridge;
    async function viaBridge(fn, arg) {
      if (bridge && typeof bridge[fn] === "function") {
        try { var r = await bridge[fn](arg); return r; } catch (e) { return null; }
      }
      hint("This action needs the native JarvisBridge plugin.");
      return null;
    }
    switch (c.action) {
      case "OPEN_APP": openApp(c.target); break;
      case "MAKE_CALL": location.href = "tel:" + encodeURIComponent(c.target); break;
      case "SEND_MESSAGE": location.href = "sms:" + encodeURIComponent(c.target) + "?body=" + encodeURIComponent(c.value || ""); break;
      case "SYSTEM_TOGGLE":
        if (/flash|torch/i.test(c.target)) await setTorch(/on/i.test(c.value));
        else await viaBridge("systemToggle", { target: c.target, value: c.value });
        break;
      case "SET_ALARM": addLog("ai", scheduleAlarm(c.value || c.target)); break;
      case "READ_NOTIFICATIONS": {
        var r = await viaBridge("readNotifications", {});
        if (r && r.text) addLog("ai", String(r.text));
        break;
      }
      case "TAP_TEXT": await viaBridge("tapText", { text: c.target }); break;
    }
  }

  /* ---------- Input pipeline ---------- */
  async function handleInput(text) {
    text = String(text).trim();
    if (!text || busy) return;
    busy = true;
    stopRec();
    addLog("you", text);
    refresh();
    try {
      var local = await localCommand(text);
      if (local) { await respond(local); return; }
      if (navigator.onLine === false) {
        await respond("I am offline. Only local commands are available: flashlight, open app, set alarm, time, and persona switch.");
        return;
      }
      var ctrl = new AbortController();
      var to = setTimeout(function () { ctrl.abort(); }, 25000);
      var res = await fetch(apiBase() + "/.netlify/functions/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: userId, message: text, persona: persona }),
        signal: ctrl.signal
      });
      clearTimeout(to);
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || "Server error");
      if (data.switchPersona) setPersona(data.switchPersona);
      if (isNative() && data.deviceCommand) await runDevice(data.deviceCommand);
      await respond(data.reply || "Understood.");
    } catch (e) {
      await respond("I could not reach the server. Please check your connection.");
    }
  }

  /* ---------- Hand gestures (MediaPipe) ---------- */
  function setCamBtn(on, label) {
    var b = $("camBtn");
    b.textContent = label || "Camera Gestures: " + (on ? "ON" : "OFF");
    b.classList.toggle("on", on);
  }

  function stopCam() {
    camOn = false;
    if (camStream) { camStream.getTracks().forEach(function (t) { t.stop(); }); camStream = null; }
    video.style.display = "none";
    video.srcObject = null;
    setCamBtn(false);
  }

  async function toggleCam() {
    if (camOn) { stopCam(); return; }
    try {
      setCamBtn(false, "Loading gestures...");
      if (!gr) {
        var v = await import(VISION);
        var fs = await v.FilesetResolver.forVisionTasks(WASM);
        try {
          gr = await v.GestureRecognizer.createFromOptions(fs, { baseOptions: { modelAssetPath: MODEL, delegate: "GPU" }, runningMode: "VIDEO", numHands: 1 });
        } catch (err) {
          gr = await v.GestureRecognizer.createFromOptions(fs, { baseOptions: { modelAssetPath: MODEL, delegate: "CPU" }, runningMode: "VIDEO", numHands: 1 });
        }
      }
      camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 320, height: 240 } });
      video.srcObject = camStream;
      await video.play();
      video.style.display = "block";
      camOn = true;
      setCamBtn(true);
      hint("Fist = ULTRON. Open palm or thumbs up = JARVIS.");
      gLoop();
    } catch (e) {
      stopCam();
      hint("Camera gestures unavailable (camera blocked or no internet for the model).");
    }
  }

  function gLoop() {
    if (!camOn) return;
    if (video.readyState >= 2 && video.currentTime !== lastT) {
      lastT = video.currentTime;
      try {
        var r = gr.recognizeForVideo(video, performance.now());
        var g = r.gestures && r.gestures[0] && r.gestures[0][0];
        var n = g && g.score > 0.6 ? g.categoryName : "";
        if (n && n === lastG) gCount++; else { lastG = n; gCount = 1; }
        if (gCount === 10 && !busy && !speaking) {
          if (n === "Closed_Fist" && persona !== "ultron") gesture("ultron");
          else if ((n === "Open_Palm" || n === "Thumb_Up") && persona !== "jarvis") gesture("jarvis");
        }
      } catch (e) {}
    }
    requestAnimationFrame(gLoop);
  }

  function gesture(id) {
    setPersona(id);
    busy = true;
    respond(PERSONAS[id].online);
  }

  /* ---------- Pulsing core canvas ---------- */
  var cv = $("core"), cx = cv.getContext("2d");
  var col = { p: PERSONAS.jarvis.p.slice(), s: PERSONAS.jarvis.s.slice() };
  var waves = [], lastWave = 0, t = 0, lvl = 0;

  function resize() {
    var r = cv.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.max(1, r.width * d);
    cv.height = Math.max(1, r.height * d);
    cx.setTransform(d, 0, 0, d, 0, 0);
  }
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", function () { setTimeout(resize, 200); });

  function rgba(c, a) { return "rgba(" + (c[0] | 0) + "," + (c[1] | 0) + "," + (c[2] | 0) + "," + a + ")"; }

  function targetLevel() {
    if (speaking) { pulse *= 0.9; return Math.min(1, 0.2 + 0.25 * Math.abs(Math.sin(t * 11)) + 0.5 * pulse * Math.random()); }
    if (status === "LISTENING") return micLevel();
    if (status === "PROCESSING") return 0.2 + 0.15 * Math.sin(t * 6);
    return 0.03;
  }

  function draw() {
    requestAnimationFrame(draw);
    t += 0.016;
    var P = PERSONAS[persona];
    for (var i = 0; i < 3; i++) {
      col.p[i] += (P.p[i] - col.p[i]) * 0.1;
      col.s[i] += (P.s[i] - col.s[i]) * 0.1;
    }
    var w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    var x = w / 2, y = h / 2 + Math.sin(t * 1.2) * h * 0.02, R = Math.min(w, h) * 0.2;
    lvl += (targetLevel() - lvl) * 0.25;
    cx.clearRect(0, 0, w, h);

    var g = cx.createRadialGradient(x, y, 0, x, y, R * (2.4 + lvl * 1.2));
    g.addColorStop(0, rgba(col.p, 0.55));
    g.addColorStop(0.35, rgba(col.p, 0.15));
    g.addColorStop(1, rgba(col.p, 0));
    cx.fillStyle = g;
    cx.fillRect(0, 0, w, h);

    for (var k = 0; k < 4; k++) {
      var rr = R * (1.3 + k * 0.32) + lvl * R * 0.18 * (k + 1);
      cx.save();
      cx.translate(x, y);
      cx.rotate(t * (k % 2 ? -0.5 : 0.4) * (1 + k * 0.2));
      cx.beginPath();
      cx.arc(0, 0, rr, 0, Math.PI * 2);
      cx.setLineDash(k % 2 ? [6, 10] : [60, 14, 6, 14]);
      cx.lineWidth = 1.5 + (k === 0 ? lvl * 2 : 0);
      cx.strokeStyle = rgba(k % 2 ? col.s : col.p, 0.75 - k * 0.12);
      cx.stroke();
      cx.restore();
    }

    if (lvl > 0.12 && t - lastWave > 0.35) { waves.push({ r: R, a: 0.7 }); lastWave = t; }
    for (var q = waves.length - 1; q >= 0; q--) {
      var wv = waves[q];
      wv.r += R * 0.03 * (1 + lvl);
      wv.a -= 0.009;
      
