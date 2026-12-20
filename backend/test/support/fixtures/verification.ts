import { addMinutes } from 'date-fns';
import { DataSource } from 'typeorm';
import { VerificationType } from '../../../src/mobile-verification/const/verification-type.enum';
import { VERIFICATION_CODE_EXPIRE_TIME } from '../../../src/mobile-verification/const/verification.constraint';
import { MobileVerificationModel } from '../../../src/mobile-verification/entity/mobile-verification.entity';
import { UserModel } from '../../../src/user/entity/user.entity';

// 발송된 휴대폰 인증번호 (MobileVerificationDomainService.createMobileVerification 이 저장하는 행). 만료 시각은 같은 상수로 계산
export function createMobileVerification(
  ds: DataSource,
  user: UserModel,
  overrides: Partial<MobileVerificationModel> = {},
): Promise<MobileVerificationModel> {
  return ds.getRepository(MobileVerificationModel).save({
    userId: user.id,
    verificationType: VerificationType.UPDATE_MOBILE_PHONE,
    verificationCode: '123456',
    mobilePhone: user.mobilePhone,
    expiresAt: addMinutes(new Date(), VERIFICATION_CODE_EXPIRE_TIME),
    isActive: true,
    ...overrides,
  });
}
