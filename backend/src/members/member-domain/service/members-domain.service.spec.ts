import { ConflictException } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterTypeOrm } from '@nestjs-cls/transactional-adapter-typeorm';
import { QueryRunner } from 'typeorm';
import { ChurchModel } from '../../../churches/entity/church.entity';
import { hashPhone } from '../../../common/utils/encryption.util';
import { CreateMemberDto } from '../../dto/request/create-member.dto';
import { UpdateMemberDto } from '../../dto/request/update-member.dto';
import { MemberModel } from '../../entity/member.entity';
import { MembersDomainService } from './members-domain.service';

process.env.ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');

const txHostOf = (repository: object) =>
  ({
    tx: { getRepository: () => repository },
  }) as unknown as TransactionHost<TransactionalAdapterTypeOrm>;

describe('MembersDomainService', () => {
  describe('validateMemberLimit', () => {
    const church = { id: 1, subscription: { maxMembers: 500 } } as ChurchModel;

    const validate = (currentCount: number, addCount: number) =>
      new MembersDomainService(
        txHostOf({ count: async () => currentCount }),
      ).validateMemberLimit(church, addCount);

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

  describe('전화번호 해시', () => {
    const church = { id: 1 } as ChurchModel;
    const phone = '01012345678';
    const home = '02-123-4567';

    const repository = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => value),
      update: jest.fn(async () => ({ affected: 1 })),
      findOne: jest.fn(async () => null),
      find: jest.fn(async () => []),
    };
    const qr = {
      manager: { getRepository: () => repository },
    } as unknown as QueryRunner;
    const service = new MembersDomainService(txHostOf(repository));

    beforeEach(() => jest.clearAllMocks());

    const dto = {
      name: '홍길동',
      mobilePhone: phone,
      homePhone: home,
    } as CreateMemberDto;

    it('교인을 등록하면 번호와 해시를 함께 저장한다', async () => {
      await service.createMember(church, dto, qr);

      expect(repository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          mobilePhone: phone,
          mobilePhoneHash: hashPhone(phone),
          homePhone: home,
          homePhoneHash: hashPhone(home),
        }),
      );
    });

    it('등록 결과에 해시가 없다', async () => {
      const member = await service.createMember(church, dto, qr);

      expect(member).toMatchObject({ mobilePhone: phone, homePhone: home });
      expect(member).not.toHaveProperty('mobilePhoneHash');
      expect(member).not.toHaveProperty('homePhoneHash');
    });

    it('여러 명을 등록해도 해시를 저장한다', async () => {
      await service.createBulkMembers(church, [
        dto,
        { name: '김철수', mobilePhone: '01000000000' } as CreateMemberDto,
      ]);

      expect(repository.save).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            mobilePhoneHash: hashPhone(phone),
            homePhoneHash: hashPhone(home),
          }),
          expect.objectContaining({
            mobilePhoneHash: hashPhone('01000000000'),
            homePhoneHash: undefined,
          }),
        ],
        { chunk: 100 },
      );
    });

    it.each([
      [
        { mobilePhone: phone },
        { mobilePhone: phone, mobilePhoneHash: hashPhone(phone) },
      ],
      [
        { homePhone: home },
        { homePhone: home, homePhoneHash: hashPhone(home) },
      ],
      [{ homePhone: null }, { homePhone: null, homePhoneHash: null }],
      [{ name: '김철수' }, { name: '김철수' }],
    ])('수정한 번호의 해시만 바꾼다: %j', async (update, expected) => {
      jest
        .spyOn(service, 'findMemberById')
        .mockResolvedValueOnce({} as MemberModel);

      await service.updateMember(
        church,
        { id: 1 } as MemberModel,
        update as UpdateMemberDto,
        qr,
      );

      expect(repository.update).toHaveBeenCalledWith(
        expect.anything(),
        expected,
      );
    });

    it('이름과 번호로 찾을 때 해시로 비교한다', async () => {
      const where = {
        churchId: 1,
        name: '홍길동',
        mobilePhoneHash: hashPhone(phone),
      };

      await service.findMemberModelByNameAndMobilePhone(
        church,
        '홍길동',
        phone,
      );
      await service.isExistMemberByNameAndMobilePhone(church, '홍길동', phone);

      expect(repository.findOne).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ where }),
      );
      expect(repository.findOne).toHaveBeenNthCalledWith(2, { where });
    });
  });
});
