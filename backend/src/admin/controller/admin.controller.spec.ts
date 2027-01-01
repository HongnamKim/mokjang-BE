import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { ChurchUserRole } from '../../user/const/user-role.enum';
import { setupAdmin } from '../admin.setup';
import { AdminInputException } from '../exception/admin-input.exception';
import { AdminAuthService } from '../service/admin-auth.service';
import { AdminService } from '../service/admin.service';
import { AdminController } from './admin.controller';

const createdAt = new Date('2026-05-27T03:00:00Z');

const church = {
  id: 4,
  name: '은혜샘교회',
  pastor: '남궁솔',
  denomination: '기성',
  phone: '0200000014',
  address: '대전 가상구 샘터길 5',
  detailAddress: '2층',
  createdAt,
  ownerUserId: 10,
  ownerUser: { id: 10, name: '조예명' },
  subscription: { id: 5, maxMembers: 800 },
};

const churchUser = (id: number, role: ChurchUserRole, name: string) => ({
  id,
  role,
  userId: id + 100,
  user: { id: id + 100, name, mobilePhone: '01000001007' },
});

const user = {
  id: 20,
  name: '윤임시',
  mobilePhone: '01000001008',
  provider: 'apple',
  createdAt,
  churchUser: [{ role: ChurchUserRole.MANAGER, church }],
};

