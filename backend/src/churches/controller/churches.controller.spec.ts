import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ChurchesService } from '../service/churches.service';
import { ChurchesController } from './churches.controller';

describe('ChurchesController 전체 교회 조회', () => {
  const churchesService = { findAllChurches: jest.fn() };
  const originalNodeEnv = process.env.NODE_ENV;

  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ChurchesController],
      providers: [{ provide: ChurchesService, useValue: churchesService }],
    })
      .useMocker(() => ({}))
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    churchesService.findAllChurches.mockReset().mockResolvedValue([{ id: 1 }]);
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  afterAll(() => app.close());

  it('운영에서는 없는 주소로 응답하고 조회하지 않는다', async () => {
    process.env.NODE_ENV = 'production';

    const res = await request(app.getHttpServer()).get('/churches');

    expect(res.status).toBe(404);
    expect(churchesService.findAllChurches).not.toHaveBeenCalled();
  });

  it('개발 환경에서는 조회할 수 있다', async () => {
    process.env.NODE_ENV = 'development';

    const res = await request(app.getHttpServer()).get('/churches');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: 1 }]);
  });
});
