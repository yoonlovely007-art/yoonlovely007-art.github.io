/*
 * 관리자 편집 화면
 * - 처음 설정: GitHub 토큰 + 새 비밀번호 → 토큰을 비밀번호로 암호화(PBKDF2 + AES-GCM)해서
 *   js/admin-config.js 에 저장합니다. 비밀번호 자체는 어디에도 저장되지 않습니다.
 * - 로그인: 비밀번호 → 이 브라우저 안에서 토큰 잠금 해제 → GitHub API로 직접 읽고 저장.
 */
(function () {
  "use strict";

  var API = "https://api.github.com";
  var DATA_PATH = "data.js";
  var CONFIG_PATH = "js/admin-config.js";
  var KDF_ITER = 600000;              // 비밀번호 대입을 느리게 만드는 반복 횟수
  var SESSION_MS = 12 * 3600 * 1000;  // 한 번 로그인하면 12시간 유지
  var MAX_SIDE = 2400;
  var MAX_BYTES = 1.5 * 1024 * 1024;
  var PROFILE_KEYS = ["name", "intro", "about", "education", "tools", "experience", "email", "link"];
  var LS = { token: "pf_token", exp: "pf_exp", owner: "pf_owner", repo: "pf_repo" };

  var $ = function (id) { return document.getElementById(id); };
  var lock = window.PF_LOCK || null;
  var cfg = { token: "", owner: "", repo: "", branch: "main" };
  var state = null;
  var dirty = false;
  var saving = false;

  /* ---------------- 공통 ---------------- */
  function show(view) {
    ["login-view", "edit-view", "loading-view"].forEach(function (v) { $(v).hidden = v !== view; });
    $("logout").hidden = view !== "edit-view";
  }
  var toastTimer;
  function toast(msg, isError, stay) {
    var t = $("toast");
    t.textContent = msg; t.className = "toast" + (isError ? " error" : ""); t.hidden = false;
    clearTimeout(toastTimer);
    if (!stay) toastTimer = setTimeout(function () { t.hidden = true; }, isError ? 7000 : 3500);
  }
  function markDirty() { dirty = true; }
  window.addEventListener("beforeunload", function (e) {
    if (dirty || saving) { e.preventDefault(); e.returnValue = ""; }
  });

  function gh(path, opts, token) {
    opts = opts || {};
    var headers = {
      Accept: "application/vnd.github+json",
      Authorization: "Bearer " + (token || cfg.token),
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (opts.body) headers["Content-Type"] = "application/json";
    return fetch(API + path, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: "no-store",
    }).then(function (res) {
      if (res.ok) return res.status === 204 ? null : res.json();
      return res.json().catch(function () { return {}; }).then(function (j) {
        var err = new Error(j.message || "HTTP " + res.status);
        err.status = res.status;
        throw err;
      });
    });
  }
  function explain(err) {
    if (err.status === 401) return "GitHub 토큰이 올바르지 않거나 만료되었어요. ‘처음 설정 · 비밀번호 바꾸기’에서 새 토큰을 넣어 주세요.";
    if (err.status === 403) return "이 토큰으로는 저장소를 수정할 수 없어요. 토큰 권한이 Contents: Read and write 인지 확인해 주세요.";
    if (err.status === 404) return "저장소를 찾을 수 없어요. 아이디·저장소 이름과, 토큰에 이 저장소를 선택했는지 확인해 주세요.";
    if (err.status === 409 || err.status === 422) return "저장 중 충돌이 났어요. 잠시 후 다시 저장해 주세요.";
    if (err && err.fileName) return "이 파일을 읽을 수 없어요: " + err.fileName + "\n파일을 ✕로 빼고, 바탕화면 등에 복사한 뒤 다시 골라 주세요.";
    if (err instanceof TypeError) return "인터넷 연결을 확인해 주세요.";
    return "문제가 생겼어요: " + ((err && err.message) || "알 수 없는 오류");
  }

  var enc = new TextEncoder(), dec = new TextDecoder();
  function bytesToB64(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64ToBytes(b64) {
    var bin = atob(b64.replace(/\s/g, ""));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  function blobToB64(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(",")[1]); };
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }
  function uid() { return "w-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  // 고른 파일을 그 자리에서 메모리로 읽어 둡니다. (나중에 원본이 옮겨지거나 바뀌어도 저장이 막히지 않게)
  function grabFiles(list, accept) {
    var files = [].filter.call(list, accept), bad = [];
    return Promise.all(files.map(function (f) {
      return f.arrayBuffer().then(function (buf) {
        return new File([buf], f.name, { type: f.type, lastModified: f.lastModified });
      }, function () { bad.push(f.name); return null; });
    })).then(function (got) {
      if (bad.length) toast("이 파일을 읽을 수 없어요: " + bad.join(", ") + "\n파일을 바탕화면 등에 복사한 뒤 다시 골라 주세요.", true);
      return got.filter(Boolean);
    });
  }
  function isLink(v) { return /^https?:\/\//i.test(String(v).trim()); }
  var MAX_VIDEO = 50 * 1024 * 1024;   // 영상 파일 한 개 최대 크기

  /* ---------------- 비밀번호 잠금 (암호화) ---------------- */
  function deriveKey(password, salt, iter) {
    return crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]).then(function (base) {
      return crypto.subtle.deriveKey({ name: "PBKDF2", salt: salt, iterations: iter, hash: "SHA-256" },
        base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    });
  }
  function makeLock(token, password, owner, repo) {
    var salt = crypto.getRandomValues(new Uint8Array(16));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return deriveKey(password, salt, KDF_ITER).then(function (key) {
      return crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, enc.encode(token));
    }).then(function (ct) {
      return { v: 1, iter: KDF_ITER, salt: bytesToB64(salt), iv: bytesToB64(iv), data: bytesToB64(new Uint8Array(ct)), owner: owner, repo: repo };
    });
  }
  function openLock(l, password) {
    return deriveKey(password, b64ToBytes(l.salt), l.iter).then(function (key) {
      return crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(l.iv) }, key, b64ToBytes(l.data));
    }).then(function (pt) { return dec.decode(pt); });
  }

  /* ---------------- 로그인 ---------------- */
  function detectRepo() {
    var host = location.hostname, m = host.match(/^([^.]+)\.github\.io$/i);
    if (!m) return null;
    var segs = location.pathname.split("/").filter(Boolean);
    if (segs.length && /\.html?$/i.test(segs[segs.length - 1])) segs.pop();
    return { owner: m[1], repo: segs.length ? segs[0] : host.toLowerCase() };
  }

  function startLogin(msg, setupMsg) {
    var d = detectRepo();
    $("owner").value = (lock && lock.owner) || (d && d.owner) || localStorage.getItem(LS.owner) || "";
    $("repo").value = (lock && lock.repo) || (d && d.repo) || localStorage.getItem(LS.repo) || "";
    $("repo-fields").hidden = !!d;
    ["password", "token", "new-password", "new-password2"].forEach(function (id) { $(id).value = ""; });
    $("password-form").hidden = !lock;
    if (!lock) {
      $("login-help").textContent = "아직 비밀번호가 설정되지 않았어요. 아래에서 처음 설정을 해 주세요.";
      $("setup-summary").textContent = "처음 설정";
    } else {
      $("login-help").textContent = "";
    }
    $("setup-details").open = !lock || !!setupMsg;
    $("login-error").textContent = msg || "";
    $("setup-error").textContent = setupMsg || "";
    show("login-view");
    (lock ? $("password") : $("token")).focus();
  }

  function remember() {
    localStorage.setItem(LS.token, cfg.token);
    localStorage.setItem(LS.exp, String(Date.now() + SESSION_MS));
    localStorage.setItem(LS.owner, cfg.owner);
    localStorage.setItem(LS.repo, cfg.repo);
  }
  function forget() {
    localStorage.removeItem(LS.token);
    localStorage.removeItem(LS.exp);
    cfg.token = "";
  }

  // 비밀번호로 들어가기
  $("password-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var pw = $("password").value;
    $("password-btn").disabled = true; $("password-btn").textContent = "확인 중…";
    $("login-error").textContent = "";
    openLock(lock, pw).then(function (token) {
      cfg.token = token; cfg.owner = lock.owner; cfg.repo = lock.repo;
      return connect().then(remember).catch(function (err) {
        forget();
        startLogin("", explain(err));
      });
    }, function () {
      startLogin("비밀번호가 맞지 않아요.");
    }).finally(function () { $("password-btn").disabled = false; $("password-btn").textContent = "들어가기"; });
  });

  // 처음 설정 · 비밀번호 바꾸기: 토큰 확인 → 암호화 → admin-config.js 저장 → 바로 편집 화면
  $("setup-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var token = $("token").value.trim(), pw = $("new-password").value, pw2 = $("new-password2").value;
    var owner = $("owner").value.trim(), repo = $("repo").value.trim();
    var fail = function (m) { $("setup-error").textContent = m; };
    if (pw !== pw2) return fail("새 비밀번호 두 칸이 서로 달라요.");
    if (pw.length < 4) return fail("비밀번호를 4자 이상으로 정해 주세요.");
    if (!owner || !repo) { $("repo-fields").hidden = false; return fail("GitHub 아이디와 저장소 이름을 넣어 주세요."); }
    $("setup-btn").disabled = true; $("setup-btn").textContent = "설정 중…";
    fail("");
    var repoPath = "/repos/" + owner + "/" + repo, branch;
    gh(repoPath, null, token).then(function (r) {
      if (r.permissions && !r.permissions.push) { var err = new Error("no push"); err.status = 403; throw err; }
      branch = r.default_branch || "main";
      return makeLock(token, pw, owner, repo);
    }).then(function (newLock) {
      var text = "// 관리자 로그인 설정 — 관리자 화면의 '처음 설정'에서 자동으로 만들어집니다. 직접 고치지 마세요.\n" +
        "// (GitHub 토큰을 비밀번호로 암호화한 값만 들어가며, 비밀번호 자체는 어디에도 저장되지 않습니다.)\n" +
        "window.PF_LOCK = " + JSON.stringify(newLock, null, 2) + ";\n";
      return gh(repoPath + "/contents/" + CONFIG_PATH + "?ref=" + encodeURIComponent(branch), null, token)
        .then(function (f) { return f.sha; }, function (err) { if (err.status === 404) return null; throw err; })
        .then(function (sha) {
          var body = { message: "관리자 비밀번호 설정", content: bytesToB64(enc.encode(text)), branch: branch };
          if (sha) body.sha = sha;
          return gh(repoPath + "/contents/" + CONFIG_PATH, { method: "PUT", body: body }, token);
        }).then(function () { lock = newLock; });
    }).then(function () {
      cfg.token = token; cfg.owner = owner; cfg.repo = repo;
      return connect().then(remember);
    }).then(function () {
      toast("설정했어요! 다음부터는 비밀번호만 넣으면 됩니다. (사이트 반영까지 1~2분)");
    }).catch(function (err) {
      startLogin("", explain(err));
    }).finally(function () { $("setup-btn").disabled = false; $("setup-btn").textContent = "설정하고 들어가기"; });
  });

  $("logout").addEventListener("click", function (e) {
    e.preventDefault();
    if (dirty && !confirm("저장하지 않은 변경 내용이 있어요. 그래도 로그아웃할까요?")) return;
    forget();
    dirty = false;
    startLogin("로그아웃했어요.");
  });

  function connect() {
    show("loading-view");
    var repoPath = "/repos/" + cfg.owner + "/" + cfg.repo;
    return gh(repoPath).then(function (repo) {
      if (repo.permissions && !repo.permissions.push) {
        var err = new Error("no push"); err.status = 403; throw err;
      }
      cfg.branch = repo.default_branch || "main";
      return gh(repoPath + "/contents/" + DATA_PATH + "?ref=" + encodeURIComponent(cfg.branch));
    }).then(function (file) {
      state = parseData(dec.decode(b64ToBytes(file.content)));
      dirty = false;
      renderAll();
      show("edit-view");
    });
  }

  function parseData(text) {
    var start = text.indexOf("{"), end = text.lastIndexOf("}");
    if (text.slice(0, start).indexOf("window.PORTFOLIO") < 0) throw new Error("data.js 형식을 읽을 수 없어요");
    var d = JSON.parse(text.slice(start, end + 1));
    var s = { portrait: { path: d.portrait || "", url: d.portrait || "" }, works: [] };
    PROFILE_KEYS.forEach(function (k) { s[k] = d[k] || ""; });
    s.works = (d.works || []).map(function (w) {
      return {
        id: w.id || uid(),
        title: w.title || "", category: w.category || "Illustration",
        role: w.role || "", tools: w.tools || "", description: w.description || "",
        // 주소(http…)는 링크 칸으로, 그 외(사이트에 올린 파일 경로)는 영상 파일 목록으로
        videos: (w.videos || []).filter(isLink).join("\n"),
        videoFiles: (w.videos || []).filter(function (v) { return !isLink(v); }).map(function (p) { return { path: p, url: p }; }),
        links: (w.links || []).map(function (l) { return { label: l.label || "", url: l.url || "" }; }),
        images: (w.images || []).map(function (p) { return { path: p, url: p }; }),
      };
    });
    return s;
  }

  /* ---------------- 화면 그리기 ---------------- */
  function renderAll() {
    document.querySelectorAll("[data-p]").forEach(function (inp) {
      inp.value = state[inp.getAttribute("data-p")] || "";
    });
    $("portrait-preview").src = state.portrait.url || "";
    renderWorks();
  }

  document.querySelectorAll("[data-p]").forEach(function (inp) {
    inp.addEventListener("input", function () { state[inp.getAttribute("data-p")] = inp.value; markDirty(); });
  });
  $("portrait-file").addEventListener("change", function (e) {
    grabFiles(e.target.files, function (f) { return /^image\//.test(f.type); }).then(function (files) {
      e.target.value = "";
      var f = files[0];
      if (!f) return;
      state.portrait = { path: "", url: URL.createObjectURL(f), file: f };
      $("portrait-preview").src = state.portrait.url;
      markDirty();
    });
  });

  function renderWorks() {
    var box = $("works");
    box.innerHTML = "";
    $("edit-count").textContent = String(state.works.length).padStart(2, "0") + " works";
    state.works.forEach(function (w, i) { box.appendChild(workCard(w, i)); });
  }

  function workCard(w, i) {
    var node = $("work-tpl").content.firstElementChild.cloneNode(true);
    var total = state.works.length;
    var heading = function () { return String(i + 1).padStart(2, "0") + "  " + (w.title || "새 작품"); };
    node.querySelector(".work-no").textContent = heading();

    node.querySelectorAll("[data-f]").forEach(function (inp) {
      var key = inp.getAttribute("data-f");
      inp.value = w[key] || "";
      inp.addEventListener("input", function () {
        w[key] = inp.value; markDirty();
        if (key === "title") node.querySelector(".work-no").textContent = heading();
      });
    });

    var up = node.querySelector('[data-act="up"]'), down = node.querySelector('[data-act="down"]');
    up.disabled = i === 0; down.disabled = i === total - 1;
    up.addEventListener("click", function () { move(state.works, i, i - 1); renderWorks(); markDirty(); focusWork(i - 1); });
    down.addEventListener("click", function () { move(state.works, i, i + 1); renderWorks(); markDirty(); focusWork(i + 1); });
    node.querySelector('[data-act="delete"]').addEventListener("click", function () {
      if (!confirm("‘" + (w.title || "새 작품") + "’ 작품을 목록에서 지울까요?\n(‘변경 내용 저장’을 눌러야 사이트에 반영돼요)")) return;
      state.works.splice(i, 1); renderWorks(); markDirty();
    });

    var thumbs = node.querySelector(".thumbs");
    w.images.forEach(function (img, k) {
      var t = document.createElement("div"); t.className = "thumb";
      var im = document.createElement("img"); im.src = img.url; im.alt = ""; im.loading = "lazy";
      t.appendChild(im);
      if (k === 0) t.insertAdjacentHTML("beforeend", '<span class="badge">대표</span>');
      if (img.file) t.insertAdjacentHTML("beforeend", '<span class="badge new">새 이미지</span>');
      var tools = document.createElement("div"); tools.className = "tools";
      [["←", "앞으로", k === 0, function () { move(w.images, k, k - 1); }],
       ["✕", "이미지 삭제", false, function () { w.images.splice(k, 1); }],
       ["→", "뒤로", k === w.images.length - 1, function () { move(w.images, k, k + 1); }]
      ].forEach(function (b) {
        var btn = document.createElement("button");
        btn.type = "button"; btn.textContent = b[0]; btn.title = b[1]; btn.setAttribute("aria-label", b[1]); btn.disabled = b[2];
        btn.addEventListener("click", function () { b[3](); markDirty(); renderWorks(); focusWork(i); });
        tools.appendChild(btn);
      });
      t.appendChild(tools);
      thumbs.appendChild(t);
    });
    node.querySelector(".img-file").addEventListener("change", function (e) {
      var list = e.target.files;
      grabFiles(list, function (f) { return /^image\//.test(f.type); }).then(function (files) {
        e.target.value = "";
        files.forEach(function (f) { w.images.push({ path: "", url: URL.createObjectURL(f), file: f }); });
        if (files.length) { markDirty(); renderWorks(); focusWork(i); }
      });
    });

    // 영상 파일
    var vids = node.querySelector(".vids");
    w.videoFiles.forEach(function (v, k) {
      var row = document.createElement("div"); row.className = "vid-row";
      var pv = document.createElement("video"); pv.src = v.url; pv.muted = true; pv.preload = "metadata"; pv.playsInline = true;
      var name = document.createElement("span"); name.className = "name" + (v.file ? " new" : "");
      name.textContent = v.file ? v.file.name + " (새 영상, " + (v.file.size / 1048576).toFixed(1) + "MB)" : v.path.split("/").pop();
      var x = document.createElement("button"); x.type = "button"; x.className = "icon-btn"; x.textContent = "✕"; x.setAttribute("aria-label", "영상 삭제");
      x.addEventListener("click", function () { w.videoFiles.splice(k, 1); markDirty(); renderWorks(); focusWork(i); });
      row.appendChild(pv); row.appendChild(name); row.appendChild(x);
      vids.appendChild(row);
    });
    node.querySelector(".vid-file").addEventListener("change", function (e) {
      var tooBig = [];
      grabFiles(e.target.files, function (f) {
        if (f.size > MAX_VIDEO) { tooBig.push(f.name); return false; }
        return true;
      }).then(function (files) {
        e.target.value = "";
        files.forEach(function (f) { w.videoFiles.push({ path: "", url: URL.createObjectURL(f), file: f, video: true }); });
        if (tooBig.length) toast("50MB가 넘는 영상은 올릴 수 없어요: " + tooBig.join(", ") + "\n긴 영상은 유튜브에 올리고 링크로 넣어 주세요.", true);
        if (files.length) { markDirty(); renderWorks(); focusWork(i); }
      });
    });

    var links = node.querySelector(".links");
    w.links.forEach(function (l, k) {
      var row = document.createElement("div"); row.className = "link-row";
      var a = document.createElement("input"); a.placeholder = "이름 (예: itch.io)"; a.value = l.label;
      var b = document.createElement("input"); b.placeholder = "https://"; b.type = "url"; b.value = l.url;
      var x = document.createElement("button"); x.type = "button"; x.className = "icon-btn"; x.textContent = "✕"; x.setAttribute("aria-label", "링크 삭제");
      a.addEventListener("input", function () { l.label = a.value; markDirty(); });
      b.addEventListener("input", function () { l.url = b.value; markDirty(); });
      x.addEventListener("click", function () { w.links.splice(k, 1); markDirty(); renderWorks(); focusWork(i); });
      row.appendChild(a); row.appendChild(b); row.appendChild(x);
      links.appendChild(row);
    });
    node.querySelector('[data-act="add-link"]').addEventListener("click", function () {
      w.links.push({ label: "", url: "" }); markDirty(); renderWorks(); focusWork(i, ".link-row:last-child input");
    });

    return node;
  }

  function move(arr, from, to) {
    if (to < 0 || to >= arr.length) return;
    arr.splice(to, 0, arr.splice(from, 1)[0]);
  }
  function focusWork(i, sel) {
    var card = $("works").children[i];
    if (!card) return;
    var target = sel ? card.querySelector(sel) : null;
    if (target) target.focus();
    else if (card.getBoundingClientRect().top < 0 || card.getBoundingClientRect().top > innerHeight) card.scrollIntoView({ block: "start" });
  }

  function addWork(atTop) {
    var w = { id: uid(), title: "", category: "Illustration", role: "", tools: "", description: "", videos: "", videoFiles: [], links: [], images: [] };
    if (atTop) state.works.unshift(w); else state.works.push(w);
    markDirty(); renderWorks();
    var card = $("works").children[atTop ? 0 : state.works.length - 1];
    card.scrollIntoView({ block: "center" });
    card.querySelector('[data-f="title"]').focus({ preventScroll: true });
  }
  $("add-work-top").addEventListener("click", function () { addWork(true); });
  $("add-work-bottom").addEventListener("click", function () { addWork(false); });

  /* ---------------- 이미지 준비 (너무 크면 줄이기) ---------------- */
  function extOf(type, name) {
    var map = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" };
    return map[type] || (name.split(".").pop() || "png").toLowerCase();
  }
  function prepareImage(file) {
    var keep = { blob: file, ext: extOf(file.type, file.name) };
    if (/gif|svg/.test(file.type) || !window.createImageBitmap) return Promise.resolve(keep);
    return createImageBitmap(file).then(function (bmp) {
      var scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      if (scale === 1 && file.size <= MAX_BYTES) { if (bmp.close) bmp.close(); return keep; }
      var c = document.createElement("canvas");
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      var ctx = c.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      return new Promise(function (resolve) {
        c.toBlob(function (b) {
          if (b && b.type === "image/webp" && b.size < file.size * 1.1) resolve({ blob: b, ext: "webp" });
          else resolve(keep);
        }, "image/webp", 0.92);
      });
    }).catch(function () { return keep; });
  }

  /* ---------------- 저장 ---------------- */
  function buildData() {
    var d = {};
    PROFILE_KEYS.forEach(function (k) { d[k] = state[k]; });
    d.portrait = state.portrait.path;
    d.works = state.works.map(function (w) {
      return {
        id: w.id, title: w.title, category: w.category,
        images: w.images.map(function (im) { return im.path; }),
        videos: w.videoFiles.map(function (v) { return v.path; })
          .concat(w.videos.split("\n").map(function (s) { return s.trim(); }).filter(Boolean)),
        links: w.links.filter(function (l) { return l.url.trim(); }).map(function (l) { return { label: l.label.trim(), url: l.url.trim() }; }),
        role: w.role, tools: w.tools, description: w.description,
      };
    });
    return "// 이 파일은 사이트의 '관리자 로그인' 화면에서 저장할 때 자동으로 만들어집니다. 직접 고치지 않아도 됩니다.\n" +
      "window.PORTFOLIO = " + JSON.stringify(d, null, 2) + "\n;\n";
  }

  function save() {
    if (saving) return;
    var noImg = state.works.filter(function (w) { return !w.images.length; });
    if (noImg.length) {
      toast("이미지가 없는 작품이 있어요: " + noImg.map(function (w) { return w.title || "새 작품"; }).join(", ") + "\n작품마다 이미지를 1장 이상 넣어 주세요.", true);
      return;
    }
    if (state.works.some(function (w) { return !w.title.trim(); })) { toast("제목이 비어 있는 작품이 있어요.", true); return; }

    saving = true;
    setSaveButtons(true);
    var repoPath = "/repos/" + cfg.owner + "/" + cfg.repo;
    var stamp = Date.now().toString(36);
    var pending = [];
    if (state.portrait.file) pending.push({ target: state.portrait, file: state.portrait.file, dir: "images/profile/", base: "portrait-" + stamp });
    state.works.forEach(function (w) {
      w.images.forEach(function (im, k) {
        if (im.file) pending.push({ target: im, file: im.file, dir: "images/works/" + w.id + "/", base: stamp + "-" + (k + 1) });
      });
      w.videoFiles.forEach(function (v, k) {
        if (v.file) pending.push({ target: v, file: v.file, dir: "videos/works/" + w.id + "/", base: stamp + "-" + (k + 1), video: true });
      });
    });

    var headSha, entries = [];
    toast("저장 중…", false, true);
    gh(repoPath + "/git/ref/heads/" + encodeURIComponent(cfg.branch)).then(function (ref) {
      headSha = ref.object.sha;
      return pending.reduce(function (p, item, n) {
        return p.then(function () {
          toast((item.video ? "영상" : "이미지") + " 올리는 중… (" + (n + 1) + "/" + pending.length + ")", false, true);
          var prep = item.video
            ? Promise.resolve({ blob: item.file, ext: (item.file.name.split(".").pop() || "mp4").toLowerCase() })
            : prepareImage(item.file);
          return prep.then(function (r) {
            item.path = item.dir + item.base + "." + r.ext;
            return blobToB64(r.blob).catch(function () {
              var e2 = new Error("unreadable"); e2.fileName = item.file.name; throw e2;
            });
          }).then(function (b64) {
            return gh(repoPath + "/git/blobs", { method: "POST", body: { content: b64, encoding: "base64" } });
          }).then(function (blob) {
            entries.push({ path: item.path, mode: "100644", type: "blob", sha: blob.sha });
          });
        });
      }, Promise.resolve());
    }).then(function () {
      pending.forEach(function (item) { item.target.path = item.path; });
      entries.push({ path: DATA_PATH, mode: "100644", type: "blob", content: buildData() });
      toast("저장 중…", false, true);
      return gh(repoPath + "/git/commits/" + headSha);
    }).then(function (commit) {
      return gh(repoPath + "/git/trees", { method: "POST", body: { base_tree: commit.tree.sha, tree: entries } });
    }).then(function (tree) {
      return gh(repoPath + "/git/commits", { method: "POST", body: { message: "포트폴리오 수정 (관리자 화면)", tree: tree.sha, parents: [headSha] } });
    }).then(function (commit) {
      return gh(repoPath + "/git/refs/heads/" + encodeURIComponent(cfg.branch), { method: "PATCH", body: { sha: commit.sha } });
    }).then(function () {
      pending.forEach(function (item) { delete item.target.file; });
      dirty = false;
      renderWorks();
      toast("저장했어요! 1~2분 뒤 사이트에 반영됩니다.");
    }).catch(function (err) {
      pending.forEach(function (item) { if (item.target.file) item.target.path = ""; });
      toast(explain(err), true);
    }).finally(function () {
      saving = false;
      setSaveButtons(false);
    });
  }
  function setSaveButtons(busy) {
    ["save-top", "save-bottom"].forEach(function (id) {
      $(id).disabled = busy; $(id).textContent = busy ? "저장 중…" : "변경 내용 저장";
    });
  }
  $("save-top").addEventListener("click", save);
  $("save-bottom").addEventListener("click", save);
  document.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && !$("edit-view").hidden) { e.preventDefault(); save(); }
  });

  /* ---------------- 시작 ---------------- */
  var exp = Number(localStorage.getItem(LS.exp) || 0);
  cfg.token = exp > Date.now() ? (localStorage.getItem(LS.token) || "") : "";
  cfg.owner = localStorage.getItem(LS.owner) || "";
  cfg.repo = localStorage.getItem(LS.repo) || "";
  if (!cfg.token) forget();

  if (cfg.token && cfg.owner && cfg.repo) {
    connect().catch(function (err) {
      forget();
      startLogin(err.status === 401 ? "" : explain(err), err.status === 401 ? explain(err) : "");
    });
  } else {
    startLogin();
  }
})();
