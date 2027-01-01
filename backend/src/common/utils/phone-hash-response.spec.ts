import { instanceToPlain } from 'class-transformer';
import { MemberModel } from '../../members/entity/member.entity';
import { RequestInfoModel } from '../../request-info/entity/request-info.entity';
import { UserModel } from '../../user/entity/user.entity';

describe('전화번호 해시', () => {
  const phone = { mobilePhone: '01012345678' };
  const hash = { mobilePhoneHash: 'hash' };

  it.each([
    [
      '교인',
      Object.assign(new MemberModel(), phone, hash, { homePhoneHash: 'hash' }),
    ],
    ['회원', Object.assign(new UserModel(), phone, hash)],
    ['가입 정보 요청', Object.assign(new RequestInfoModel(), phone, hash)],
  ])('%s을 그대로 응답해도 해시는 나가지 않는다', (_, entity) => {
    expect(instanceToPlain(entity)).toEqual(phone);
  });
});
