import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { BulkMemberDto } from './create-bulk-member.dto';

describe('BulkMemberDto', () => {
  const invalidFields = (휴대전화번호: string) =>
    validateSync(
      plainToInstance(BulkMemberDto, {
        이름: '홍길동',
        휴대전화번호,
        음력: false,
        윤달: false,
      }),
    ).map(({ property }) => property);

  it.each(['01012345678', '010-1234-5678', '+821012345678'])(
    '휴대전화번호 %s를 받는다',
    (phone) => {
      expect(invalidFields(phone)).not.toContain('휴대전화번호');
    },
  );

  // 암호화를 되돌리면 번호 컬럼이 다시 15자가 된다
  it('15자를 넘는 번호는 받지 않는다', () => {
    expect(invalidFields('+82 10-1234-5678')).toContain('휴대전화번호');
  });
});
