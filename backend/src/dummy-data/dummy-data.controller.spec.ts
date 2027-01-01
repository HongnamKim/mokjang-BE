import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DummyDataController } from './dummy-data.controller';
import { DummyDataService } from './dummy-data.service';

describe('DummyDataController 더미 교인 생성', () => {
  const dummyDataService = { createRandomMembers: jest.fn() };
  const originalNodeEnv = process.env.NODE_ENV;

  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [DummyDataController],
      providers: [{ provide: DummyDataService, useValue: dummyDataService }],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    dummyDataService.createRandomMembers
      .mockReset()
      .mockResolvedValue([{ id: 1 }]);
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  afterAll(() => app.close());

  it('운영에서는 없는 주소로 응답하고 교인을 만들지 않는다', async () => {
    process.env.NODE_ENV = 'production';

    const res = await request(app.getHttpServer()).post('/dummy/1/members');

    expect(res.status).toBe(404);
    expect(dummyDataService.createRandomMembers).not.toHaveBeenCalled();
  });

  it('개발 환경에서는 교인 20명을 만든다', async () => {
    process.env.NODE_ENV = 'development';

    const res = await request(app.getHttpServer()).post('/dummy/1/members');

    expect(res.status).toBe(201);
    expect(dummyDataService.createRandomMembers).toHaveBeenCalledWith(1, 20);
  });
});
