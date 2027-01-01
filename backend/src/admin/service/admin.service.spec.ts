import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { TransactionHost } from '@nestjs-cls/transactional';
import { DataSource } from 'typeorm';
import { ChurchUserModel } from '../../church-user/entity/church-user.entity';
import { ChurchModel } from '../../churches/entity/church.entity';
import { ChurchesService } from '../../churches/service/churches.service';
import { hashPhone } from '../../common/utils/encryption.util';
import { MemberModel } from '../../members/entity/member.entity';
import { SubscriptionModel } from '../../subscription/entity/subscription.entity';
import { ChurchUserRole } from '../../user/const/user-role.enum';
import { UserModel } from '../../user/entity/user.entity';
import { AdminLogModel } from '../entity/admin-log.entity';
import { AdminInputException } from '../exception/admin-input.exception';
import { AdminService } from './admin.service';

process.env.ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');

describe('AdminService', () => {
  const ADMIN_ID = 7;

  const churches = { findOne: jest.fn(), countBy: jest.fn(), find: jest.fn() };
  const members = { createQueryBuilder: jest.fn() };
  const churchUsers = { find: jest.fn(), findOne: jest.fn() };
  const users = { createQueryBuilder: jest.fn() };
  const logs = { find: jest.fn() };
  const churchesService = { transferOwner: jest.fn() };
  const cache = { del: jest.fn() };

  const manager = { update: jest.fn(), insert: jest.fn() };
  const dataSource = { transaction: jest.fn() };
  const txHost = { tx: manager, withTransaction: jest.fn() };

  let service: AdminService;

  // 체이닝하는 쿼리 빌더를 흉내 내고, 마지막 호출의 결과만 정한다
  const queryBuilder = (result: Record<string, unknown>) => {
    const qb: any = new Proxy(
      {},
      {
        get: (target: any, key: string) =>
          (target[key] ??= jest.fn(() =>
            key in result ? Promise.resolve(result[key]) : qb,
          )),
      },
    );
    return qb;
  };

  const givenChurch = (church: Partial<ChurchModel>, memberCount = 0) => {
    churches.findOne.mockResolvedValue({ id: 1, ...church });
    members.createQueryBuilder.mockReturnValue(
      queryBuilder({
        getRawMany: memberCount
          ? [{ churchId: 1, count: String(memberCount) }]
          : [],
      }),
    );
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    dataSource.transaction.mockImplementation((work) => work(manager));
    txHost.withTransaction.mockImplementation((work) => work());
    churchUsers.find.mockResolvedValue([]);
    logs.find.mockResolvedValue([]);

    const moduleRef = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: getRepositoryToken(ChurchModel), useValue: churches },
        { provide: getRepositoryToken(MemberModel), useValue: members },
        { provide: getRepositoryToken(ChurchUserModel), useValue: churchUsers },
        { provide: getRepositoryToken(UserModel), useValue: users },
        { provide: getRepositoryToken(AdminLogModel), useValue: logs },
        { provide: ChurchesService, useValue: churchesService },
        { provide: DataSource, useValue: dataSource },
        { provide: TransactionHost, useValue: txHost },
        { provide: CACHE_MANAGER, useValue: cache },
      ],
    }).compile();

    service = moduleRef.get(AdminService);
  });

  describe('교회 조회', () => {
    it('마지막 쪽보다 큰 쪽을 요청하면 마지막 쪽을 보여준다', async () => {
      churches.countBy.mockResolvedValue(41);
      churches.find.mockResolvedValue([{ id: 1 }]);
      members.createQueryBuilder.mockReturnValue(
        queryBuilder({ getRawMany: [{ churchId: 1, count: '12' }] }),
      );

      const result = await service.findChurches('', 99);

      expect(result).toMatchObject({ total: 41, page: 3, lastPage: 3 });
      expect(result.counts.get(1)).toBe(12);
      expect(churches.find.mock.calls[0][0]).toMatchObject({
        order: { id: 'DESC' },
        skip: 40,
        take: 20,
      });
    });

    it('검색 결과가 없으면 빈 1쪽이다', async () => {
      churches.countBy.mockResolvedValue(0);
      churches.find.mockResolvedValue([]);

      await expect(service.findChurches('없음', 2)).resolves.toMatchObject({
        total: 0,
        page: 1,
        lastPage: 1,
        items: [],
      });
    });

    it('없는 교회는 404', async () => {
      churches.findOne.mockResolvedValue(null);

      await expect(service.findChurch(9)).rejects.toThrow(NotFoundException);
    });

    it('소유자를 관리자보다 먼저 보여준다', async () => {
      givenChurch({}, 3);
      churchUsers.find.mockResolvedValue([
        { id: 1, role: ChurchUserRole.MANAGER },
        { id: 2, role: ChurchUserRole.OWNER },
      ]);

      const { managers, memberCount } = await service.findChurch(1);

      expect(managers.map(({ id }) => id)).toEqual([2, 1]);
      expect(memberCount).toBe(3);
    });
  });

  describe('회원 조회', () => {
    const whereOf = async (keyword: string) => {
      const qb = queryBuilder({ getCount: 0, getMany: [] });
      users.createQueryBuilder.mockReturnValue(qb);
      await service.findUsers(keyword, 1);
      return qb.where.mock.calls[0];
    };

    it('숫자와 하이픈만 있으면 전체 전화번호로 찾는다', async () => {
      await expect(whereOf('010-1234-5678')).resolves.toEqual([
        'user.mobilePhoneHash = :phoneHash',
        { phoneHash: hashPhone('01012345678') },
      ]);
    });

    it('그 밖에는 이름으로 찾고, 특수문자는 글자로 다룬다', async () => {
      await expect(whereOf('홍%2')).resolves.toEqual([
        'user.name ILIKE :keyword',
        { keyword: '%홍\\%2%' },
      ]);
    });

    it('없는 회원은 404', async () => {
      users.createQueryBuilder.mockReturnValue(queryBuilder({ getOne: null }));

      await expect(service.findUser(9)).rejects.toThrow(NotFoundException);
    });
  });

  describe('교인 한도 변경', () => {
    const church = { subscription: { id: 5, maxMembers: 500 } as any };

    it.each([
      ['', '교회 요청', 'max', '숫자'],
      ['1.5', '교회 요청', 'max', '숫자'],
      ['-3', '교회 요청', 'max', '숫자'],
      ['0', '교회 요청', 'max', '숫자'],
      ['100001', '교회 요청', 'max', '100,000명 이하'],
      ['500', '교회 요청', 'max', '지금 한도와 같습니다'],
      ['99', '교회 요청', 'max', '지금 교인이 100명'],
      ['800', '   ', 'reason', '사유를 입력'],
      ['800', '가'.repeat(201), 'reason', '200자까지'],
    ])('한도 %p, 사유 %p: 막는다 (%s)', async (max, reason, field, message) => {
      givenChurch(church, 100);

      const error = await service
        .changeMemberLimit(ADMIN_ID, 1, max, reason)
        .catch((e) => e);

      expect(error).toBeInstanceOf(AdminInputException);
      expect(error.field).toBe(field);
      expect(error.message).toContain(message);
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('현재 교인 수와 같은 한도까지는 줄일 수 있다', async () => {
      givenChurch(church, 100);

      await service.changeMemberLimit(ADMIN_ID, 1, '100', '교회 요청');

      expect(manager.update).toHaveBeenCalledWith(SubscriptionModel, 5, {
        maxMembers: 100,
      });
    });

    it('한도와 기록을 저장하고, 저장한 뒤 교회 캐시를 지운다', async () => {
      givenChurch(church, 100);
      cache.del.mockImplementation(async () => {
        expect(manager.insert).toHaveBeenCalled();
      });

      await service.changeMemberLimit(ADMIN_ID, 1, '1200', ' 교회 요청 ');

      expect(manager.update).toHaveBeenCalledWith(SubscriptionModel, 5, {
        maxMembers: 1200,
      });
      expect(manager.insert).toHaveBeenCalledWith(AdminLogModel, {
        adminUserId: ADMIN_ID,
        churchId: 1,
        content: '교인 한도 500명 → 1,200명',
        reason: '교회 요청',
      });
      expect(cache.del.mock.calls).toEqual([['church-1']]);
    });

    it('구독이 없는 교회는 바꿀 수 없다', async () => {
      givenChurch({ subscription: null as any });

      await expect(
        service.changeMemberLimit(ADMIN_ID, 1, '800', '교회 요청'),
      ).rejects.toThrow(BadRequestException);
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('저장에 실패하면 오류를 그대로 알리고 캐시를 지우지 않는다', async () => {
      givenChurch(church, 100);
      dataSource.transaction.mockRejectedValue(new Error('db'));

      await expect(
        service.changeMemberLimit(ADMIN_ID, 1, '800', '교회 요청'),
      ).rejects.toThrow('db');
      expect(cache.del).not.toHaveBeenCalled();
    });
  });

  describe('소유자 변경', () => {
    const owned = {
      ownerUserId: 10,
      ownerUser: { id: 10, name: '김예시' } as UserModel,
    };

    it('기존 소유자 변경을 같은 트랜잭션에서 부르고, 기록과 캐시를 정리한다', async () => {
      givenChurch(owned);
      churchUsers.findOne.mockResolvedValue({
        id: 22,
        userId: 20,
        user: { id: 20, name: '이샘플' },
      });

      await service.changeOwner(ADMIN_ID, 1, 22, '담당자 변경');

      expect(churchUsers.findOne.mock.calls[0][0].where).toEqual({
        id: 22,
        churchId: 1,
        role: ChurchUserRole.MANAGER,
      });
      expect(txHost.withTransaction).toHaveBeenCalledTimes(1);
      expect(churchesService.transferOwner).toHaveBeenCalledWith(
        expect.objectContaining({ id: 1 }),
        { newOwnerChurchUserId: 22 },
      );
      expect(manager.insert).toHaveBeenCalledWith(AdminLogModel, {
        adminUserId: ADMIN_ID,
        churchId: 1,
        content: '소유자 김예시 → 이샘플',
        reason: '담당자 변경',
      });
      expect(cache.del.mock.calls.flat().sort()).toEqual([
        'church-1',
        'manager-10',
        'manager-20',
      ]);
    });

    it('그 교회의 관리자가 아니면 바꾸지 않는다', async () => {
      givenChurch(owned);
      churchUsers.findOne.mockResolvedValue(null);

      await expect(
        service.changeOwner(ADMIN_ID, 1, 22, '담당자 변경'),
      ).rejects.toThrow(BadRequestException);
      expect(churchesService.transferOwner).not.toHaveBeenCalled();
    });

    it('사유가 없으면 바꾸지 않는다', async () => {
      givenChurch(owned);
      churchUsers.findOne.mockResolvedValue({ id: 22, userId: 20, user: {} });

      await expect(
        service.changeOwner(ADMIN_ID, 1, 22, ''),
      ).rejects.toMatchObject({ field: 'reason' });
      expect(churchesService.transferOwner).not.toHaveBeenCalled();
    });
  });
});
