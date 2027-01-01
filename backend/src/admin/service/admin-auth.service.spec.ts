import { UnauthorizedException } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AuthType } from '../../auth/const/enum/auth-type.enum';
import { OauthDto } from '../../auth/dto/oauth.dto';
import { SystemRole } from '../../user/const/system-role.enum';
import { UserModel } from '../../user/entity/user.entity';
import { AdminAuthService } from './admin-auth.service';

describe('AdminAuthService', () => {
  const users = { findOneBy: jest.fn() };
  const admin = { id: 7, name: '홍운영' } as UserModel;

  let service: AdminAuthService;
  let jwt: JwtService;

  beforeEach(async () => {
    jest.resetAllMocks();

    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'test-secret' })],
      providers: [
        AdminAuthService,
        { provide: getRepositoryToken(UserModel), useValue: users },
      ],
    }).compile();

    service = moduleRef.get(AdminAuthService);
    jwt = moduleRef.get(JwtService);
  });

  describe('login', () => {
    it('admin 이면 어드민 토큰을 발급한다', async () => {
      users.findOneBy.mockResolvedValue(admin);

      const token = await service.login(new OauthDto('google', 'g-1'));

      expect(users.findOneBy).toHaveBeenCalledWith({
        provider: 'google',
        providerId: 'g-1',
        systemRole: SystemRole.ADMIN,
      });
      const payload = jwt.verify(token as string);
      expect(payload).toMatchObject({ id: 7, type: 'admin' });
      expect(payload.exp - payload.iat).toBe(8 * 60 * 60);
    });

    it('가입하지 않았거나 admin 이 아니면 토큰을 발급하지 않는다', async () => {
      users.findOneBy.mockResolvedValue(null);

      await expect(
        service.login(new OauthDto('google', 'g-2')),
      ).resolves.toBeNull();
    });
  });

  describe('verify', () => {
    it('어드민 토큰이고 지금도 admin 이면 회원을 돌려준다', async () => {
      users.findOneBy.mockResolvedValue(admin);

      await expect(
        service.verify(jwt.sign({ id: 7, type: 'admin' })),
      ).resolves.toBe(admin);
      expect(users.findOneBy).toHaveBeenCalledWith({
        id: 7,
        systemRole: SystemRole.ADMIN,
      });
    });

    it.each([
      ['토큰 없음', () => undefined],
      ['웹 로그인 토큰', () => jwt.sign({ id: 7, type: AuthType.ACCESS })],
      [
        '만료된 토큰',
        () => jwt.sign({ id: 7, type: 'admin' }, { expiresIn: '-1s' }),
      ],
      ['다른 키로 서명한 토큰', () => jwt.sign({ id: 7 }, { secret: 'x' })],
    ])('%s: 거부하고 회원을 조회하지 않는다', async (_, token) => {
      users.findOneBy.mockResolvedValue(admin);

      await expect(service.verify(token())).rejects.toThrow(
        UnauthorizedException,
      );
      expect(users.findOneBy).not.toHaveBeenCalled();
    });

    it('권한이 빠진 회원은 거부한다', async () => {
      users.findOneBy.mockResolvedValue(null);

      await expect(
        service.verify(jwt.sign({ id: 7, type: 'admin' })),
      ).rejects.toThrow(UnauthorizedException);
    });
  });
});
