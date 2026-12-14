/*
 * 관리자 편집 화면
 * - 비밀번호 로그인: 관리자 서버(Cloudflare Worker)가 비밀번호를 확인하고, GitHub 저장을 대신 전달합니다.
 *   비밀번호와 GitHub 토큰은 서버에만 있고 이 사이트 코드에는 없습니다.
 * - 토큰 로그인(예비): GitHub API를 브라우저에서 직접 사용합니다.
 */
(function () {
  "use strict";

  var API = "https://api.github.com";
  var DATA_PATH = "data.js";
  var MAX_SIDE = 2400;               // 업로드 이미지 긴 변 최대 크기(px)
  var MAX_BYTES = 1.5 * 1024 * 1024; // 이보다 크면 용량을 줄여서 올림
  var PROFILE_KEYS = ["name", "intro", "about", "education", "tools", "experience", "email", "link"];
  var LS = { token: "pf_token", mode: "pf_mode", owner: "pf_owner", repo: "pf_repo" };

  var $ = function (id) { return document.getElementById(id); };
  var server = String(window.PF_LOGIN_SERVER || "").trim().replace(/\/+$/, "");
  var cfg = { mode: "server", token: "", owner: "", repo: "", branch: "main" };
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

  function request(url, opts, auth) {
    opts = opts || {};
    var headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
    if (auth) headers.Authorization = "Bearer " + auth;
    if (opts.body) headers["Content-Type"] = "application/json";
    return fetch(url, {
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
  // GitHub API 호출: 비밀번호 모드면 관리자 서버를 거치고, 토큰 모드면 직접
  function gh(path, opts) {
    return request((cfg.mode === "server" ? server + "/gh" : API) + path, opts, cfg.token);
  }
  function explain(err) {
    if (err.status === 401) return cfg.mode === "server"
      ? "로그인 시간이 지났어요. 비밀번호를 다시 입력해 주세요."
      : "토큰이 올바르지 않거나 만료되었어요.";
    if (err.status === 403) return "저장소를 수정할 권한이 없어요. 관리자 서버의 GITHUB_TOKEN이 Contents: Read and write 권한인지, ALLOWED_ORIGINS가 맞는지 확인해 주세요.";
    if (err.status === 404) return "저장소를 찾을 수 없어요. GITHUB_REPO(아이디/저장소 이름)와 토큰에 선택한 저장소를 확인해 주세요.";
    if (err.status === 409 || err.status === 422) return "저장 중 충돌이 났어요. 잠시 후 다시 저장해 주세요.";
    if (err instanceof TypeError) return "서버에 연결할 수 없어요. 인터넷 연결이나 관리자 서버 주소를 확인해 주세요.";
    return "문제가 생겼어요: " + err.message;
  }

  function b64ToUtf8(b64) {
    var bin = atob(b64.replace(/\s/g, ""));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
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

  /* ---------------- 로그인 ---------------- */
  function detectRepo() {
    var host = location.hostname, m = host.match(/^([^.]+)\.github\.io$/i);
    if (!m) return null;
    var segs = location.pathname.split("/").filter(Boolean);
    if (segs.length && /\.html?$/i.test(segs[segs.length - 1])) segs.pop();
    return { owner: m[1], repo: segs.length ? segs[0] : host.toLowerCase() };
  }

  function startLogin(msg) {
    var d = detectRepo();
    $("owner").value = localStorage.getItem(LS.owner) || (d && d.owner) || "";
    $("repo").value = localStorage.getItem(LS.repo) || (d && d.repo) || "";
    $("password").value = "";
    $("token").value = "";
    if (!server) {
      $("password-form").hidden = true;
      $("login-help").textContent = "비밀번호 로그인은 아직 설정되지 않았어요(README의 ‘비밀번호 로그인 설정’ 참고). 지금은 GitHub 토큰으로 로그인할 수 있어요.";
      $("token-details").open = true;
    }
    $("login-error").textContent = msg || "";
    show("login-view");
    if (server) $("password").focus();
  }

  function remember() {
    localStorage.setItem(LS.mode, cfg.mode);
    localStorage.setItem(LS.token, cfg.token);
    localStorage.setItem(LS.owner, cfg.owner);
    localStorage.setItem(LS.repo, cfg.repo);
  }

  // 비밀번호 로그인
  $("password-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var pw = $("password").value;
    $("password-btn").disabled = true;
    $("login-error").textContent = "";
    request(server + "/auth", { method: "POST", body: { password: pw } }).then(function (res) {
      var parts = String(res.repo || "").split("/");
      cfg.mode = "server"; cfg.token = res.session; cfg.owner = parts[0]; cfg.repo = parts[1];
      return connect().then(remember);
    }).catch(function (err) {
      if (err.status === 401) startLogin("비밀번호가 맞지 않아요.");
      else startLogin(explain(err));
    }).finally(function () { $("password-btn").disabled = false; });
  });

  // 토큰 로그인 (예비)
  $("login-form").addEventListener("submit", function (e) {
    e.preventDefault();
    cfg.mode = "token";
    cfg.token = $("token").value.trim();
    cfg.owner = $("owner").value.trim();
    cfg.repo = $("repo").value.trim();
    if (!cfg.owner || !cfg.repo) { $("login-error").textContent = "GitHub 아이디와 저장소 이름을 넣어 주세요."; return; }
    $("login-btn").disabled = true;
    $("login-error").textContent = "";
    connect().then(remember).catch(function (err) {
      startLogin(explain(err));
    }).finally(function () { $("login-btn").disabled = false; });
  });

  $("logout").addEventListener("click", function (e) {
    e.preventDefault();
    if (dirty && !confirm("저장하지 않은 변경 내용이 있어요. 그래도 로그아웃할까요?")) return;
    localStorage.removeItem(LS.token);
    dirty = false; cfg.token = "";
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
      state = parseData(b64ToUtf8(file.content));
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
        videos: (w.videos || []).join("\n"),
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
    var f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    state.portrait = { path: "", url: URL.createObjectURL(f), file: f };
    $("portrait-preview").src = state.portrait.url;
    markDirty();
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
      [].forEach.call(e.target.files, function (f) {
        if (/^image\//.test(f.type)) w.images.push({ path: "", url: URL.createObjectURL(f), file: f });
      });
      e.target.value = "";
      markDirty(); renderWorks(); focusWork(i);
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
    var w = { id: uid(), title: "", category: "Illustration", role: "", tools: "", description: "", videos: "", links: [], images: [] };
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
        videos: w.videos.split("\n").map(function (s) { return s.trim(); }).filter(Boolean),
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
    });

    var headSha, entries = [];
    toast("저장 중…", false, true);
    gh(repoPath + "/git/ref/heads/" + encodeURIComponent(cfg.branch)).then(function (ref) {
      headSha = ref.object.sha;
      return pending.reduce(function (p, item, n) {
        return p.then(function () {
          toast("이미지 올리는 중… (" + (n + 1) + "/" + pending.length + ")", false, true);
          return prepareImage(item.file).then(function (r) {
            item.path = item.dir + item.base + "." + r.ext;
            return blobToB64(r.blob);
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
      if (err.status === 401) {
        // 로그인 시간이 지난 경우: 고친 내용은 그대로 두고 다시 로그인만 하면 됨
        toast("로그인 시간이 지났어요. 이 화면을 그대로 둔 채 새 탭에서 다시 로그인한 뒤 저장해 주세요.", true);
      } else toast(explain(err), true);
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
  // 다른 탭에서 다시 로그인하면 새 입장권을 이어받음
  window.addEventListener("storage", function (e) {
    if (e.key === LS.token && e.newValue) cfg.token = e.newValue;
  });

  /* ---------------- 시작 ---------------- */
  cfg.mode = localStorage.getItem(LS.mode) || "server";
  cfg.token = localStorage.getItem(LS.token) || "";
  cfg.owner = localStorage.getItem(LS.owner) || "";
  cfg.repo = localStorage.getItem(LS.repo) || "";
  if (cfg.mode === "server" && !server) cfg.token = "";

  if (cfg.token && cfg.owner && cfg.repo) {
    connect().catch(function (err) {
      if (err.status === 401) {
        localStorage.removeItem(LS.token);
        startLogin(cfg.mode === "server" ? "로그인 시간이 지났어요. 비밀번호를 다시 입력해 주세요." : explain(err));
      } else startLogin(explain(err));
    });
  } else {
    startLogin();
  }
})();
