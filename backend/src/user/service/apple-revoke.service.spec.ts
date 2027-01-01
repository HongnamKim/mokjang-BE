import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { generateKeyPairSync } from 'crypto';
import { AppleRevokeService } from './apple-revoke.service';

const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'P-256',
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

describe('AppleRevokeService', () => {
  const createService = (key: string) =>
    new AppleRevokeService(
      new ConfigService({
        APPLE_CLIENT_ID: 'com.test.app',
        APPLE_TEAM_ID: 'TEAM123456',
        APPLE_KEY_ID: 'KEY1234567',
        APPLE_PRIVATE_KEY: key,
      }),
      // 앱과 같이 서버 비밀키가 전역으로 설정된 상태
      new JwtService({ secret: 'server-secret' }),
    );
  // .env 에는 줄바꿈을 \n 으로 적는다
  const service = createService(privateKey.replace(/\n/g, '\\n'));
  let fetchMock: jest.SpyInstance;

  const respond = (status: number, body = '') =>
    fetchMock.mockResolvedValueOnce(new Response(body, { status }));
  const tokens = (sub: string) =>
    JSON.stringify({
      id_token: new JwtService().sign({ sub }, { secret: 'apple' }),
      refresh_token: 'apple-refresh-token',
    });
  const sent = (index: number): Record<string, string> => ({
    url: fetchMock.mock.calls[index][0],
    ...Object.fromEntries(fetchMock.mock.calls[index][1].body),
  });

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => jest.restoreAllMocks());

  it('코드를 토큰으로 바꾼 뒤 그 토큰을 폐기한다', async () => {
    respond(200, tokens('apple-user'));
    respond(200);

    await service.revoke('one-time-code', 'apple-user');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sent(0)).toMatchObject({
      url: 'https://appleid.apple.com/auth/token',
      client_id: 'com.test.app',
      grant_type: 'authorization_code',
      code: 'one-time-code',
    });
    expect(sent(1)).toMatchObject({
      url: 'https://appleid.apple.com/auth/revoke',
      client_id: 'com.test.app',
      token: 'apple-refresh-token',
      token_type_hint: 'refresh_token',
    });
  });

  it('client_secret을 애플 키로 서명한다', async () => {
    respond(200, tokens('apple-user'));
    respond(200);

    await service.revoke('one-time-code', 'apple-user');

    const { header, payload } = new JwtService().verify(sent(0).client_secret, {
      publicKey,
      algorithms: ['ES256'],
      complete: true,
    }) as any;
    expect(header.kid).toBe('KEY1234567');
    expect(payload).toMatchObject({
      iss: 'TEAM123456',
      sub: 'com.test.app',
      aud: 'https://appleid.apple.com',
    });
    expect(payload.exp - payload.iat).toBe(300);
  });

  it('다른 애플 계정의 코드면 400, 폐기하지 않는다', async () => {
    respond(200, tokens('other-user'));

    await expect(service.revoke('code', 'apple-user')).rejects.toThrow(
      BadRequestException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('만료됐거나 잘못된 코드면 400', async () => {
    respond(400, '{"error":"invalid_grant"}');

    await expect(service.revoke('code', 'apple-user')).rejects.toThrow(
      BadRequestException,
    );
  });

  it.each([
    ['애플 키 설정이 잘못됨', 400, '{"error":"invalid_client"}'],
    ['애플 서버 오류', 503, '<html></html>'],
  ])('%s: 502', async (_, status, body) => {
    respond(status, body);

    await expect(service.revoke('code', 'apple-user')).rejects.toThrow(
      BadGatewayException,
    );
  });

  it('폐기에 실패하면 502', async () => {
    respond(200, tokens('apple-user'));
    respond(500);

    await expect(service.revoke('code', 'apple-user')).rejects.toThrow(
      BadGatewayException,
    );
  });

  it('애플에 연결할 수 없으면 502', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    await expect(service.revoke('code', 'apple-user')).rejects.toThrow(
      BadGatewayException,
    );
  });

  it('키 형식이 잘못되면 서버가 켜지지 않는다', () => {
    expect(() => createService('not-a-key')).toThrow();
  });
});
