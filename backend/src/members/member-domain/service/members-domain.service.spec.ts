import { ConflictException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { ChurchModel } from '../../../churches/entity/church.entity';
import { MemberModel } from '../../entity/member.entity';
import { MembersDomainService } from './members-domain.service';

describe('MembersDomainService', () => {
  describe('validateMemberLimit', () => {
    const church = { id: 1, subscription: { maxMembers: 500 } } as ChurchModel;

    const validate = (currentCount: number, addCount: number) =>
      new MembersDomainService({
        count: async () => currentCount,
      } as unknown as Repository<MemberModel>).validateMemberLimit(
        church,
        addCount,
      );

    it('한도까지는 등록할 수 있다', async () => {
      await expect(validate(499, 1)).resolves.toBeUndefined();
    });

    it('한도를 넘으면 현재 인원과 한도를 알려주며 막는다', async () => {
      await expect(validate(500, 1)).rejects.toThrow(
        new ConflictException(
          '최대 등록 가능 교인 수(500명)를 초과했습니다. 현재 등록된 교인: 500명, 등록 시도 교인: 1명',
        ),
      );
    });
  });
});