describe('AdminController', () => {
  const adminAuthService = { verify: jest.fn() };
  const adminService = {
    findChurches: jest.fn(),
    findChurch: jest.fn(),
    findUsers: jest.fn(),
    findUser: jest.fn(),
    findNewOwner: jest.fn(),
    changeMemberLimit: jest.fn(),
    changeOwner: jest.fn(),
  };

  let app: NestExpressApplication;

  const get = (url: string) =>
    request(app.getHttpServer()).get(url).set('Cookie', 'adminToken=good');
  const post = (url: string, body: Record<string, string>) =>
    request(app.getHttpServer())
      .post(url)
      .set('Cookie', 'adminToken=good')
      .type('form')
      .send(body);

  const givenChurches = (overrides = {}) =>
    adminService.findChurches.mockResolvedValue({
      total: 41,
      page: 2,
      lastPage: 3,
      items: [church],
      counts: new Map([[4, 742]]),
      ...overrides,
    });
  const givenChurch = (overrides = {}, detail = {}) =>
    adminService.findChurch.mockResolvedValue({
      church: { ...church, ...overrides },
      memberCount: 742,
      managers: [
        churchUser(1, ChurchUserRole.OWNER, '조예명'),
        churchUser(2, ChurchUserRole.MANAGER, '윤임시'),
      ],
      logs: [
        { createdAt, content: '교인 한도 500명 → 800명', reason: '교회 요청' },
      ],
      ...detail,
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        { provide: AdminAuthService, useValue: adminAuthService },
        { provide: AdminService, useValue: adminService },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.use(cookieParser());
    setupAdmin(app);
    await app.init();
  });

  beforeEach(() => {
    jest.resetAllMocks();
    adminAuthService.verify.mockImplementation(async (token) => {
      if (token !== 'good') throw new UnauthorizedException();
      return { id: 7, name: '홍운영' };
    });
    givenChurches();
    givenChurch();
    adminService.findUsers.mockResolvedValue({
      total: 1,
      page: 1,
      lastPage: 1,
      items: [user],
    });
    adminService.findUser.mockResolvedValue(user);
    adminService.findNewOwner.mockResolvedValue(
      churchUser(2, ChurchUserRole.MANAGER, '윤임시'),
    );
  });

  afterAll(() => app.close());

  it.each([
    ['get', '/admin'],
    ['get', '/admin/churches'],
    ['get', '/admin/churches/4'],
    ['get', '/admin/churches/4/owner?to=2'],
    ['post', '/admin/churches/4/limit'],
    ['post', '/admin/churches/4/owner'],
    ['get', '/admin/users'],
    ['get', '/admin/users/20'],
  ] as const)(
    '로그인하지 않으면 로그인 화면으로 보낸다: %s %s',
    async (method, url) => {
      const res = await request(app.getHttpServer())
        [method](url)
        .set('Cookie', 'adminToken=expired');

      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/admin/login');
      for (const call of Object.values(adminService)) {
        expect(call).not.toHaveBeenCalled();
      }
    },
  );

  it('/admin 은 교회 목록으로 보낸다', async () => {
    const res = await get('/admin');

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/admin/churches');
  });

  describe('교회 목록', () => {
    it('교인 수와 한도, 소유자, 쪽 이동을 보여준다', async () => {
      const name = encodeURIComponent('은혜');
      const res = await get(`/admin/churches?name=${name}&page=2`);

      expect(adminService.findChurches).toHaveBeenCalledWith('은혜', 2);
      expect(res.status).toBe(200);
      expect(res.text).toContain('은혜샘교회');
      expect(res.text).toContain('742 / 800명');
      expect(res.text).toContain('90% 이상');
      expect(res.text).toContain('조예명');
      expect(res.text).toContain('2026-05-27');
      expect(res.text).toContain('2 / 3쪽');
      expect(res.text).toContain('홍운영');
      expect(res.text).not.toContain('<dialog');
    });

    it('이름과 검색어의 태그를 글자로 보여준다', async () => {
      const attack = '"><script>alert(1)</script>';
      givenChurches({ items: [{ ...church, name: attack }] });

      const res = await get(
        `/admin/churches?name=${encodeURIComponent(attack)}`,
      );

      expect(res.text).not.toContain('<script>alert(1)');
      expect(res.text).toContain('&lt;script&gt;alert(1)');
    });

    it('검색 결과가 없으면 없다고 알려준다', async () => {
      givenChurches({ total: 0, page: 1, lastPage: 1, items: [] });

      const res = await get('/admin/churches?name=x');

      expect(res.text).toContain('이 이름을 가진 교회가 없습니다');
      expect(res.text).not.toContain('class="pager"');
    });

    it('소유자나 구독이 없는 교회도 보여준다', async () => {
      givenChurches({
        items: [{ ...church, ownerUser: null, subscription: null }],
      });

      const res = await get('/admin/churches');

      expect(res.status).toBe(200);
      expect(res.text).toContain('구독 없음');
    });
  });

  describe('교회 상세', () => {
    it('목록 위에 모달을 그리고, 닫으면 보던 목록으로 돌아간다', async () => {
      const name = encodeURIComponent('은혜');
      const res = await get(`/admin/churches/4?name=${name}&page=2`);

      expect(res.status).toBe(200);
      expect(unescape(res.text)).toContain(
        `<dialog data-back="/admin/churches?name=${name}&page=2"`,
      );
      expect(res.text).toContain('41곳');
      expect(res.text).toContain('58명 더 등록할 수 있습니다');
      expect(res.text).toContain('대전 가상구 샘터길 5 2층');
      expect(res.text).toContain('교인 한도 500명 → 800명');
      expect(unescape(res.text)).toContain(
        `href="/admin/churches/4/owner?name=${name}&page=2&to=2"`,
      );
      expect(res.text).not.toContain('class="flash"');
    });

    it('저장한 뒤에는 마지막 기록으로 무엇을 바꿨는지 알려준다', async () => {
      const res = await get('/admin/churches/4?saved=1');

      expect(res.text).toMatch(
        /class="flash"[^>]*>저장했습니다\. 교인 한도 500명 → 800명/,
      );
    });

    it('구독이 없으면 한도를 바꿀 수 없다', async () => {
      givenChurch({ subscription: null });

      const res = await get('/admin/churches/4');

      expect(res.status).toBe(200);
      expect(res.text).toContain('구독 없음');
      expect(res.text).not.toContain('name="max"');
    });

    it('소유자가 없으면 소유자를 바꿀 수 없다', async () => {
      givenChurch({ ownerUserId: null, ownerUser: null });

      const res = await get('/admin/churches/4');

      expect(res.status).toBe(200);
      expect(res.text).not.toContain('소유자로 변경');
    });

    it('잘못된 주소는 JSON 이 아니라 오류 화면으로 보여준다', async () => {
      const wrong = await get('/admin/churches/abc');
      expect(wrong.status).toBe(400);
      expect(wrong.headers['content-type']).toContain('text/html');

      adminService.findChurch.mockRejectedValue(
        new NotFoundException('교회를 찾을 수 없습니다.'),
      );
      const missing = await get('/admin/churches/999');
      expect(missing.status).toBe(404);
      expect(missing.text).toContain('교회를 찾을 수 없습니다.');
    });
  });

  describe('교인 한도 변경', () => {
    it('저장하면 보던 목록을 유지한 채 상세로 돌아간다', async () => {
      const name = encodeURIComponent('은혜');
      const res = await post(`/admin/churches/4/limit?name=${name}&page=2`, {
        max: ' 1000 ',
        reason: ' 교회 요청 ',
      });

      expect(adminService.changeMemberLimit).toHaveBeenCalledWith(
        7,
        4,
        '1000',
        '교회 요청',
      );
      expect(res.status).toBe(303);
      expect(res.headers.location).toBe(
        `/admin/churches/4?name=${name}&page=2&saved=1`,
      );
    });

    it('막히면 적은 내용을 남긴 채 이유를 보여준다', async () => {
      adminService.changeMemberLimit.mockRejectedValue(
        new AdminInputException(
          'max',
          '지금 교인이 742명이라 줄일 수 없습니다.',
        ),
      );

      const res = await post('/admin/churches/4/limit', {
        max: '300',
        reason: '"착오" 정정',
      });

      expect(res.status).toBe(400);
      expect(res.text).toContain('<dialog');
      expect(res.text).toContain('지금 교인이 742명이라 줄일 수 없습니다.');
      expect(res.text).toMatch(/name="max"[^>]*value="300"[^>]*aria-invalid/);
      expect(res.text).toMatch(
        /name="reason"[^>]*value="&quot;착오&quot; 정정"/,
      );
      expect(res.text).not.toMatch(/name="reason"[^>]*aria-invalid/);
    });

    it('예상하지 못한 오류는 내용을 숨기고 오류 화면으로 보여준다', async () => {
      adminService.changeMemberLimit.mockRejectedValue(new Error('db detail'));

      const res = await post('/admin/churches/4/limit', {
        max: '900',
        reason: 'x',
      });

      expect(res.status).toBe(500);
      expect(res.text).toContain('문제가 생겼습니다');
      expect(res.text).not.toContain('db detail');
    });
  });

  describe('소유자 변경', () => {
    it('누가 소유자가 되고 누가 관리자가 되는지 확인받는다', async () => {
      const res = await get('/admin/churches/4/owner?to=2');

      expect(adminService.findNewOwner).toHaveBeenCalledWith(4, 2);
      expect(res.status).toBe(200);
      expect(res.text).toContain('윤임시님을 소유자로 바꿀까요?');
      expect(res.text).toContain('조예명님은 관리자가 됩니다');
      expect(res.text).toContain('action="/admin/churches/4/owner"');
      expect(res.text).toMatch(/name="to"[^>]*value="2"/);
    });

    it('저장하면 상세로 돌아간다', async () => {
      const res = await post('/admin/churches/4/owner', {
        to: '2',
        reason: '담당자 변경',
      });

      expect(adminService.changeOwner).toHaveBeenCalledWith(
        7,
        4,
        2,
        '담당자 변경',
      );
      expect(res.status).toBe(303);
      expect(res.headers.location).toBe('/admin/churches/4?saved=1');
    });

    it('사유가 없으면 확인 화면에 이유를 보여준다', async () => {
      adminService.changeOwner.mockRejectedValue(
        new AdminInputException('reason', '사유를 입력해 주세요.'),
      );

      const res = await post('/admin/churches/4/owner', { to: '2' });

      expect(res.status).toBe(400);
      expect(res.text).toContain('윤임시님을 소유자로 바꿀까요?');
      expect(res.text).toContain('사유를 입력해 주세요.');
      expect(res.text).toMatch(/name="reason"[^>]*aria-invalid/);
    });
  });

  describe('회원', () => {
    it('목록에 전화번호, 소속 교회, 역할, 가입 경로를 보여준다', async () => {
      const res = await get('/admin/users?keyword=1008');

      expect(adminService.findUsers).toHaveBeenCalledWith('1008', 1);
      for (const text of [
        '윤임시',
        '010-0000-1008',
        '은혜샘교회',
        '관리자',
        '애플',
      ]) {
        expect(res.text).toContain(text);
      }
    });

    it('상세는 조회만 한다', async () => {
      const res = await get('/admin/users/20');

      const modal = res.text.slice(
        res.text.indexOf('<dialog'),
        res.text.indexOf('</dialog>'),
      );
      expect(modal).toContain('윤임시');
      expect(modal).toContain('href="/admin/churches/4"');
      expect(modal).not.toContain('<form');
      expect(modal).not.toContain('<button');
    });

    it('소속 교회가 없는 회원도 보여준다', async () => {
      adminService.findUser.mockResolvedValue({ ...user, churchUser: [] });

      const res = await get('/admin/users/20');

      expect(res.status).toBe(200);
      expect(res.text).toContain('소속 없음');
    });
  });
});

// Handlebars 가 속성 값에서 바꾼 글자를 되돌려 주소를 비교한다
const unescape = (html: string) =>
  html.replace(/&amp;/g, '&').replace(/&#x3D;/g, '=');
