# 모바일 로그인 소셜 토큰 검증 설계

- 날짜: 2027-01-01
- 브랜치: `dev-auth-mobile`
- 범위: `POST /auth/mobile-login`의 구글·네이버·카카오. 애플은 다음 작업에서 이어서 구현한다.

## 목적

앱이 보낸 ID를 쓰는 대신, 앱이 보낸 소셜 토큰을 서버가 제공사에 확인해서 `providerId`를 직접 얻는다. 웹에서 가입한 회원이 앱에서 같은 제공사로 로그인하면 같은 계정으로 이어져야 한다.

## API

`POST /auth/mobile-login`

| | 이전 | 이후 |
|---|---|---|
| 요청 | `{ provider: string, providerId: string }` | `{ provider: 'google' \| 'naver' \| 'kakao' \| 'apple', token: string }` |
| 응답 | `{ accessToken, refreshToken }` 또는 `{ temporal }` | 같음 |

| 상황 | 응답 |
|---|---|
| `provider`가 목록에 없음, `token` 누락, `providerId` 전송 | 400 |
| `apple` (구현 전까지) | 400 |
| 토큰이 잘못됐거나 만료됨, 우리 애플리케이션에서 발급한 토큰이 아님 | 401 |
| 제공사 응답 없음(5초) 또는 제공사 오류 | 502 |

## 제공사별 확인

| 제공사 | `token` | 확인 방법 | `providerId` |
|---|---|---|---|
| 구글 | ID 토큰 | `google-auth-library`로 서명, 만료, 발급자, `aud = GOOGLE_CLIENT_ID` 확인 | `sub` |
| 카카오 | access 토큰 | `GET https://kapi.kakao.com/v1/user/access_token_info`, `app_id = KAKAO_APP_ID` 확인 | `id` |
| 네이버 | access 토큰 | `GET https://openapi.naver.com/v1/nid/me` | `response.id` |

세 값 모두 웹 로그인(passport)이 저장하는 값과 같다. 회원 조회와 토큰 발급(`AuthService.loginUser`)은 바꾸지 않는다.

## 방식 비교

1. **기존 주소의 요청값을 바꾼다 (선택).** 앱이 출시 전이라 이전 요청 형식을 지원할 필요가 없다.
2. 새 주소를 만든다. 쓰지 않는 이전 주소가 남는다.
3. 앱에서도 웹 로그인 화면을 띄운다. 앱의 SDK 로그인을 버려야 하고, 로그인 후 앱으로 돌아오는 처리가 추가된다.

구글만 프로필 API 대신 ID 토큰을 검증한다. 구글 access 토큰으로 프로필을 조회하면 다른 애플리케이션이 받은 토큰도 통과하지만, ID 토큰은 `aud`로 우리 애플리케이션용인지 확인할 수 있다.

## 환경변수

- `KAKAO_APP_ID` (추가, 필수): 카카오 개발자 콘솔의 앱 ID(숫자). 없으면 서버가 켜지지 않으므로 배포 전에 서버 `.env`에 먼저 넣는다.

## 앱 변경

1. `mobile-login`에 `providerId` 대신 `token`을 보낸다.
   - 구글: `GoogleSignin.signIn()` 결과의 `data.idToken`. `webClientId`는 서버의 `GOOGLE_CLIENT_ID`와 같아야 한다.
   - 카카오: `loginWithKakaoAccount()` 결과의 `accessToken`
   - 네이버: `NaverLogin.login()` 결과의 `successResponse.accessToken`
2. 가입 완료(`POST /auth/sign-in`) 후 `mobile-login`을 다시 호출하지 않는다. `sign-in` 응답이 이미 로그인 쿠키를 내려주므로, 토큰 갱신 때처럼 쿠키에서 읽어 저장한다.

## 하지 않는 것

- 애플 로그인과 탈퇴 처리: 다음 작업
- 웹 로그인, `test/sign-in`, `verification/request` 변경

## 확인

- 단위 테스트: 제공사별 성공, 잘못된 토큰, 다른 애플리케이션의 토큰, 제공사 장애
- 배포 전 실기기: 한 사람이 웹과 앱에서 각각 로그인해 같은 계정으로 들어가는지 제공사마다 확인
