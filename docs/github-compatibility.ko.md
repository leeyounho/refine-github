# GitHub 버전 호환성 점검 기록

GitHub.com 화면이 바뀌거나 GitHub Enterprise Server(GHES)를 업그레이드하면 아래 검사를 반복하고 날짜별 결과를 추가한다. **GHES 3.19.4에서 제보된 Width 문제는 실제 사내 서버에서 재확인이 필요하다.**

## 재검사 방법

Node.js와 Microsoft Edge가 설치된 환경에서 저장소 루트로 이동한다. 처음 실행할 때는 `npm ci`로 의존성을 설치한다.

| 명령 | 확인 범위 |
| --- | --- |
| `npm run test:compat` | [화면·편집기 테스트](../tests/extension.spec.ts)와 [페이지 이동 테스트](../tests/navigation.spec.ts) 중 `@compat` 표시가 있는 항목만 실행한다. 테스트 페이지와 응답은 로컬에서 구성한다. |
| `npm test -- navigation.spec.ts` | 편집기 복원과 초안 분리만 확인한다. 미리보기 요청은 테스트에서 가로채므로 실제 GitHub 서버로 초안을 보내지 않는다. |
| `npm run verify` | 타입 검사와 전체 브라우저 테스트를 실행한다. 호환성 테스트도 포함한다. |
| `npm run test:live` | [공개 GitHub 검사](../scripts/live-check.mjs)를 로그인하지 않은 임시 Edge 프로필로 실행한다. 콘솔에 너비를 출력하고 `artifacts/live-*.png`에 화면을 저장한다. 인터넷 연결이 필요하다. |

