# 인증 설계 (AUTH)

> 인증 기능의 설계 이력과 동작 규칙을 기록한 문서. 현재 구현은 `src/store/authStore.ts`, `src/components/auth/`, `src/app/(protected)/`을 기준으로 확인한다. 화면 렌더링 경계는 [RENDERING](RENDERING.md)을 참고한다.

---

## 릴리즈 현재 동작 (#97, 2026-10-17)

- `/terms`, `/privacy`는 로그인 없이 읽는 Server Component 페이지다. 운영자와 문의 이메일, 실제 처리 항목·목적·위탁·삭제·자동 분류의 한계를 안내한다.
- 이메일 가입은 명시적인 체크 후 `terms_version`, `privacy_version`, `consented_at`을 사용자 메타데이터에 저장한다.
- 로그인 모드의 Google 버튼은 기존/신규 계정을 구분할 수 없다. 버튼 아래에 인증 정보 처리·정책 링크를 먼저 안내하고, 인증 후 `AuthGuard`에서 현재 버전 동의가 없으면 `ConsentGate`만 렌더링한다. 지원 목록 조회·가져오기는 동의 후 마운트된다. 기존 계정도 기록이 없으면 한 번 확인한다.
- 동의 저장은 `getUser`로 현재 계정을 확인하고, 저장 실패 시 화면을 유지한다. 계정 전환 후 늦게 온 결과는 무시한다. 미동의 상태에서도 로그아웃과 이메일 탈퇴 요청을 제공한다.
- 이 메타데이터는 사용자가 변경할 수 있는 **UI 확인 기록**이다. RLS/권한 판단이나 위변조 방지 동의 감사 원장으로 취급하지 않는다. 별도 감사 원장이 필요한 서비스로 확대할 때 서버 기록을 추가한다.
- 아래 상세 Phase는 설계 이력이다. 정책 문서가 준비 중이라는 과거 계획은 위 구현으로 대체됐다. 실제 법률 검토를 받은 것으로 표시하지 않는다.

### Google 인증 재시도·동의 흐름 (#101, 2026-10-18)

