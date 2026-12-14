# 웹캠 스쿼트 카운터 (기말 과제용 웹 출시본)

사업계획서의 "데모 앱(스쿼트 횟수·자세 피드백)"을 웹으로 먼저 출시한 것이다.
빌드 단계 없는 정적 사이트라 이 폴더를 그대로 올리면 된다.

| 파일 | 내용 |
| --- | --- |
| `index.html` | 카운터 도구 + 사용 방법, 개인정보, 정확도, 자주 묻는 질문 |
| `squat-form/index.html` | 콘텐츠 페이지: 스쿼트 자세 체크리스트 7가지 |
| `about/index.html` | 소개: 엔진 개발 계획, 앱 회사 대상 안내 |
| `assets/app.js` | 카메라, 자세 인식(MediaPipe Pose Landmarker lite 0.10.14), 횟수 세기, 튀는 프레임 거르기 |
| `robots.txt`, `sitemap.xml` | 검색 엔진용 |
| `404.html`, `.nojekyll` | GitHub Pages용 |

영상은 브라우저 안에서만 처리한다. 사이트가 외부에서 받아 오는 것은 MediaPipe 코드(cdn.jsdelivr.net)와
모델 파일(storage.googleapis.com)뿐이다.

## 1. 배포 (GitHub Pages)

이 저장소(`shgiants/DS-VentureClass`)는 비공개라 무료 플랜에서는 Pages를 켤 수 없다.
사이트만 담는 **공개 저장소 `shgiants.github.io`** 를 따로 만드는 것을 권한다.
주소가 `https://shgiants.github.io/` (루트)가 되어 Search Console과 서치어드바이저 등록이 가장 단순하다.

1. GitHub에서 새 저장소 `shgiants.github.io`를 **Public**으로 만든다.
2. 이 `web/` 폴더 안의 파일 전부(숨김 파일 `.nojekyll` 포함)를 그 저장소의 루트에 올린다.
   `README.md`는 빼도 된다.
3. 저장소 Settings → Pages → Build and deployment → Source: "Deploy from a branch",
   Branch: `main` / `(root)` → Save.
4. 1~2분 뒤 `https://shgiants.github.io/` 가 열리는지 확인한다. 카메라는 HTTPS에서만 동작한다.

다른 저장소 이름을 쓰면 주소가 바뀐다. 모든 페이지의 canonical, sitemap, robots의 주소를 한 번에 바꾸려면:

```bash
python3 web/set_site_url.py https://<새 주소>
```

(하위 경로 주소 `https://shgiants.github.io/<저장소>/` 는 페이지 안의 `/assets/...` 같은 절대 경로도 고쳐야 하므로 권하지 않는다.)

## 2. 검색 등록

### Google Search Console
1. 속성 추가 → **URL 접두어** → `https://shgiants.github.io/`
2. 확인 방법 **HTML 태그**를 고르고, 받은 `<meta name="google-site-verification" ...>` 를
   세 페이지(`index.html`, `squat-form/index.html`, `about/index.html`)의 `<head>` 에 붙인다.
   `index.html`에는 붙일 자리를 주석으로 표시해 두었다. 배포 후 "확인"을 누른다.
3. Sitemaps → `sitemap.xml` 제출.
4. URL 검사 → 세 주소를 하나씩 넣고 **색인 생성 요청**.

### 네이버 서치어드바이저
1. 웹마스터 도구 → 사이트 등록 → `https://shgiants.github.io`
2. 소유 확인 **HTML 태그** → `<meta name="naver-site-verification" ...>` 를 같은 자리에 붙이고 배포 후 확인.
3. 요청 → 사이트맵 제출(`https://shgiants.github.io/sitemap.xml`), **웹 페이지 수집** 요청(세 주소).
4. 검증 → robots.txt 확인.

## 3. 측정 (출시 후 3일, 재배포 후 3일)

- **Search Console** 실적 → 검색 유형: 웹 → 날짜: 맞춤(측정 기간 3일) → 내보내기.
  검색어, 페이지, 날짜, 기기 탭을 모두 내보낸다. 데이터는 보통 2~3일 늦게 들어오므로 측정이 끝날 때 한 번, 리포트 직전에 한 번 더 내보내 늦게 들어온 날짜를 채운다.
- **서치어드바이저** 리포트 → 검색 노출·클릭, 수집 현황을 같은 기간으로 저장(화면 캡처 + 표).
- **Google Trends**(대한민국) 와 **네이버 데이터랩 검색어 트렌드** 에서 같은 키워드 묶음을 비교해 CSV로 내려받는다.
- 내려받은 파일은 `web/reports/round1/`, `web/reports/round2/` 에 모아 둔다.

새 사이트는 처음 며칠 동안 노출이 거의 없을 수 있다. 그 경우에도 색인된 페이지 수, 노출이 처음 생긴 날짜를 그대로 기록한다.
