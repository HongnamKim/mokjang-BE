import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TransactionHost } from '@nestjs-cls/transactional';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { AccessTokenGuard } from '../auth/guard/jwt.guard';
import { ChurchManagerGuard } from '../permission/guard/church-manager.guard';
import { GroupsController } from './groups/controller/groups.controller';
import { GroupModel } from './groups/entity/group.entity';
import { IGROUPS_DOMAIN_SERVICE } from './groups/groups-domain/interface/groups-domain.service.interface';
import { GroupsDomainService } from './groups/groups-domain/service/groups-domain.service';
import { GroupsService } from './groups/service/groups.service';
import { MinistryGroupsController } from './ministries/controller/ministry-groups.controller';
import { MinistryGroupModel } from './ministries/entity/ministry-group.entity';
import { IMINISTRY_GROUPS_DOMAIN_SERVICE } from './ministries/ministries-domain/interface/ministry-groups-domain.service.interface';
import { MinistryGroupsDomainService } from './ministries/ministries-domain/service/ministry-groups-domain.service';
import { MinistryGroupService } from './ministries/service/ministry-group.service';
import { OfficersController } from './officers/controller/officers.controller';
import { OfficerModel } from './officers/entity/officer.entity';
import { IOFFICERS_DOMAIN_SERVICE } from './officers/officer-domain/interface/officers-domain.service.interface';
import { OfficersDomainService } from './officers/officer-domain/service/officers-domain.service';
import { OfficersService } from './officers/service/officers.service';

const CHURCH_ID = 7;

const base = {
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
  churchId: CHURCH_ID,
  order: 1,
  membersCount: 0,
};

describe.each([
  {
    path: '/groups/all',
    controller: GroupsController,
    service: GroupsService,
    domainToken: IGROUPS_DOMAIN_SERVICE,
    domainService: GroupsDomainService,
    model: GroupModel,
    rows: [
      {
        ...base,
        id: 1,
        name: '1교구',
        parentGroupId: null,
        childGroupIds: [2],
        leaderMemberId: null,
      },
      {
        ...base,
        id: 2,
        name: '1구역',
        parentGroupId: 1,
        childGroupIds: [],
        leaderMemberId: 3,
      },
    ],
  },
  {
    path: '/ministry-groups/all',
    controller: MinistryGroupsController,
    service: MinistryGroupService,
    domainToken: IMINISTRY_GROUPS_DOMAIN_SERVICE,
    domainService: MinistryGroupsDomainService,
    model: MinistryGroupModel,
    rows: [
      {
        ...base,
        id: 1,
        name: '찬양',
        parentMinistryGroupId: null,
        childMinistryGroupIds: [2],
        leaderMemberId: null,
        ministriesCount: 0,
      },
      {
        ...base,
        id: 2,
        name: '성가대',
        parentMinistryGroupId: 1,
        childMinistryGroupIds: [],
        leaderMemberId: 3,
        ministriesCount: 2,
      },
    ],
  },
  {
    path: '/officers/all',
    controller: OfficersController,
    service: OfficersService,
    domainToken: IOFFICERS_DOMAIN_SERVICE,
    domainService: OfficersDomainService,
    model: OfficerModel,
    rows: [
      { ...base, id: 1, name: '장로' },
      { ...base, id: 2, name: '권사', order: 2 },
    ],
  },
])(
  'GET $path',
  ({ path, controller, service, domainToken, domainService, model, rows }) => {
    const repository = { find: jest.fn() };
    const allowed = { accessToken: true, churchManager: true };

    let app: INestApplication;

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [controller],
        providers: [
          service,
          { provide: domainToken, useClass: domainService as any },
          { provide: getRepositoryToken(model), useValue: repository },
          {
            provide: TransactionHost,
            useValue: { tx: { getRepository: () => repository } },
          },
        ],
      })
        .useMocker(() => ({}))
        .overrideGuard(AccessTokenGuard)
        .useValue({ canActivate: () => allowed.accessToken })
        .overrideGuard(ChurchManagerGuard)
        .useValue({
          canActivate: (context: ExecutionContext) => {
            context.switchToHttp().getRequest().church = { id: CHURCH_ID };

            return allowed.churchManager;
          },
        })
        .compile();

      app = moduleRef.createNestApplication();
      await app.init();
    });

    beforeEach(() => {
      repository.find.mockReset().mockResolvedValue(rows);
      allowed.accessToken = true;
      allowed.churchManager = true;
    });

    afterAll(() => app.close());

    it('항목을 평면 배열로 돌려준다', async () => {
      const res = await request(app.getHttpServer()).get(path);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: rows, timestamp: expect.any(String) });
    });

    it('요청한 교회의 항목을 계층과 개수 제한 없이 순서대로 조회한다', async () => {
      await request(app.getHttpServer()).get(`${path}?take=1&page=2`);

      expect(repository.find.mock.calls).toEqual([
        [
          {
            where: { churchId: CHURCH_ID },
            order: { order: 'asc', createdAt: 'asc' },
          },
        ],
      ]);
    });

    it('항목이 없으면 빈 배열을 돌려준다', async () => {
      repository.find.mockResolvedValue([]);

      const res = await request(app.getHttpServer()).get(path);

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
    });

    it.each(['accessToken', 'churchManager'] as const)(
      '%s 확인을 통과하지 못하면 조회하지 않는다',
      async (guard) => {
        allowed[guard] = false;

        const res = await request(app.getHttpServer()).get(path);

        expect(res.status).toBe(403);
        expect(repository.find).not.toHaveBeenCalled();
      },
    );
  },
);
