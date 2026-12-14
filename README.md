# 포트폴리오 사이트 사용법

작품 추가·수정은 **사이트 맨 아래 ‘관리자 로그인’ → 비밀번호 입력** 으로 합니다.

처음에 한 번만 아래 1~2단계를 해 두면 됩니다.
(`login-server` 폴더는 GitHub에 올리지 않아도 됩니다. Cloudflare에 붙여넣을 코드예요.)

> ⚠️ 비밀번호는 이 README나 사이트 파일 어디에도 적지 마세요. 사이트 파일은 누구나 볼 수 있습니다.
> 비밀번호는 Cloudflare의 `ADMIN_PASSWORD` 에만 넣습니다.

---

## 1. GitHub에 사이트 올리기 (처음 한 번)

1. https://github.com 에서 계정을 만들고 로그인합니다.
2. 오른쪽 위 **+ → New repository**
   - Repository name: `아이디.github.io` (예: 아이디가 `hyeran`이면 `hyeran.github.io`)
   - **Public** 선택 → **Create repository**
3. 만들어진 저장소 화면에서 **uploading an existing file** 링크를 누릅니다.
4. 이 `portfolio` 폴더 **안의 내용물 전체**(index.html, admin.html, data.js, css, js, images 폴더)를
   끌어다 놓고 → 아래 **Commit changes**.
5. 저장소의 **Settings → Pages** 에서
   Source: **Deploy from a branch**, Branch: **main / (root)** → **Save**.
6. 1~2분 뒤 `https://아이디.github.io` 에서 사이트가 열립니다.

## 2. 비밀번호 로그인 설정 (처음 한 번, 약 10분)

비밀번호를 확인하고 저장을 대신 해 주는 작은 **관리자 서버**를 Cloudflare(무료)에 하나 둡니다.

> 화면의 버튼 이름은 사이트 업데이트에 따라 조금 다를 수 있어요.

### 2-1. GitHub 토큰 만들기 (서버가 저장할 때 쓰는 열쇠)
1. GitHub 오른쪽 위 프로필 사진 → **Settings → Developer settings → Personal access tokens → Fine-grained tokens**
2. **Generate new token**
   - Token name: `portfolio-admin`
   - Expiration: 가장 긴 기간(최대 1년. 만료되면 새로 만들어 2-3의 `GITHUB_TOKEN`만 바꾸면 됨)
   - Repository access: **Only select repositories** → `아이디.github.io`
   - Permissions → Repository permissions → **Contents: Read and write**
3. **Generate token** → 나온 `github_pat_…` 값을 복사해 둡니다(다시 볼 수 없음).

### 2-2. 관리자 서버 만들기 (Cloudflare)
1. https://dash.cloudflare.com 에 이메일로 가입·로그인합니다.
2. 왼쪽 메뉴 **Workers & Pages → Create → Create Worker**
   - 이름: `portfolio-admin` → **Deploy**
3. **Edit code** → 원래 있던 코드를 전부 지우고 `login-server/worker.js` 내용을 붙여넣기 → **Deploy**
4. 화면에 보이는 주소를 메모합니다. 예: `https://portfolio-admin.내이름.workers.dev`

### 2-3. 서버에 값 넣기 (Cloudflare)
`portfolio-admin` Worker → **Settings → Variables and Secrets → Add** 로 4개를 넣고 **Deploy**:

| 이름 | 종류 | 값 |
|---|---|---|
| `ADMIN_PASSWORD` | **Secret** | 원하는 관리자 비밀번호 |
| `GITHUB_TOKEN` | **Secret** | 2-1에서 복사한 `github_pat_…` |
| `GITHUB_REPO` | Text | `아이디/아이디.github.io` |
| `ALLOWED_ORIGINS` | Text | `https://아이디.github.io` |

### 2-4. 사이트에 서버 주소 넣기 (마지막으로 한 번만 파일 수정)
GitHub 저장소에서 `js/admin-config.js` → 연필 아이콘(Edit) → 아래처럼 바꾸고 **Commit changes**:
```js
window.PF_LOGIN_SERVER = "https://portfolio-admin.내이름.workers.dev";
```

끝! 1~2분 뒤 사이트 맨 아래 **관리자 로그인 → 비밀번호** 로 들어갈 수 있습니다.

## 3. 로그인에 대해
- 한 번 로그인하면 그 브라우저에서는 **12시간** 동안 바로 편집 화면이 열립니다.
- 비밀번호를 바꾸려면 Cloudflare에서 `ADMIN_PASSWORD` 값만 바꾸면 됩니다(기존 로그인은 모두 풀림).
- 비밀번호가 틀리면 1.5초씩 기다리게 해서 마구 대입하기 어렵게 했지만,
  **짧은 비밀번호는 그래도 위험합니다. 10자 이상, 숫자·기호를 섞는 것을 권장해요.**
- 공용 컴퓨터에서 썼다면 편집 화면의 **로그아웃**을 눌러 주세요.
- 서버 설정 전에는 로그인 화면의 **다른 방법: GitHub 토큰으로 로그인** 을 쓸 수 있습니다.

---

## 편집 화면에서 할 수 있는 것

- **작품 추가**: 위의 ‘작품 추가’ 버튼 (맨 앞에 추가) / 맨 아래 ‘+ 작품 추가’ (맨 뒤에 추가)
- **이미지 여러 장**: ‘이미지 추가’로 여러 장을 한 번에 선택. 첫 번째 = 대표 이미지.
  ← → 로 순서 변경, ✕ 로 삭제. 2장 이상이면 사이트에서 마우스를 올렸을 때 자동으로 넘어갑니다.
- **동영상**: 유튜브(일부 공개 가능)·비메오 주소를 한 줄에 하나씩
- **관련 사이트 링크**: ‘+ 링크 추가’ → 이름과 주소
- **순서 변경**: 작품 오른쪽 위 ↑ ↓
- **삭제**: 작품 오른쪽 위 ‘삭제’
- **프로필·소개·경력** 수정, 프로필 사진 변경

다 고친 뒤 **변경 내용 저장** (또는 Ctrl+S) → 1~2분 뒤 사이트에 반영됩니다.
저장 전에 창을 닫으려 하면 경고가 뜹니다.

## 참고
- 아주 큰 이미지(긴 변 2400px 초과 또는 1.5MB 초과)는 올릴 때 자동으로 크기를 줄입니다(webp, 고화질).
  줄인 파일이 원본보다 크면 원본 그대로 올립니다.
- GitHub Pages는 파일 하나당 100MB, 사이트 전체 1GB까지 무료입니다. 영상은 유튜브 링크라 용량 걱정이 없어요.
- 목록에서 지운 작품의 이미지 파일은 저장소에 남아 있어서, 실수로 지워도 GitHub 기록에서 되살릴 수 있습니다.
