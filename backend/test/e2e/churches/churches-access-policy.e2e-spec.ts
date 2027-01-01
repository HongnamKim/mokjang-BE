/**
 * churches 도메인 접근 정책 표: /churches 엔드포인트마다 가드 구성(인증 → 사용자 → 교회 관리자/소유자 → 구독)을 표로 고정해,
 * 가드가 빠지거나 바뀌는 회귀를 잡는다. 행마다 생성되는 케이스는 test/support/access-policy.ts 참고.
 * (정상 동작·입력 검증·비즈니스 정책은 churches 도메인의 다른 테스트 파일에서 다룬다)
 */
import { useTestApp } from '../../support/app';
import { describeAccessPolicy } from '../../support/access-policy';

const getCtx = useTestApp();

/**
 * /churches — 교회 루트
 *
 * [접근 정책]
 * - ChurchReadGuard = AccessTokenGuard → ChurchManagerGuard (src/churches/guard/church-read.guard.ts)
 *   교회 관리자(소유자 포함)만 통과. 구독은 검사하지 않는다
 * - ChurchWriteGuard = AccessTokenGuard → UserGuard → ChurchOwnerGuard → SubscriptionGuard (src/churches/guard/church-write.guard.ts)
 *   교회 소유자만 통과하고, 구독이 유효해야 한다(status expired 아님, currentPeriodEnd 미경과, paymentSuccess true)
 *
 * [근거] src/churches/controller/churches.controller.ts, src/churches/guard/church-read.guard.ts,
 *   src/churches/guard/church-write.guard.ts, src/auth/guard/jwt.guard.ts, src/user/guard/user.guard.ts,
 *   src/permission/guard/church-manager.guard.ts, src/permission/guard/church-owner.guard.ts,
 *   src/subscription/guard/subscription.guard.ts
 */
describeAccessPolicy('churches 접근 정책', getCtx, [
  // GET /churches — 교회 목록 조회. 가드 없음 (운영 404 는 churches.controller.spec.ts 가 확인한다)
  {
    method: 'get',
    path: '/churches',
    guards: [],
    note: '개발용. 인증 없이 구독 정보까지 조회되며 운영에서는 404',
  },
  // POST /churches — 교회 생성. @UseGuards(AccessTokenGuard, UserGuard)
  {
    method: 'post',
    path: '/churches',
    guards: ['access', 'user'],
    note: 'access 토큰과 존재하는 사용자 필요(소유자·구독 검사 없음)',
  },
  // GET /churches/:churchId — 교회 단건 조회
  // @ChurchReadGuard() 와 @UseGuards(AccessTokenGuard, ChurchManagerGuard) 가 함께 붙어 같은 가드가 두 번 돈다(두 번째는 캐시를 타서 결과 같음)
  {
    method: 'get',
    path: '/churches/:churchId',
    guards: ['access', 'manager'],
    note: '교회 관리자(소유자 포함)만 조회. 구독 검사 없음',
  },
  // PATCH /churches/:churchId — 교회 정보 수정. @ChurchWriteGuard()
  {
    method: 'patch',
    path: '/churches/:churchId',
    guards: ['access', 'user', 'owner', 'subscription'],
    note: '소유자만 수정, 유효한 구독 필요',
  },
  // GET /churches/:churchId/subscription — 교회 구독 조회. @UseGuards(AccessTokenGuard, ChurchOwnerGuard)
  {
    method: 'get',
    path: '/churches/:churchId/subscription',
    guards: ['access', 'owner'],
    note: '소유자만 조회. UserGuard·SubscriptionGuard 없음',
  },
  // DELETE /churches/:churchId — 교회 삭제. @ChurchWriteGuard() (핸들러 본문은 주석 처리되어 있음)
  {
    method: 'delete',
    path: '/churches/:churchId',
    guards: ['access', 'user', 'owner', 'subscription'],
    note: '소유자만 삭제, 유효한 구독 필요',
  },
  // PATCH /churches/:churchId/join-code — 가입 코드 수정. @ChurchWriteGuard()
  {
    method: 'patch',
    path: '/churches/:churchId/join-code',
    guards: ['access', 'user', 'owner', 'subscription'],
    note: '소유자만 가입 코드 수정, 유효한 구독 필요',
  },
  // PATCH /churches/:churchId/owner — 소유자 양도. @ChurchWriteGuard()
  {
    method: 'patch',
    path: '/churches/:churchId/owner',
    guards: ['access', 'user', 'owner', 'subscription'],
    note: '소유자만 양도, 유효한 구독 필요',
  },
  // PATCH /churches/:churchId/refresh-member-count — 교인 수 새로고침. @ChurchWriteGuard()
  {
    method: 'patch',
    path: '/churches/:churchId/refresh-member-count',
    guards: ['access', 'user', 'owner', 'subscription'],
    note: '소유자만 새로고침, 유효한 구독 필요',
  },
  // POST /churches/:churchId/delete/phone-verification/requests — 교회 삭제 인증 요청. @ChurchWriteGuard()
  {
    method: 'post',
    path: '/churches/:churchId/delete/phone-verification/requests',
    guards: ['access', 'user', 'owner', 'subscription'],
    note: '소유자만 삭제 인증 요청, 유효한 구독 필요',
  },
  // DELETE /churches/:churchId/delete/phone-verification/confirm — 교회 삭제 확정. @ChurchWriteGuard()
  {
    method: 'delete',
    path: '/churches/:churchId/delete/phone-verification/confirm',
    guards: ['access', 'user', 'owner', 'subscription'],
    note: '소유자만 삭제 확정, 유효한 구독 필요',
  },
]);