사내 환경에서는 [배포 전 수동 점검](manual-release-checklist.ko.md)의 3~5절을 함께 확인한다. [GHES 3.19 릴리스 노트](https://docs.github.com/en/enterprise-server@3.19/admin/release-notes)에는 새 **Files changed** 화면이 공개 미리보기로 소개되어 있다. 서버 버전과 함께 실제로 열린 화면과 경로를 기록한다.

### Width 문제가 다시 발생하면

1. 사내 호스트에서 확장을 허용했는지 확인한다. 확장과 탭을 새로고침한 뒤 확대율 100%로 창 너비를 고정한다. Wide의 상한은 1,600px이므로 좁은 창에서는 Full width와 같아 보일 수 있다. 이때는 페이지별 설정에서 960px을 시험한다.
2. Focus를 끄고 Default → Wide → Full width → Default 순으로 바꾼다. 개발자 도구의 요소 검사에서 **본문과 바깥 컨테이너**의 실제 너비를 따로 기록한다. 전체 설정을 바꾸면 페이지별 설정도 초기화되므로 테스트 프로필을 사용한다.
3. Wide에서 `html`에 `refine-wide`와 `refine-capped`가 붙는지 확인한다. 두 클래스가 없으면 사이트 권한과 현재 경로를 확인한다. 클래스가 있는데 본문이 그대로라면 상위 요소의 `width`, `max-width`, `grid-template-columns`를 확인한다.
4. 링크로 다른 페이지에 갔다가 돌아오는 경우와 새로고침한 경우를 비교한다. Focus를 켰다가 끄고 본문 폭과 사이드바가 복원되는지도 확인한다.

## 2026-12-21 · [1.1.1 릴리스](https://github.com/leeyounho/refine-github/releases/tag/v1.1.1)

Windows의 Edge 159.0.4402.72에서 1.1.1 빌드로 타입 검사, 브라우저 테스트 35개(호환성 검사 11개 포함), 공개 GitHub.com 읽기 화면 14개 검사를 통과했다. GHES 3.19.4는 모의 화면으로만 점검했다.

배포 파일 `refine-github-1.1.1.zip`의 12개 파일을 빌드 결과와 대조했다. ZIP의 SHA-256은 `b815b840b5eb1615e6f112e42068a071d7b7af0dc53417771e4605cd12ed6da3`이다.

## 2026-12-21 · 1.1.0 로컬 수정본의 너비 및 초안 처리 재점검

Windows의 Edge 159.0.4402.72에서 타입 검사, 브라우저 테스트 35개(호환성 검사 11개 포함), 공개 GitHub.com 읽기 화면 14개 검사를 통과했다. 갱신한 `release/refine-github-1.1.0.zip`의 SHA-256은 `14AEE8F1208008E6AA7562E72F35B77FBF9AD3D9AE2667B72E8B98262B7C2027`이다.

다음 현상을 모의 화면에서 재현하고 수정했다. 로그인한 사내 서버에서 다시 확인할 때는 테스트 저장소와 구별하기 쉬운 예시 문구를 사용한다.

| 조건 | 재검사 기준 |
| --- | --- |
| 이슈 작성창을 숨기거나 처음부터 접어 둔 채 다른 이슈로 이동 | 이전 입력창이 남아 있어도 새 페이지의 미리보기 요청에는 새 초안만 포함된다. 기존 입력창에서 문구를 바꾸면 다시 미리보기가 동작한다. |
| Markdown 파일 편집기에서 Wiki 편집기로 이동 | 파일 초안이 Wiki 미리보기 요청에 포함되지 않는다. |
| 캐시된 입력창 복원 | 미리보기를 켰을 때 현재 초안이 한 번만 표시된다. 끈 상태로 복원하면 미리보기와 두 열 배치가 모두 사라지고 원문은 유지된다. |
| 저장된 공통 너비와 PR 너비가 숫자 `1600`인 경우 | 이전 Full width 설정이 남아 있어도 Wide와 같은 1,600px 상한을 사용한다. Compare 화면도 PR 너비를 상속한다. |
| 왼쪽 안쪽 여백이 24px인 클래식 README | 1,440px 창에서 Full width 본문은 좌우 16px씩 남기고 중앙에 놓인다. 가로 스크롤이 생기지 않으며 960px로 줄이면 좌우 240px씩 남는다. |

## 2026-12-21 · 1.1.0 로컬 수정본의 첫 호환성 점검

Windows, Edge 159.0.4402.72, Node.js 22.11.0에서 타입 검사와 브라우저 테스트 31개가 통과했다. 이 중 8개가 `@compat` 검사다. 수치는 CSS 픽셀 단위이며 창 크기와 화면 구성에 따라 달라질 수 있다.

첫 점검 당시 ZIP의 SHA-256은 `7C999D34BFEA56F1F8106A0B4EAA3C4E134B94B23963D1A9C54B9FB5762A5620`이다. 같은 버전을 다시 압축하면 값이 달라질 수 있다.

### 공개 GitHub.com에서 직접 확인

`npm run test:live`로 14개 경로를 확인했다. 이슈 목록·상세, PR 목록·대화·변경 파일, Wiki, Discussions 3개 화면, 저장소 홈·트리·Markdown 파일, 비교와 커밋이 모두 통과했다.

| 화면 | 창 너비 | 측정 결과 |
| --- | ---: | --- |
| [PR 변경 파일](https://github.com/microsoft/TypeScript/pull/65579/files) | 2,400 | 수정 전에는 Pull requests를 960으로 설정해도 `#files_bucket`이 2,336에 머물렀다. 수정 후 전체 영역은 2,336 → 960 → 2,336, 첫 코드 영역은 2,024 → 648 → 2,024로 복원됐다. |
| [이슈 상세](https://github.com/microsoft/TypeScript/issues/1) | 2,560 | 본문이 Default 878 → Wide 1,290 → Full width 2,266으로 바뀌었다. |
| [저장소 홈](https://github.com/microsoft/TypeScript)과 [트리](https://github.com/microsoft/TypeScript/tree/main) | 2,400 | Full width에서 README 본문은 2,350으로 넓어지고 파일 목록은 904로 유지됐다. |

### 모의 화면에서 확인

아래는 버전에 따라 달라질 수 있는 구조를 재현한 결과다. 특정 GHES 버전의 실제 HTML이나 로그인 상태에서 얻은 결과로 간주하지 않는다.

| 화면과 조건 | 재검사 기준 |
| --- | --- |
| Enterprise 이슈에 너비 제한이 여러 겹인 경우 | 창 너비 2,200에서 본문이 Default 900 → Wide 1,368 → Full width 1,968 → Default 900으로 바뀐다. Focus를 켜면 기본 폭에서 빈 열 없이 1,120을 사용한다. |
| 이슈의 생성된 클래스명이 달라지거나 본문이 한 겹 더 감싸진 경우 | 본문과 메타데이터 위치로 폭을 조절한다. Focus 해제와 Reset 후 원래 그리드가 복원된다. |
| PR의 `/files`에서 `/changes`로 이동하며 화면이 교체되는 경우 | `#files_bucket`과 `#diff-comparison-viewer-container` 모두 Pull requests 설정을 따른다. Compare & commits 설정은 별도로 유지된다. |
| 저장소 홈의 `container-xl`이 없거나 `#readme` 자체가 본문인 경우 | 파일 목록의 폭을 유지하고 오른쪽 사이드바 아래에 README를 배치한다. 단독 Markdown 파일에서는 홈 전용 위치 보정을 해제한다. |
| 클래식 Wiki와 Markdown 편집기 | Wiki 미리보기 요청에 같은 폼의 문서 경로와 형식이 포함된다. 코드 편집기에서 초안을 읽지 못하면 기본 탭이 다시 보인다. |

### 다음 점검에 추가할 항목

| 날짜 · 서버 버전 · 브라우저 | 확장 버전 · 빌드 | 경로 · 화면 종류 · 창 너비 | 설정 순서 · 기대값 · 실측값 | 결과 · 후속 조치 |
| --- | --- | --- | --- | --- |
| | | | | |

사내 기록은 `/OWNER/REPO/issues/번호`처럼 익명화한다. 호스트명, 사내 본문, 초안, 인증 정보, 원본 네트워크 요청은 저장소에 남기지 않는다.
