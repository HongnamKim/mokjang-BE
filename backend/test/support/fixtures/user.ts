import { DataSource } from 'typeorm';
import { TempUserModel } from '../../../src/auth/entity/temp-user.entity';
import { hashPhone } from '../../../src/common/utils/encryption.util';
import { UserRole } from '../../../src/user/const/user-role.enum';
import { UserModel } from '../../../src/user/entity/user.entity';

// providerId·휴대폰 번호를 호출마다 다르게 만드는 순번 (resetState 와 무관하게 파일 실행 동안 계속 증가)
let seq = 0;

// 가입을 마친 사용자 (교회 미소속)
export function createUser(
  ds: DataSource,
  overrides: Partial<UserModel> = {},
): Promise<UserModel> {
  const n = ++seq;
  const mobilePhone =
    overrides.mobilePhone ?? `010${String(n).padStart(8, '0')}`;
  return ds.getRepository(UserModel).save({
    provider: 'kakao',
    providerId: `provider-${n}`,
    name: '테스트사용자',
    mobilePhone,
    mobilePhoneHash: hashPhone(mobilePhone),
    mobilePhoneVerified: true,
    privacyPolicyAgreed: true,
    role: UserRole.NONE,
    ...overrides,
  });
}

// 소셜 로그인 직후의 임시 사용자 (가입 전)
export function createTempUser(
  ds: DataSource,
  overrides: Partial<TempUserModel> = {},
): Promise<TempUserModel> {
  return ds.getRepository(TempUserModel).save({
    provider: 'kakao',
    providerId: `temp-provider-${++seq}`,
    ...overrides,
  });
}

// 회원 탈퇴와 같이 행을 완전히 삭제한다 (UserDomainService.deleteUser). 소유자는 탈퇴할 수 없고 교회가 참조해 삭제도 실패한다
export async function withdrawUser(
  ds: DataSource,
  user: UserModel,
): Promise<void> {
  await ds.getRepository(UserModel).delete(user.id);
}
