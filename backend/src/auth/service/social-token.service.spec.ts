import {
  BadGatewayException,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { generateKeyPairSync } from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { SsoEnum } from '../const/enum/sso.enum';
import { SocialTokenService } from './social-token.service';

const GOOGLE_CLIENT_ID = 'web-client-id';
const KAKAO_APP_ID = 1234;

describe('SocialTokenService', () => {
  const service = new SocialTokenService(
    new ConfigService({ GOOGLE_CLIENT_ID, KAKAO_APP_ID }),
  );
  let fetchMock: jest.SpyInstance;

  const respond = (status: number, body: unknown) =>
    fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => jest.restoreAllMocks());

  describe('google', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const idToken = (options: JwtSignOptions = {}, key = privateKey) =>
      new JwtService().sign(
        {},
        {
          privateKey: key,
          algorithm: 'RS256',
          keyid: 'key-1',
          subject: 'google-user',
          issuer: 'https://accounts.google.com',
          audience: GOOGLE_CLIENT_ID,
          expiresIn: '1h',
          ...options,
        },
      );

    beforeEach(() => {
      jest
        .spyOn(OAuth2Client.prototype, 'getFederatedSignonCertsAsync')
        .mockResolvedValue({ certs: { 'key-1': publicKey } } as any);
    });

    it('ID 토큰의 sub를 providerId로 쓴다', async () => {
      const result = await service.verify(SsoEnum.google, idToken());

      expect(result.provider).toBe('google');
      expect(result.providerId).toBe('google-user');
    });

    it.each([
      ['다른 애플리케이션용 토큰', () => idToken({ audience: 'other-app' })],
      ['만료된 토큰', () => idToken({ expiresIn: '-1h' })],
      ['구글이 발급하지 않은 토큰', () => idToken({ issuer: 'https://evil' })],
      [
        '서명이 다른 토큰',
        () =>
          idToken(
            {},
            generateKeyPairSync('rsa', {
              modulusLength: 2048,
              publicKeyEncoding: { type: 'spki', format: 'pem' },
              privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
            }).privateKey,
          ),
      ],
      ['토큰 형식이 아닌 문자열', () => 'google-user'],
    ])('%s은 401', async (_, token) => {
      await expect(service.verify(SsoEnum.google, token())).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('kakao', () => {
    it('회원번호를 문자열 providerId로 쓴다', async () => {
      respond(200, { id: 987654321, app_id: KAKAO_APP_ID, expires_in: 100 });

      const result = await service.verify(SsoEnum.kakao, 'kakao-token');

      expect(result.provider).toBe('kakao');
      expect(result.providerId).toBe('987654321');
      expect(fetchMock).toHaveBeenCalledWith(
        'https://kapi.kakao.com/v1/user/access_token_info',
        expect.objectContaining({
          headers: { Authorization: 'Bearer kakao-token' },
        }),
      );
    });

    it('다른 애플리케이션에서 발급한 토큰은 401', async () => {
      respond(200, { id: 987654321, app_id: 9999, expires_in: 100 });

      await expect(
        service.verify(SsoEnum.kakao, 'other-app-token'),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('naver', () => {
    it('프로필의 response.id를 providerId로 쓴다', async () => {
      respond(200, {
        resultcode: '00',
        message: 'success',
        response: { id: 'naver-user' },
      });

      const result = await service.verify(SsoEnum.naver, 'naver-token');

      expect(result.provider).toBe('naver');
      expect(result.providerId).toBe('naver-user');
      expect(fetchMock).toHaveBeenCalledWith(
        'https://openapi.naver.com/v1/nid/me',
        expect.objectContaining({
          headers: { Authorization: 'Bearer naver-token' },
        }),
      );
    });
  });

  describe.each([SsoEnum.kakao, SsoEnum.naver])('%s 오류 응답', (provider) => {
    it('제공사가 토큰을 거부하면 401', async () => {
      respond(401, {});

      await expect(service.verify(provider, 'expired')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('제공사 오류는 502', async () => {
      respond(500, {});

      await expect(service.verify(provider, 'token')).rejects.toThrow(
        BadGatewayException,
      );
    });

    it('제공사에 연결할 수 없으면 502', async () => {
      fetchMock.mockRejectedValue(new TypeError('fetch failed'));

      await expect(service.verify(provider, 'token')).rejects.toThrow(
        BadGatewayException,
      );
    });
  });

  it('애플은 아직 지원하지 않으므로 400', async () => {
    await expect(service.verify(SsoEnum.apple, 'token')).rejects.toThrow(
      BadRequestException,
    );
  });
});