- 로그인(`/login`)·가입(`/signup`) 화면 모두 Google 인증 시작 전에 이메일 폼의 검증·약관 체크를 요구하지 않는다. Google 인증 후 현재 정책 버전 동의가 없는 계정만 ConsentGate를 거친다. 이미 동의한 계정은 다시 요구하지 않는다. Google에서 이메일·프로필 공유에 동의하는 것과 우리 서비스 약관 확인은 별개다.
- 이메일 폼 값은 Google 요청에 전달하지 않는다. Google에서 선택한 계정으로 인증한다. 실제 이메일 가입 계정과 같은 검증된 이메일의 OAuth identity는 Supabase 자동 연결 대상이다. 미인증 identity에는 탈취 방지 처리가 있으며, 클라이언트가 입력 이메일만으로 계정을 합치지 않는다.
- 이메일 요청 중에는 입력칸과 Google 버튼을 막고(제출 버튼은 `aria-disabled`라 포커스가 남는다, #202), Google 이동 중에도 이메일 제출을 막는다. ref로 연타를 차단한다. 실패·정상 뒤로가기는 다시 시도할 수 있다. BFCache 복원은 pageshow.persisted에서 Google 잠금만 해제하며 이전 요청의 늦은 오류는 무시한다.
- Google SDK는 location.assign 후에도 Promise가 성공 resolve할 수 있으므로 성공 직후 잠금을 풀지 않는다. 반환 오류와 throw 예외는 모두 안내하고 잠금을 해제한다.
- OAuth redirectTo는 같은 origin의 `/login`과 허용된 `?import=1`만 사용한다. 콜백 오류·토큰·이메일·이전 일회성 알림을 다음 요청에 복사하지 않는다. 로그인 성공 후 보드 이동도 이 허용 목록을 따른다. error/error_description/error_code만 온 경우를 모두 안내하고 URL에서 제거한다.
- 검증 재실행: `apps/web/scripts/verify-auth-browser.mjs`, `verify-auth-accessibility.mjs`. 실제 Google 진입/뒤로가기는 확인했고 개인 계정 승인·실제 이메일 identity 연결 완료는 확인하지 않았다.

## 1. 현재 상태 (되는 것)

- **인증 방식**: 이메일+비밀번호. Supabase Auth 기본 기능만 사용. Confirm email이 켜져 있어 회원가입 직후엔 세션이 없다(메일 인증 전까지 로그인 불가).
- **상태 관리**: [`src/store/authStore.ts`](../apps/web/src/store/authStore.ts)의 `authStore`가 `status: 'loading' | 'authenticated' | 'unauthenticated' | 'recovering'`과 `session`을 보관한다. `setSession(session)`은 일반 세션 상태를 확정하고, 복구 상태에서는 `setRecovering()`과 `completeRecovery()`가 상태 전환을 담당한다.
- **세션 부트스트랩/구독**: [`AuthProvider`](../apps/web/src/components/auth/AuthProvider.tsx)가 루트 레이아웃에서 한 번만 마운트된다. 마운트 시 `getSession()`으로 새로고침 후 세션을 복원하고, `onAuthStateChange`로 이후 로그인/로그아웃 등 변화를 실시간 반영한다.
- **라우트 가드**: [`AuthGuard`](../apps/web/src/components/auth/AuthGuard.tsx)는 [`(protected)` 레이아웃](../apps/web/src/app/(protected)/layout.tsx)에서 `/`와 `/account`를 함께 감싼다. `status==='unauthenticated'`면 현재 쿼리를 보존해 `/login`으로, `status==='recovering'`이면 `/update-password`로 이동한다. `status==='authenticated'`면 자식을 렌더링하고, `loading`이면 로딩 화면만 보여준다. `/login`은 가드를 거치지 않으며 로그인 상태에서 홈으로 돌려보내는 처리는 `LoginForm` 내부의 `useEffect`가 담당한다. 이 가드는 브라우저 UI 제어이며 서버 측 접근 제어가 아니다. 렌더링 경계는 [RENDERING](RENDERING.md)을 참고한다.
- **로그인/회원가입 폼**: [`LoginForm`](../apps/web/src/components/auth/LoginForm.tsx) 하나를 `/login`(`mode="signin"`)과 `/signup`(`mode="signup"`)이 함께 쓴다(#202, 예전에는 한 화면의 탭 토글). 둘 사이는 폼 아래 "가입하기 / 로그인하기" 링크로 오가며 `?import=1`만 유지한다. 화면이 바뀌면 입력·오류 상태도 새로 시작한다. 공통 틀은 `AuthShell`, 문구는 해요체다.
  - 이메일 형식과 비밀번호 최소 6자(`MIN_PASSWORD_LENGTH`)를 로컬에서 검증한다. 입력 후 400ms 멈추거나 입력한 필드를 벗어나면 오류를 안내하고, 올바르게 수정하면 즉시 제거한다. 빈 칸은 포커스 이탈만으로 오류를 표시하지 않으며 제출 시 필수값을 즉시 확인한다. 가입에서는 비밀번호 확인과 약관 확인도 검사한다.
  - 입력·검사·제출은 `hooks/useEmailAuthForm.ts`, 입력 칸은 `EmailAuthFields`, 구글 실패 복귀는 `hooks/useOAuthReturnError.ts`로 나눴다(#264, [REFACTOR_LOG](REFACTOR_LOG.md)).
  - Supabase 에러 메시지를 한글로 매핑하는 `getFriendlyErrorMessage`(`utils/authErrorMessage.ts`, 테스트 `tests/authErrorMessage.test.mjs`)는 인증 실패·중복·형식·이메일 미인증·요청 제한·네트워크 오류를 안내한다. 나머지는 공용 문구를 사용한다.
  - `isSubmitting`으로 제출 중 버튼을 비활성화하고 "처리 중..." 문구를 보여준다.
  - 회원가입 성공 후에도 세션이 없으면(이메일 확인 대기 상태) 리다이렉트하지 않고 "확인 메일을 발송했습니다..." 안내만 표시한다.
  - **리다이렉트 소유권은 단 하나의 `useEffect`**(`status==='authenticated'`를 구독)가 갖는다. `redirectToBoard()`는 허용된 `?import=1`만 보존해 홈으로 이동한다. 다른 폼 경로는 직접 리다이렉트하지 않는다.
- **로그아웃**: 헤더의 "내 계정" 메뉴(#203, `HeaderActions`)에서 `signOut()`을 호출하고, 인증 이벤트가 `authStore.setSession(null)`로 전달될 때 지원 목록을 초기화한다. 다른 탭의 로그아웃도 같은 경로를 사용한다. 실패 시 현재 세션의 목록을 임의로 지우지 않는다.

### 계정 전환과 지연 응답 보호 (#90, 2026-10-17)

- `authStore`는 인증 상태를 공개하기 전에 지원 저장소의 `setUser`를 동기 호출한다. 계정 변경·로그아웃·복구 세션 진입 시 지원 목록, 로딩, 오류를 비우고 `sessionVersion`을 증가시킨다. 같은 계정의 토큰 갱신에는 유지한다.
- 지원 조회·추가·수정·삭제·가져오기는 잠금을 기다리기 전에 계정 ID와 저장소 세대를 캡처한다. 대기 종료와 각 비동기 응답 뒤에 확인하고, 일치하지 않으면 다음 요청과 상태 반영을 중단한다. A → 로그아웃 → A도 이전 작업을 재사용하지 않는다.
- API는 `getUser()`로 확인한 사용자와 요청 시작 계정이 같은지 검증한다. 조회·수정·삭제에는 해당 `user_id` 필터, 삽입에는 해당 `user_id` 값을 사용한다. 최종 권한 경계는 운영 DB의 본인 데이터 RLS다. 이미 서버에 전송된 요청을 로그아웃이 롤백하는 것은 아니다.
- `AuthGuard`는 인증 계정과 지원 저장소 계정이 일치할 때만 표시하고 세대가 바뀌면 내부 화면을 다시 마운트한다. 이전 계정의 모달·입력값·검색·익스텐션 알림이 다음 계정으로 넘어가지 않게 한다.
- 익스텐션 응답 대기 중 계정이 바뀌면 수집 결과를 저장하지 않는다. 비밀번호 변경 재확인 뒤에도 같은 세대인지 확인한 후 다음 변경 요청을 진행한다.
- 인증 초기 복원은 더 최신의 인증 이벤트가 도착하거나 구독이 해제되면 무시한다. 복구 중인 같은 계정의 토큰 갱신은 복구 상태를 유지하되, 로그아웃과 다른 계정 로그인은 정상 반영한다.
- 회귀 검증: `tests/accountIsolation.test.mjs`에서 가짜 계정과 지연 응답으로 실행한다. 실제 계정으로 브라우저 로그인·다중 탭을 수행한 검증과는 구분한다.

### 외부 설정과 클라이언트 초기화

- **Supabase 프로젝트 설정 현황**: 이메일 provider 활성화, Confirm email 켜짐, Site URL = Vercel 배포 도메인.
- **클라이언트 초기화**: [`src/lib/supabase.ts`](../apps/web/src/lib/supabase.ts)는 지연 초기화(Proxy) 패턴을 쓴다 — 실제 속성에 접근하는 시점에만 클라이언트를 만들어서, 빌드/prerender 시점에 환경변수가 없어도 안전하다. `flowType`/`detectSessionInUrl` 같은 옵션은 명시적으로 설정하지 않아 supabase-js 기본값(브라우저에서 URL의 세션 정보를 자동 감지)에 의존하고 있다 — 비밀번호 재설정·OAuth를 붙일 때 이 기본값이 그대로 맞는지 재검토가 필요하다(§5).

---

## 2. 목표 기능 (실무급 전체)

### 2.1 회원가입 강화

- **비밀번호 확인(재입력)**: 두 값이 다르면 제출을 막고 필드 아래 즉시 안내.
- **비밀번호 강도 표시**: 길이 + 문자 종류(영문/숫자/특수문자) 조합만으로 계산하는 간단한 휴리스틱. 외부 라이브러리 없이(`zxcvbn` 등은 번들 크기 대비 이 프로젝트 규모엔 과함) 약함/보통/강함 3단계 정도의 막대·문구로 표시.
- **약관/개인정보처리방침 동의 체크박스**: 필수 항목 미동의 시 제출 불가. **실제 약관·정책 문서 자체는 이 설계의 범위 밖** — 법무 검토된 문서가 먼저 준비돼야 링크를 걸 수 있다(Phase 1 착수 전 확인 필요).
- **실시간(blur) 검증**: 현재는 제출 시점에만 전체 검증한다. 필드별 `touched` 상태를 추가해, 이메일/비밀번호 각각 포커스를 벗어날 때 그 필드만 즉시 검증·표시한다.

### 2.2 로그인 강화

- **에러 처리 확장**: §4 표 기준으로 `getFriendlyErrorMessage`의 매칭 케이스를 늘린다.
- **자동 로그인 유지(Remember me)**: 체크 시 세션을 `localStorage`(기본, 브라우저를 꺼도 유지)에, 체크 해제 시 `sessionStorage`(탭을 닫으면 소멸)에 저장하도록 전환한다. supabase-js는 `createClient`에 커스텀 `storage` 어댑터를 넘길 수 있으므로, 체크 상태에 따라 클라이언트를 다시 만들거나 storage 어댑터를 스위칭하는 방식이 필요하다 — 클라이언트가 지금 모듈 스코프에서 싱글턴(Proxy 캐시)이라 이 부분은 구현 시 설계를 다시 짚어야 한다.
- **비밀번호 재설정 진입**: "비밀번호를 잊으셨나요?" 링크 → `/reset-password`.

### 2.3 비밀번호 관리

- **비밀번호 재설정**: 이메일 입력 → `supabase.auth.resetPasswordForEmail(email, { redirectTo })` 호출 → 메일의 링크 클릭 → 링크가 `/update-password`로 이동시키며 Supabase가 임시 복구 세션을 발급(`PASSWORD_RECOVERY` 이벤트) → 새 비밀번호 입력 → `supabase.auth.updateUser({ password })`.
- **이메일 확인 재전송**: 회원가입 후 인증 메일을 못 받았을 때 재전송 — `supabase.auth.resend({ type: 'signup', email })`.

### 2.4 소셜 로그인 (구글)

- `supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } })`.
- Supabase 대시보드에서 Google OAuth 클라이언트 등록이 선행돼야 한다(§5).
- Supabase는 같은 검증된 이메일의 identity를 자동 연결한다. 미인증 identity는 계정 탈취 방지 규칙이 적용된다. [공식 identity linking 문서](https://supabase.com/docs/guides/auth/auth-identity-linking)를 기준으로 확인하고, 운영 계정 연결 완료 여부는 별도로 검증한다.

### 2.5 UX

- **비밀번호 표시/숨김 토글**: 눈 아이콘 버튼으로 `input type="password"` ↔ `"text"` 전환. 기존 카드/모달에서 쓰던 인라인 SVG 아이콘 패턴을 그대로 재사용.
- **로딩 상태**: 기존 패턴(버튼 `disabled` + 문구 전환)을 회원가입/재설정/OAuth 등 새 폼에도 동일하게 적용.
- **접근성**: 모든 `input`에 연결된 `<label htmlFor>`(현재도 라벨은 있지만 `htmlFor`/`id` 연결은 확인 필요), 에러·안내 메시지에 `role="alert"` 또는 `aria-live="polite"`, 필수 필드에 `aria-required="true"`.

### 2.6 계정 관리 (인증 후, `/account`)

- **비밀번호 변경**: 로그인 상태에서 `supabase.auth.updateUser({ password })`.
- **이메일 변경**: `supabase.auth.updateUser({ email })`. Supabase의 "Secure email change" 설정이 켜져 있으면 기존 이메일·새 이메일 양쪽 모두에서 확인이 필요할 수 있다 — 설정값 확인 후 UX에 반영.
- **회원 탈퇴**: 클라이언트 SDK로는 사용자가 자기 자신을 삭제할 수 없다. `auth.admin.deleteUser(id)`는 `service_role` 키가 필요한 관리자 API라, **클라이언트에는 절대 노출할 수 없다**(기존 원칙 그대로 유지). 별도의 서버리스 함수(Vercel Function 또는 Supabase Edge Function)를 하나 세워, 로그인된 사용자의 JWT로 본인 확인 후 서버 쪽에서만 `service_role`로 삭제를 수행하는 구조가 필요하다 — 이 프로젝트에 아직 없는 새로운 배포 단위이므로 Phase 5에서 별도로 검토한다.
- **프로필**: 현재 DB 스키마엔 프로필 테이블이 없다. `auth.users`의 `user_metadata`를 쓸지, 별도 `profiles` 테이블을 새로 만들지는 Phase 5에서 실제 필요한 필드(표시 이름 등)가 정해지면 결정한다.

---

## 3. 페이지/라우팅 구조

> #202(2026-11-23)에서 아래 분리안대로 `/login`·`/signup`을 나눴다. 둘은 `app/(entry)/` 묶음의 같은 틀과 같은 `LoginForm`을 쓴다. 아래는 분리 전 검토 기록이다.

당시에는 `/login` 한 페이지가 로그인·회원가입을 토글로 겸했다. 기능이 늘어나면(비밀번호 확인, 약관 동의, 강도 표시 등) 한 폼 안에서 모드 전환으로 다 처리하기엔 복잡도가 커진다. 아래는 분리안 제안이며, 실제로 나눌지·어디까지 나눌지는 구현 착수 전 별도로 논의한다.

| 경로 | 역할 | 접근 조건 | 비고 |
| --- | --- | --- | --- |
| `/login` | 로그인 전용 | 비로그인 상태만(로그인 상태로 접근 시 `/`로) | 현재 `LoginForm`의 로그인 모드만 남기고, 회원가입은 `/signup`으로 분리 |
| `/signup` | 회원가입 전용 | 비로그인 상태만 | 비밀번호 확인/강도/약관 동의 등 회원가입 전용 필드가 늘어나므로 분리 이점이 큼 |
| `/reset-password` | 비밀번호 재설정 이메일 요청 | 비로그인 상태만(로그인 상태에서의 접근 허용 여부는 논의) | 이메일 입력 → 발송 완료 안내만 있는 단순 폼 |
| `/update-password` | 재설정 링크 클릭 후 새 비밀번호 설정 | **일반 로그인이 아닌 "복구 세션"** 필요 | `AuthGuard`로 감싸지 않고, 페이지 자체가 `authStore.status==='recovering'`을 직접 구독해 가드한다 — 구체적인 설계는 §6 Phase 3(§6.3.2~§6.3.4)에서 확정 |
| `/account` | 계정 관리(비밀번호/이메일 변경, 탈퇴, 프로필) | 로그인 필수 | 기존 `AuthGuard`로 그대로 감쌀 수 있음 — 비밀번호/이메일 변경/탈퇴의 구체적 설계는 §6 Phase 5(§6.5.1~§6.5.7)에서 확정 |

- 페이지를 나누더라도 로그인 ↔ 회원가입 사이 전환 링크("계정이 없으신가요? 회원가입")는 유지해 사용성을 지금과 동등하게 맞춘다.
- 리다이렉트 소유권 원칙(§1)은 페이지가 나뉘어도 유지한다 — 각 페이지는 여전히 `status` 변화를 지켜보는 단일 지점에서만 다음 화면으로 이동시킨다.

---

## 4. 에러 처리 정책

### 4.1 현재 → 확장 매핑 표

| 상황 | Supabase 에러 원문(예시) | 한글 문구 | 비고 |
| --- | --- | --- | --- |
| 이메일/비밀번호 불일치 | `Invalid login credentials` | 이메일 또는 비밀번호가 올바르지 않습니다. | 기존 |
| 중복 가입 | `User already registered` | 이미 가입된 이메일입니다. 로그인을 이용해주세요. | 기존 |
| 비밀번호 형식 오류 | `Password should be at least 6 characters` | 비밀번호는 6자 이상이어야 합니다. | 기존, 길이는 `MIN_PASSWORD_LENGTH` 참조라 문구도 항상 그 값과 일치 |
| 이메일 형식 오류 | `Unable to validate email address: invalid format` | 이메일 형식이 올바르지 않습니다. | 기존 |
| 이메일 미인증 상태로 로그인 시도 | `Email not confirmed` | 이메일 인증이 완료되지 않았습니다. 메일함을 확인해주세요. | 신규 — 재전송 버튼(§2.3)과 연결하면 좋음 |
| 요청 과다(rate limit) | `For security purposes, you can only request this after N seconds` | 잠시 후 다시 시도해주세요. | 신규 — 개발 중 반복 회원가입 테스트로 실제 겪었던 케이스, 남은 대기시간을 원문에서 파싱해 보여주면 더 친절 |
| 재설정/초대 링크 만료·무효 | `Email link is invalid or has expired` | 링크가 만료됐거나 잘못됐습니다. 다시 요청해주세요. | 신규 (§2.3 비밀번호 재설정) |
| OAuth 로그인 실패/취소 | provider별 상이 | 구글 로그인에 실패했습니다. 다시 시도해주세요. | 신규 (§2.4) |
| 네트워크 오류 | 요청 자체가 실패(throw), Supabase 에러 객체가 아님 | 네트워크 연결을 확인한 뒤 다시 시도해주세요. | 신규 — 현재 `LoginForm`은 `signIn`/`signUp`의 `{error}` 반환만 다루고 있어, fetch 자체가 실패하는 경우(오프라인 등)에 대한 try/catch가 없다. 구현 시 반드시 보강 |
| 그 외 | - | 요청 처리 중 문제가 발생했습니다. 잠시 후 다시 시도해주세요. | 기존 catch-all 유지 |

### 4.2 매칭 방식 개선 검토

현재 `getFriendlyErrorMessage`는 에러 메시지 **원문 문자열의 부분 일치**(`includes()`)로 분기한다. Supabase가 메시지 문구를 바꾸면 조용히 매칭이 깨질 수 있다. 최신 supabase-js의 `AuthError`는 `error.code`(예: `invalid_credentials`, `user_already_exists`, `email_not_confirmed`)를 함께 제공하므로, 매칭 기준을 문자열 `includes()`에서 `error.code` 기반으로 옮기는 리팩터를 Phase 2에서 함께 검토한다 — 이번 문서에서 방식을 확정하지는 않는다.

---

## 5. Supabase 설정 체크리스트

- [ ] **이메일 템플릿**: Confirm signup / Reset password / Change Email Address 각각 한국어로 커스터마이징. 링크가 실제 Vercel 프로덕션 도메인을 가리키는지 확인(Site URL 기반으로 생성됨). **Reset password 템플릿은 `redirectTo`(`/update-password`)를 실제로 반영하는지 특히 확인** — Confirm signup과 목적지가 다르다(§6 Phase 3 §3.5).
- [ ] **Site URL**: 프로덕션 도메인으로 정확히 설정 — 이메일 링크·OAuth 콜백의 기본 리다이렉트 근거가 된다.
- [ ] **Additional Redirect URLs**: `http://localhost:3000`(로컬 개발용)과 필요 시 Vercel 프리뷰 도메인을 함께 등록. `/update-password` 경로까지 허용 목록에 포함되는지 확인(정확한 URL만 허용하는 설정이면 경로까지 명시 필요). 누락 시 로컬에서 비밀번호 재설정·OAuth 콜백이 실패한다.
- [ ] **Google OAuth**: Google Cloud Console에서 OAuth 클라이언트 생성(승인된 리디렉션 URI = Supabase가 제공하는 콜백 URL) → Supabase 대시보드에 Client ID/Secret 등록 → 자동 계정 연결 옵션 확인(§2.4).
- [ ] **비밀번호 정책**: 최소 길이가 프론트(`MIN_PASSWORD_LENGTH=6`)와 Supabase 대시보드 설정이 일치하는지 확인. 강도 정책(문자 조합 요구 등)을 서버 쪽에도 걸지 결정.
- [ ] **Rate limit**: 회원가입/재설정 요청 관련 기본 제한값 확인 — 개발 중 반복 테스트로 걸렸던 적이 있어(§4.1) 실사용 시에도 사용자 경험에 영향을 줄 수 있다.
- [ ] **Secure email change**: 이메일 변경 시 신규/기존 주소 양쪽 확인을 요구할지 결정(§2.6).
- [ ] **`service_role` 키**: 회원 탈퇴 기능(§2.6) 구현 시에도 클라이언트 번들에 절대 포함되지 않도록 — Supabase Edge Function 환경변수(`SUPABASE_SERVICE_ROLE_KEY`, Supabase가 자동 주입)로만 존재해야 한다. 상세 설계는 §6 Phase 5(§6.5.4).
- [ ] **`applications` 테이블의 `user_id` FK ON DELETE 동작**: `auth.users` 삭제 시 연관 `applications` 행이 자동으로 함께 삭제(`CASCADE`)되는지 실제 스키마에서 확인 — 아니라면 회원 탈퇴 Edge Function이 직접 정리하거나 마이그레이션으로 `CASCADE`를 추가해야 한다(§6.5.4).
- [ ] **flowType/detectSessionInUrl**: 비밀번호 재설정·OAuth를 붙이는 시점에 supabase-js 기본값(§1)이 이 앱의 클라이언트 전용(Proxy 지연 초기화, SSR 없음) 구조와 맞는지 재확인. 필요하면 `createClient` 옵션에 명시적으로 설정.

---

## 6. Phase 계획 (구현 순서)

각 Phase는 앞 Phase의 완료를 전제하지 않는 한 독립적으로 착수 가능하도록 최대한 쪼갰다. 예외는 명시.

### Phase 1 — 회원가입 강화
- 범위: 비밀번호 확인, 비밀번호 강도 표시, 약관/개인정보 동의 체크, 필드별 실시간(blur) 검증.
- 의존성: 약관·개인정보처리방침 문서가 먼저 준비돼야 동의 체크박스에 실제 링크를 걸 수 있다(문서 자체는 이 Phase의 범위 밖).
- 기존 구조 영향: `LoginForm`(또는 §3에 따라 분리된 `/signup`)의 검증 로직만 확장 — `authStore`/`AuthGuard`/리다이렉트 소유권은 변경 없음.

### Phase 2 — 로그인 강화
- 범위: 에러 매핑 확장(§4), Remember me, 비밀번호 표시/숨김 토글, 비밀번호 재설정 "진입 링크"만 추가(실제 재설정 플로우는 Phase 3).
- 의존성: Phase 1과 독립적으로 진행 가능.
- 기존 구조 영향: Remember me 구현 시 `src/lib/supabase.ts`의 싱글턴 클라이언트 초기화 방식을 건드리게 되므로, 지연 초기화(Proxy) 패턴과 어떻게 공존시킬지 별도 설계가 필요하다.

### Phase 3 — 비밀번호 관리
- 범위: `/reset-password`, `/update-password` 페이지 신설(§3), 비밀번호 재설정 전체 플로우, 이메일 확인 재전송.
- 의존성: §5의 이메일 템플릿·Redirect URL 설정이 먼저 돼 있어야 실제로 동작을 확인할 수 있다.
- 기존 구조 영향: `authStore`에 `'recovering'` 상태를 추가하고(§6.3.2), `AuthGuard`·`LoginForm`의 리다이렉트 분기를 확장한다. 리다이렉트 소유권 원칙(§1) 자체는 유지된다 — 이동시키는 지점이 늘어나는 게 아니라, 기존 단일 지점들이 `'recovering'` 케이스까지 함께 판단하도록 넓어질 뿐이다. 이번 Phase에서 가장 설계 난도가 높은 부분.

#### 6.3.1 전체 흐름

| 단계 | 화면/트리거 | 상태·호출 |
| --- | --- | --- |
| 1 | `/login`에서 "비밀번호를 잊으셨나요?" 클릭 | 페이지 이동만, 호출 없음 |
| 2 | `/reset-password`에서 이메일 입력 | 로컬 폼 상태만 |
| 3 | 제출 | `supabase.auth.resetPasswordForEmail(email, { redirectTo: '<Site URL>/update-password' })` |
| 4 | 성공 응답 | "가입된 이메일이면 재설정 링크를 보내드렸습니다" 같은 중립적 안내만 표시(§6.3.6 엣지케이스 5 — 이메일 존재 여부를 노출하지 않는다). 로그인 화면으로 자동 이동하지 않고 이 안내에 머문다 |
| 5 | 사용자가 메일의 링크 클릭 | 브라우저가 `<Site URL>/update-password#access_token=...&type=recovery`(implicit flow 기준, §1의 flowType 기본값 전제)로 이동 |
| 6 | 페이지 로드 시 supabase-js가 URL의 토큰을 자동 감지 | 세션이 내부적으로 생성되고 `onAuthStateChange`가 `'PASSWORD_RECOVERY'` 이벤트로 알린다 — **`'SIGNED_IN'`이 아니라 이 전용 이벤트로 온다는 것이 이 설계 전체의 전제**(§6.3.2에서 검증 필요성 명시) |
| 7 | `AuthProvider`가 이벤트를 받아 `authStore.setRecovering(session)` 호출 | `status`가 `'recovering'`으로 전환 |
| 8 | `/update-password`가 `status==='recovering'`일 때만 새 비밀번호 폼을 보여줌 | 새 비밀번호 + 확인 입력. Phase 1의 강도 표시·검증 로직(`authValidation`/`passwordStrength`) 재사용 |
| 9 | 제출 | `supabase.auth.updateUser({ password })` |
| 10 | 성공 | §6.3.2 "완료 후 처리"에 따라 로그아웃 후 `/login`으로 이동 + "비밀번호가 변경됐습니다. 새 비밀번호로 로그인해주세요" 안내 |

#### 6.3.2 복구 세션 처리 (핵심)

**확정 제안: `authStore.status`에 `'recovering'`을 추가한다.**

```ts
// src/store/authStore.ts (설계 — 코드는 다음 단계)
export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'recovering';

interface AuthState {
  status: AuthStatus;
  session: Session | null;
  setSession: (session: Session | null) => void; // 기존 — 일반 로그인/로그아웃/세션 갱신용
  setRecovering: (session: Session) => void;      // 신규 — PASSWORD_RECOVERY 이벤트 전용
  completeRecovery: () => void;                   // 신규 — updateUser 성공 후 복구 세션을 명시적으로 종료
}
```

**왜 `session` 유무만으로는 판단할 수 없는가**: 복구 세션은 일반 로그인 세션과 구조가 동일한 JWT다. Supabase는 "이 세션이 복구용이었다"는 사실을 세션 객체 자체에 지속적으로 남겨두지 않는다 — 유일한 신호는 `onAuthStateChange`가 딱 한 번 쏘는 `'PASSWORD_RECOVERY'` 이벤트뿐이다. 그래서 이 신호를 **그 순간에 잡아서 store에 기록**해야 하며, `session` 값만 보고 사후에 "이게 복구 세션이었는지"를 재구성할 수 없다.

**`AuthProvider` 쪽 처리**:

```ts
// src/components/auth/AuthProvider.tsx (설계)
const unsubscribe = onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY' && session) {
    setRecovering(session);
    return;
  }
  setSession(session);
});
```

**핵심 경쟁 상태와 그 방지책**: `AuthProvider`는 `onAuthStateChange` 구독과 별개로 마운트 시 `getSession()`도 호출해 새로고침 후 세션을 복원한다(§1). 문제는 — `/update-password`가 로드된 시점에 복구 세션은 이미 브라우저에 저장돼 있으므로, `getSession()`이 이 세션을 "그냥 평범한 세션"으로 반환할 수 있다는 점이다. `getSession()`의 콜백이 그대로 `setSession(session)`을 부르면, 방금 `'PASSWORD_RECOVERY'`로 세팅해둔 `status: 'recovering'`이 `'authenticated'`로 **덮어써질 위험**이 있다(두 비동기 호출의 완료 순서는 보장되지 않는다) — 사용자가 걱정한 "authenticated로 자동 전환"이 바로 이 경로에서 생긴다.

방지책은 **store 쪽에서 상태 전이 규칙을 강제**하는 것이다 — `AuthProvider`의 호출 순서에 의존하지 않는다:

```ts
setSession: (session) => {
  set((state) => {
    // 복구가 진행 중일 때는 일반 setSession 호출(예: getSession() 부트스트랩)이 들어와도
    // status를 되돌리지 않는다. 복구 상태를 벗어나는 유일한 통로는 completeRecovery()뿐이다.
    if (state.status === 'recovering') {
      return { session };
    }
    return { session, status: session ? 'authenticated' : 'unauthenticated' };
  });
},

setRecovering: (session) => set({ session, status: 'recovering' }),

completeRecovery: () => set({ status: 'unauthenticated', session: null }),
```

이렇게 하면 `getSession()`과 `onAuthStateChange('PASSWORD_RECOVERY')`가 어느 순서로 도착하든 최종 `status`는 항상 `'recovering'`으로 수렴한다.

> **검증 필요(구현 시)**: 이 설계는 "복구 링크를 열면 `onAuthStateChange`가 `'SIGNED_IN'`이 아니라 `'PASSWORD_RECOVERY'`만 쏜다"는 supabase-js의 동작을 전제로 한다. 이 동작은 버전에 따라 미묘하게 달라질 수 있으므로, Phase 3 착수 시 실제 설치된 `@supabase/supabase-js` 버전으로 반드시 재현 테스트해 확인한다. **대안**: 만약 `'SIGNED_IN'`도 함께(또는 대신) 온다면, 이벤트 타입만으로 구분하지 말고 URL의 해시 파라미터(`type=recovery`)를 함께 확인해 보강한다.

**`AuthGuard` 동작 확장**:

```ts
// src/components/auth/AuthGuard.tsx (설계)
useEffect(() => {
  if (status === 'unauthenticated') {
    router.replace(`/login${search}`);
  } else if (status === 'recovering') {
    router.replace('/update-password');
  }
}, [status, router]);

if (status === 'authenticated') {
  return <>{children}</>;
}
// loading / unauthenticated(리다이렉트 중) / recovering(리다이렉트 중) — 모두 로딩 화면만
```

즉 `AuthGuard`가 감싸는 보호 라우트(`/`)는 `'recovering'`을 `'authenticated'`로 인정하지 않고 무조건 `/update-password`로 돌려보낸다 — 새 비밀번호를 아직 정하지 않은 상태로 보드에 들어갈 수 없다.

**`/update-password` 페이지 자체의 가드**:
- `status==='recovering'`: 새 비밀번호 폼을 보여준다.
- `status==='loading'`: 로딩만 표시한다(아직 `onAuthStateChange`/`getSession`이 끝나지 않았을 수 있다 — 성급하게 "유효하지 않은 접근"을 띄우면 정상 흐름에서도 화면이 깜빡일 수 있다).
- `status==='authenticated' | 'unauthenticated'`: "유효하지 않거나 만료된 링크입니다" 안내 + `/reset-password`로 다시 요청하는 링크. 다만 `loading`에서 여기로 곧장 떨어지는 정상 케이스와 "진짜 잘못된 접근"을 구분하기 위해, 페이지 마운트 시 `window.location.hash`에 `type=recovery` 등 복구 관련 파라미터가 남아있는지도 함께 확인해, 있다면 이벤트 처리가 아직 안 끝난 것으로 보고 조금 더 기다리는 것을 권장한다(§6.3.6 엣지케이스 3과 연결).

**완료 후 처리(확정 제안): 로그아웃 후 재로그인 요구.**

`updateUser({ password })` 성공 직후, 복구 세션은 기술적으로 이미 유효한 로그인 세션이라 그대로 보드로 보낼 수도 있다(대안 — 마찰이 적다). 하지만:
- 재설정 링크는 이메일함에 남아있고 전달·공유될 수 있다 — 링크를 연 사람이 계정 소유자와 다를 가능성을 고려하면, 새 비밀번호 설정 직후 세션을 자동으로 이어가는 것보다 **명시적으로 종료하고 새 비밀번호로 다시 로그인하게 하는 쪽이 안전**하다.
- 방금 입력한 새 비밀번호를 잘못 기억/오타 냈는지 즉시 확인하는 효과도 있다(재로그인 자체가 검증 단계가 된다).

그래서 `updateUser` 성공 시 `signOut()` → (그로 인해 발생하는 `onAuthStateChange`가 `setSession(null)`을 부르며 자연히 `'unauthenticated'`로 정리되지만, 안전망으로 `completeRecovery()`도 함께 호출) → `/login`으로 이동 + "비밀번호가 변경됐습니다. 새 비밀번호로 로그인해주세요" 안내를 표시한다. 리다이렉트는 여기서도 기존 원칙대로 단일 지점(이 성공 처리 로직)에서만 수행한다.

#### 6.3.3 이메일 확인 재전송

- Phase 2에서 `getFriendlyErrorMessage`가 `Email not confirmed`를 "...메일함에서 확인 메일을 확인해주세요. (인증 메일 재전송 기능은 곧 추가될 예정입니다)"로 매핑해뒀다(§4). Phase 3에서 이 placeholder를 실제 동작으로 채운다.
- 위치: 로그인 시도가 이 에러로 실패했을 때, 에러 메시지 바로 아래 "인증 메일 재전송" 버튼을 보여준다. 별도 페이지를 만들지 않는다 — 로그인 실패라는 맥락에서 바로 이어지는 동작이라 `LoginForm` 안에 두는 게 자연스럽다.
- 호출: `supabase.auth.resend({ type: 'signup', email })`.
- 구현에 필요한 작은 구조 변경: 현재 `errorMessage`는 번역된 문자열 하나만 들고 있어서 "이 에러가 email-not-confirmed 케이스였는지"를 잃어버린다. 재전송 버튼을 조건부로 보여주려면 에러의 "종류"도 함께 들고 있어야 한다 — 예를 들어 `getFriendlyErrorMessage`가 문자열 대신 `{ message: string; kind: 'email-not-confirmed' | 'other' }`를 반환하도록 최소 확장하고, `LoginForm`은 `errorKind==='email-not-confirmed'`일 때만 재전송 버튼을 렌더링한다.
- 재전송 버튼도 자체 로딩/완료 상태("재전송했습니다" 안내)와 §5의 rate limit 정책의 영향을 받는다 — 짧은 시간에 반복 클릭하면 Supabase가 요청 과다 에러를 돌려줄 수 있으므로, 클릭 후 버튼을 잠시 비활성화한다.

#### 6.3.4 페이지/라우팅

| 경로 | 역할 | 접근 조건 | 비고 |
| --- | --- | --- | --- |
| `/reset-password` | 재설정 이메일 요청 | 제한 없음(비로그인/로그인 모두 접근 가능, `AuthGuard` 미적용) | 이메일 입력 → 제출 → 중립적 안내(§6.3.6 엣지케이스 5) |
| `/update-password` | 새 비밀번호 설정 | `status==='recovering'`일 때만 폼 렌더링, 그 외엔 안내 화면(§6.3.2) | `AuthGuard`로 감싸지 않는다 — `AuthGuard`의 "인증됨=보드 허용" 규칙과 이 페이지의 "recovering만 허용" 규칙이 반대이기 때문에, 페이지 자체가 `status`를 직접 구독해 자체 가드를 구현한다 |

§3(페이지/라우팅 구조)의 `/update-password` 행에 있던 "AuthGuard로 감싸지 않거나 복구 세션을 별도로 처리하는 로직이 필요하다"는 서술은 이 절의 설계로 구체화됐다 — **감싸지 않고, 페이지 자체가 `status`를 직접 판단한다**로 확정.

#### 6.3.5 Supabase 설정 체크리스트 (선행)

§5의 다음 항목들을 이 Phase에 맞춰 더 구체화한다(전체 체크리스트는 §5 참고 — 여기서는 비밀번호 재설정에 직접 관련된 부분만):

- **Reset Password 이메일 템플릿의 링크**가 `{{ .RedirectTo }}`(또는 대시보드가 제공하는 동등한 변수)를 실제로 사용해서, `resetPasswordForEmail(email, { redirectTo })`로 넘긴 `/update-password` URL로 정확히 연결되는지 대시보드에서 템플릿 원문을 직접 확인한다 — 템플릿이 `redirectTo`를 무시하고 고정 경로로 가게 설정돼 있으면 이 문서의 흐름 전체가 깨진다.
- **Confirm signup과 Reset password는 redirect 목적지가 다르다**: 회원가입 확인 메일의 링크는 Site URL 루트나 로그인 화면으로 보내 일반 세션(또는 세션 없음) 상태가 되면 그만이지만, 재설정 메일의 링크는 반드시 `/update-password`로 가야 `'PASSWORD_RECOVERY'` 처리가 이어진다. 두 템플릿을 같은 값으로 설정하지 않도록 주의.
- **Additional Redirect URLs**에 `/update-password`를 포함하는 패턴이 등록돼 있는지 확인(정확한 URL만 허용하는 설정이면 `.../update-password`까지 명시해야 하고, 와일드카드(`/**`)를 허용하는 설정이면 도메인만으로 충분한지 실제로 확인).

#### 6.3.6 엣지 케이스

1. **링크 만료**: Supabase 재설정 링크는 발급 후 일정 시간(기본값은 대시보드에서 확인·조정 가능) 후 만료된다. 만료된 링크를 열면 세션이 생성되지 않아 `'PASSWORD_RECOVERY'` 이벤트도 발생하지 않는다 — `/update-password`는 `status`가 결국 `'unauthenticated'`로 남아 자연스럽게 "유효하지 않거나 만료된 링크" 안내로 이어진다. 더 친절하게 하려면 URL에 Supabase가 붙이는 에러 파라미터(`error_description` 등)를 파싱해 "만료"와 "잘못된 링크"를 구분해 보여줄 수 있다(§4 "재설정/초대 링크 만료·무효" 매핑과 연결) — 1차 구현 범위에는 필수는 아님.
2. **이미 사용된 링크**: 재설정 링크는 1회성이다. 재사용 시도는 만료와 동일하게 처리된다(위와 같은 안내 경로).
3. **복구 도중 이탈/새로고침**: `/update-password`에서 새 비밀번호를 입력하지 않고 새로고침하면, `AuthProvider`가 다시 마운트되며 `getSession()`이 이미 저장된 복구 세션을 "평범한 세션"으로 돌려줄 수 있다 — 이 시점엔 `'PASSWORD_RECOVERY'` 이벤트가 다시 발생한다는 보장이 없다(그 이벤트는 "URL의 토큰을 막 처리했을 때" 한 번 쏘는 신호에 가깝다). 즉 **새로고침하면 recovering 상태를 잃고 로그인 화면으로 튕길 위험이 남는다.** 1차 구현에서는 이를 알려진 제약으로 남기고("새로고침하면 링크를 다시 열어야 할 수 있음"), 실사용 중 문제가 크면 `sessionStorage`에 "복구 진행 중" 플래그를 별도로 남겨 새로고침에도 버티게 하는 보강을 고려한다(대안, 이번 설계에서 확정하지 않음).
4. **복구 세션인데 `/update-password`가 아닌 곳(`/`, `/login`) 접근**: 보호 라우트(`/`)는 `AuthGuard`가 `'recovering'`을 감지해 `/update-password`로 돌려보낸다(§6.3.2). `/login`은 `AuthGuard`로 감싸지 않으므로, `LoginForm`의 기존 리다이렉트 `useEffect`(현재는 `status==='authenticated'`만 봄)에 `status==='recovering'`일 때 `/update-password`로 보내는 분기를 추가해야 한다 — 리다이렉트 소유권은 여전히 이 하나의 effect가 유지한다.
5. **가입되지 않은 이메일로 재설정 요청**: Supabase는 계정 존재 여부를 노출하지 않기 위해 보통 미가입 이메일에도 에러 없이 "성공"처럼 응답한다(사용자 열거 공격 방지). `/reset-password`는 이 정책을 그대로 따라 "가입된 이메일이면 재설정 메일을 보내드립니다" 같은 중립적 문구를 쓰고, 실제 이메일 존재 여부로 문구를 분기하지 않는다.

### Phase 4 — 소셜 로그인 (구글)
- 범위: 구글 로그인 버튼, OAuth 콜백 처리.
- 의존성: §5의 Google OAuth 클라이언트 등록이 선행돼야 한다.
- 기존 구조 영향: 없음(신규 진입 경로 추가) — 단, 계정 자동 연결 정책에 따라 `getFriendlyErrorMessage`류의 에러 매핑에 OAuth 관련 케이스 추가 필요.

### Phase 5 — 계정 관리
- 범위(이번 상세 설계): `/account` 페이지, 비밀번호 변경, 이메일 변경, 회원 탈퇴. **프로필은 이번 상세 설계에서 제외** — 스키마 결정(§2.6)이 먼저 필요해 범위를 분리했다.
- 의존성: 회원 탈퇴는 이 프로젝트에 아직 없는 서버리스 함수 인프라(Supabase Edge Function)가 새로 필요하다 — 비밀번호/이메일 변경과 별도로 인프라 준비부터 시작해야 한다(§6.5.4).
- 기존 구조 영향: `/account` 자체는 `AuthGuard`를 그대로 재사용해 신규 페이지만 추가하면 된다 — `authStore`/리다이렉트 소유권 구조는 바뀌지 않는다. 탈퇴 완료 후 로그아웃 처리만 기존 `signOut()`을 재사용한다.

#### 6.5.1 계정 페이지 구조

- 경로: `/account`. `AuthGuard`로 감싼다(로그인 필수) — 별도 가드 로직이 필요했던 `/update-password`(§6.3.4)와 달리 `/account`는 "인증됨=허용"이 그대로 맞으므로 기존 `AuthGuard`를 수정 없이 재사용한다.
- 섹션 3개, 위험도 순으로 배치:
  1. 비밀번호 변경(§6.5.2)
  2. 이메일 변경(§6.5.3)
  3. 회원 탈퇴 — "위험 구역"으로 시각적으로 분리(예: `status-rejected` 톤의 테두리/배경으로 다른 두 섹션과 구분, 페이지 맨 아래 배치) — 실수로 다른 설정과 헷갈려 누르지 않도록.
- 진입점: `HeaderActions`(`src/components/header/HeaderActions.tsx`)에 버튼을 하나 추가한다. 현재 버튼들(복사/공유/지원추가/로그아웃)과 같은 줄, 로그아웃 버튼 바로 앞에 "계정 설정" 버튼을 추가하고 `/account`로 이동시킨다 — 기존 버튼과 같은 보더 스타일(`border-card-border`)을 그대로 써서 새 컴포넌트를 만들지 않고 자연스럽게 끼워 넣는다. 드롭다운 메뉴 같은 새 UI 패턴은 도입하지 않는다(범위 최소화).

#### 6.5.2 비밀번호 변경

- 호출: `supabase.auth.updateUser({ password })`.
- **현재 비밀번호 재확인 — 확정 제안: 요구한다.** `updateUser`는 API 차원에서 현재 비밀번호를 요구하지 않는다(이미 유효한 세션이 있으면 그것으로 충분하다고 간주한다). 하지만 세션이 탈취되거나(XSS, 공용 PC에 로그인 상태로 방치 등) 잠깐 자리를 비운 사이 제3자가 접근하면, 재확인 없이 비밀번호를 그대로 바꿔 계정을 탈취/잠금할 수 있다. 그래서 새 비밀번호를 받기 전에 **현재 비밀번호를 한 번 더 입력받아 확인**한다.
  - Supabase SDK엔 "비밀번호만 검증"하는 전용 API가 없으므로, 현재 로그인 이메일 + 입력받은 현재 비밀번호로 `supabase.auth.signInWithPassword(...)`를 다시 호출해 성공 여부로 검증한다(재로그인처럼 보이지만 실제로는 "확인" 용도). 성공해야만 이어서 `updateUser({ password: newPassword })`를 호출한다.
  - 이 재확인은 **이메일/비밀번호(email) identity가 있는 계정에만** 적용한다 — 구글 전용 계정에는 확인할 기존 비밀번호가 없다(§6.5.7 엣지케이스 3).
- 새 비밀번호 입력 UI는 Phase 1의 `PasswordStrengthMeter`/`getConfirmPasswordError`와 비밀번호 보기 버튼을 재사용(새 비밀번호 + 새 비밀번호 확인 2필드, 강도 표시). #205부터 보기 버튼은 공통 `PasswordField`(`components/ui/TextField.tsx`)에 들어 있다.
- 성공 후: 폼을 초기화하고 "비밀번호가 변경됐습니다" 안내만 표시(페이지 이동 없음 — 이미 `/account`에 있고 세션은 그대로 유효하다). 로그아웃을 강제하지 않는다 — §6.3.2의 "재설정 후 로그아웃"은 **복구 세션**(누가 열었을지 알 수 없는 이메일 링크발 세션)에 대한 조치였지만, 여기서는 이미 현재 비밀번호로 재확인까지 마친 "확실히 본인" 세션이라 성격이 다르다.

#### 6.5.3 이메일 변경

- 호출: `supabase.auth.updateUser({ email: newEmail })`.
- **"Secure email change" 설정에 따라 흐름이 달라진다**(§5 체크리스트):
  - 켜져 있으면(권장): 기존 이메일·새 이메일 **양쪽 모두**에 확인 메일이 발송되고, 둘 다 확인해야 변경이 완료된다.
  - 꺼져 있으면: 새 이메일 쪽 확인만으로 변경된다.
  - 착수 시점에 실제 대시보드 설정값을 확인해 안내 문구를 그에 맞게 쓴다(예: "새 이메일과 기존 이메일 양쪽에서..." vs "새 이메일에서...").
- 흐름: `/account`에서 새 이메일 입력·제출 → `updateUser({ email })` 호출 → **이 시점엔 아직 이메일이 바뀌지 않는다** → "확인 대기 중" 안내로 전환 → 사용자가 메일함에서 확인 링크 클릭 → Supabase가 서버 쪽에서 `auth.users.email`을 갱신 → 클라이언트는 이미 있는 세션 갱신 경로(`onAuthStateChange` → 기존 `setSession`)를 통해 새 이메일을 반영한다. **비밀번호 재설정과 달리 새로운 `authStore` 상태가 필요 없다** — 확인 링크를 열어도 "임시 세션"이 새로 발급되는 게 아니라 기존 로그인 세션의 이메일 필드가 갱신되는 것뿐이므로, `recovering`류의 특수 처리가 필요 없다.
- 확인 링크의 redirect 목적지: 별도 페이지를 만들 필요 없이 `/account`(또는 Site URL 루트)로 지정한다 — 확인 후 사용자는 이미 로그인된 상태이므로 그냥 앱으로 돌아오면 된다.
- 변경 대기 중임을 계속 보여줄 방법(참고, 확정 아님): 세션의 `user` 객체에 "대기 중인 새 이메일"이 안정적으로 노출되는지는 supabase-js 버전에 따라 달라질 수 있어 확인이 필요하다 — 확실한 대안은 제출 성공 시 그 값을 로컬 상태로 기억해두고 "OO으로 변경 확인 대기 중"이라고 세션 동안만 보여주는 것이다(새로고침하면 사라짐, 큰 문제는 아님).

#### 6.5.4 회원 탈퇴 (서버리스, 핵심)

**문제**: 계정 삭제(`supabase.auth.admin.deleteUser`)는 관리자 API라 `service_role` 키가 필요하다. `service_role`은 RLS를 완전히 우회하는 키라 클라이언트 번들에 절대 포함될 수 없다(탈취되면 전체 사용자 데이터가 노출된다) — 이 프로젝트 전반에서 지켜온 원칙 그대로다.

**해결(확정): Supabase Edge Function.**

Vercel Function도 기술적으로는 가능하지만 Edge Function을 확정하는 이유:
- `SUPABASE_SERVICE_ROLE_KEY`가 Supabase에 의해 Edge Function 실행 환경에 **자동으로 주입**된다 — Vercel 쪽에 별도로 같은 비밀을 복사해둘 필요가 없다(비밀이 존재하는 곳이 하나 늘지 않는다).
- Supabase Edge Function은 `verify_jwt` 설정만으로 **요청의 Authorization 헤더가 유효한 Supabase JWT인지를 함수 코드 실행 전에 플랫폼이 먼저 검증**해준다 — 인증 안 된 요청은 함수 코드에 도달하지도 못하고 자동으로 거부된다. Vercel Function으로 만들면 이 검증을 직접 구현해야 한다.
- 클라이언트에서 호출도 `supabase.functions.invoke(...)`로 통일돼 있어, 별도 API 클라이언트/CORS 설정이 필요 없다.

**함수 설계 스케치**(코드는 다음 단계):

```ts
// supabase/functions/delete-account/index.ts (설계 스케치)
import { createClient } from 'jsr:@supabase/supabase-js@2';

Deno.serve(async (req) => {
  // verify_jwt=true(config.toml)이므로 여기 도달했다는 것 자체가 유효한 Supabase JWT를 가진
  // 요청이라는 뜻이다. 그래도 "누구인지"는 요청 본문이 아니라 그 JWT에서 서버가 직접 확인한다.
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return new Response(JSON.stringify({ error: '인증 정보가 없습니다.' }), { status: 401 });
  }

  const callerClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } } },
  );
  const {
    data: { user },
    error: getUserError,
  } = await callerClient.auth.getUser();

  if (getUserError || !user) {
    return new Response(JSON.stringify({ error: '인증 정보를 확인할 수 없습니다.' }), { status: 401 });
  }

  // service_role은 이 환경변수에만 존재한다 (Supabase가 Edge Function에 자동 주입, 별도 설정 불필요)
  const adminClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  // getUser()가 검증한 "요청자 본인의" id만 사용한다 — 요청 본문에 담긴 값은 절대 신뢰하지 않는다
  // (본문에 { userId } 같은 걸 받아서 그걸로 삭제하면, 임의의 남의 계정을 삭제시킬 수 있는 취약점이 된다).
  const { error: deleteError } = await adminClient.auth.admin.deleteUser(user.id);

  if (deleteError) {
    return new Response(JSON.stringify({ error: deleteError.message }), { status: 500 });
  }

  return new Response(JSON.stringify({ ok: true }), { status: 200 });
});
```

핵심 보안 포인트 두 가지(§6.5.5와 연결):
1. `service_role`을 쓰는 클라이언트(`adminClient`)는 함수 안에서만 만들어지고, 함수 밖(브라우저)으로는 절대 나가지 않는다.
2. 삭제 대상 `user.id`는 **요청을 보낸 클라이언트가 무엇을 주장하든 상관없이**, 서버가 JWT로부터 직접 확인한 값만 쓴다 — 클라이언트는 "나를 삭제해줘"라고만 말할 수 있고, "누구를 삭제할지"는 클라이언트가 결정할 수 없다.

**데이터 정리(`applications` 테이블)**: `applications.user_id`가 `auth.users(id)`를 참조하는 FK다(`docs/SUPABASE.md` §2). `auth.users` 행을 삭제했을 때 연관된 `applications` 행이 자동으로 함께 삭제(`ON DELETE CASCADE`)되는지는 **실제 적용된 스키마에서 확인이 필요하다**(설계 문서에 FK만 명시돼 있고 `ON DELETE` 동작은 명시되지 않았다 — §5 체크리스트에 추가):
- `CASCADE`가 걸려 있으면: `deleteUser` 한 번으로 끝난다. 가장 단순하고 원자적(atomic)이라 이 방식을 권장한다 — 마이그레이션으로 `ON DELETE CASCADE`를 추가하는 것을 1차 제안으로 삼는다.
- `CASCADE`가 아니면(예: 기본값 `NO ACTION`): `auth.users` 삭제 자체가 FK 위반으로 실패할 수 있다. 이 경우 Edge Function이 `adminClient.auth.admin.deleteUser` 호출 **전에** 같은 `adminClient`(또는 RLS를 통과하는 `callerClient`도 가능 — 어차피 본인 행만 지우므로)로 `applications` 테이블에서 `user_id = user.id`인 행을 먼저 삭제한 뒤 유저를 삭제하는 2단계 처리가 필요하다. 두 단계가 원자적이지 않다는 점(중간에 실패하면 지원 데이터만 지워지고 계정은 남는 등)은 알려진 한계로 남긴다.

**탈퇴 확인 UX — 확정 제안: "확인 문구 재입력".** 기존 지원 카드 삭제는 2단계 확인 버튼(한 번 클릭 → "정말 삭제할까요?" → 한 번 더 클릭)만으로 충분했지만(`EditApplicationForm`의 `isConfirmingDelete` 패턴), 계정 탈퇴는 되돌릴 수 없고 사용자의 전체 이력을 지우는 훨씬 무거운 작업이라 그 정도로는 부족하다고 판단한다. 계정 이메일(또는 "탈퇴" 같은 고정 문구)을 입력창에 그대로 입력해야만 탈퇴 버튼이 활성화되는 방식을 제안한다. 화면에는 "이 작업은 되돌릴 수 없으며, 모든 지원 내역이 함께 삭제됩니다" 같은 경고 문구를 명확히 둔다.

**완료 후 처리**: Edge Function이 `{ ok: true }`를 반환하면, 클라이언트는 (a) 로컬 지원 목록 초기화(`resetApplications`, 기존 로그아웃 처리와 동일하게 재사용), (b) `signOut()` 호출 — 이미 서버에서 계정이 삭제된 뒤라 `signOut()`의 서버 측 무효화 호출 자체가 에러를 반환할 수 있지만, 그 결과와 무관하게 로컬 세션/스토어는 확실히 정리한다(§6.5.7 엣지케이스 2), (c) `/login`으로 이동하며 "탈퇴가 완료됐습니다" 안내 — `?passwordUpdated=1`과 같은 패턴으로 `?accountDeleted=1` 같은 쿼리 신호를 재사용할 수 있다.

#### 6.5.5 보안 원칙 (재확인)

- `service_role` 키는 **Edge Function 환경변수에만** 존재한다. 클라이언트 코드, `.env.local`(웹앱 쪽), git 저장소 어디에도 들어가서는 안 된다 — 이 프로젝트가 지금까지 지켜온 원칙(§1, `NEXT_PUBLIC_SUPABASE_ANON_KEY`만 클라이언트에 둔다)의 연장선이다.
- 탈퇴 Edge Function은 **요청자 본인만** 자기 계정을 삭제할 수 있어야 한다 — `verify_jwt`로 인증 자체를 강제하고, 삭제 대상 id는 반드시 검증된 JWT에서 얻은 값만 쓴다(요청 본문의 `userId` 같은 클라이언트 제공 값은 신뢰하지 않는다). 이 두 가지가 §6.5.4 함수 설계의 핵심이다.
- 비밀번호 변경 전 현재 비밀번호 재확인(§6.5.2)도 큰 틀에서 같은 원칙이다 — "유효한 세션이 있다"는 것과 "지금 이 요청을 보낸 사람이 정말 계정 소유자다"는 것은 완전히 같지 않을 수 있다.

#### 6.5.6 라우팅/접근

| 경로 | 접근 조건 | 재인증(비밀번호 재확인 등) 필요 여부 |
| --- | --- | --- |
| `/account` | 로그인 필수(`AuthGuard`) | 페이지 진입 자체는 필요 없음 |
| 비밀번호 변경(섹션) | 로그인 필수 | **필요** — 현재 비밀번호 재확인(이메일 identity 있는 계정만, §6.5.2) |
| 이메일 변경(섹션) | 로그인 필수 | 불필요(대신 새/기존 이메일 확인 메일로 검증) |
| 회원 탈퇴(섹션) | 로그인 필수 | 재인증 대신 확인 문구 재입력으로 강한 의도 확인(§6.5.4) |
| 탈퇴 Edge Function | Supabase JWT 필수(`verify_jwt`) | 함수 자체가 JWT로 본인 확인(§6.5.4) |

#### 6.5.7 엣지 케이스

1. **이메일 변경 중 이탈**: 새 이메일 제출 후 확인 링크를 클릭하지 않고 이탈해도 아무 것도 깨지지 않는다 — 기존 이메일이 계속 유효한 상태로 남고, 변경은 무기한 "대기 중"으로 남는다(또는 Supabase 쪽 링크 만료 정책에 따라 자연히 소멸). 사용자가 나중에 다시 `/account`에 와서 새 이메일을 다시 제출하면 새 요청으로 덮어써진다고 가정한다(정확한 재시도 동작은 착수 시 확인).
2. **탈퇴 후 잔여 세션**: Edge Function이 성공적으로 계정을 지운 뒤에도, 클라이언트가 들고 있던 access token은 만료 전까지 형태상 "유효한 JWT"로 남아있을 수 있다(서명 자체는 계정 삭제와 무관하게 유효). §6.5.4의 "완료 후 처리"에서 클라이언트가 스스로 로그아웃 처리를 하는 이유가 이것이다 — 서버가 즉시 그 토큰을 무효화해주길 기다리지 않고, 클라이언트가 능동적으로 세션을 지운다. 만약 이 처리 없이 페이지를 닫아버리면, 다음에 그 브라우저가 만료 전 토큰으로 API를 호출할 때 `user_id`가 더 이상 존재하지 않아 RLS 조건(`auth.uid() = user_id`)에 걸리는 행이 하나도 없게 되어 사실상 빈 데이터로 보이거나 개별 요청이 실패하는 정도로 그친다 — 심각한 보안 문제로 이어지지는 않지만 UX가 지저분해지므로 명시적 로그아웃 처리를 권장한다.
3. **소셜 로그인(구글) 계정의 비밀번호 변경**: 이메일/비밀번호로 가입한 적 없이 구글로만 가입한 계정은 확인할 "현재 비밀번호" 자체가 없다. `user.identities`에 `provider === 'password'`(또는 동등한) 항목이 있는지로 판별해, 없으면 §6.5.2의 재확인 단계를 건너뛰고 화면 문구도 "비밀번호 변경" 대신 "비밀번호 설정"으로 바꾼다(구글 계정에 처음으로 이메일+비밀번호 로그인 수단을 추가하는 것이므로). Phase 4(소셜 로그인) 착수 후에만 실제로 발생하는 케이스이므로, Phase 4가 Phase 5보다 먼저 끝나 있어야 이 분기를 제대로 테스트할 수 있다.
4. **탈퇴 확인 문구를 틀리게 반복 입력**: 단순 UX 문제라 별도 설계는 필요 없다 — 버튼을 계속 비활성 상태로 두면 된다.


