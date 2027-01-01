import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createPrivateKey } from 'crypto';
import { ENV_VARIABLE_KEY } from '../../common/const/env.const';
import { AuthException } from '../../auth/const/exception/auth.exception';
import { UserException } from '../const/exception/user.exception';

const APPLE_URL = 'https://appleid.apple.com';
const REQUEST_TIMEOUT_MS = 5000;

@Injectable()
export class AppleRevokeService {
  constructor(
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
  ) {}

  private readonly logger = new Logger(AppleRevokeService.name);
  private readonly clientId = this.configService.getOrThrow<string>(
    ENV_VARIABLE_KEY.APPLE_CLIENT_ID,
  );
  // 키를 잘못 넣으면 탈퇴할 때가 아니라 서버를 켤 때 알 수 있도록 미리 읽는다
  private readonly privateKey = createPrivateKey(
    this.configService
      .getOrThrow<string>(ENV_VARIABLE_KEY.APPLE_PRIVATE_KEY)
      .replace(/\\n/g, '\n'),
  ).export({ type: 'pkcs8', format: 'pem' });

  // 앱이 탈퇴 직전에 받은 일회용 코드로 애플과의 연결을 끊는다
  async revoke(code: string, providerId: string) {
    const { id_token, refresh_token } = await this.request('/auth/token', {
      grant_type: 'authorization_code',
      code,
    });

    if (this.jwtService.decode(id_token).sub !== providerId) {
      throw new BadRequestException(UserException.APPLE_CODE_INVALID);
    }

    await this.request('/auth/revoke', {
      token: refresh_token,
      token_type_hint: 'refresh_token',
    });
  }

  private async request(
    path: string,
    params: Record<string, string>,
  ): Promise<any> {
    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.createClientSecret(),
      ...params,
    });
    let response: Response;
    let text: string;

    try {
      response = await fetch(APPLE_URL + path, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      text = await response.text();
    } catch (error) {
      this.logger.error(`애플 연결 실패: ${path} ${error.name}`);
      throw new BadGatewayException(AuthException.SSO_UNAVAILABLE);
    }

    if (text.includes('invalid_grant')) {
      throw new BadRequestException(UserException.APPLE_CODE_INVALID);
    }

    if (!response.ok) {
      this.logger.error(
        `애플 오류: ${path} ${response.status} ${text.slice(0, 200)}`,
      );
      throw new BadGatewayException(AuthException.SSO_UNAVAILABLE);
    }

    // 폐기 응답은 본문이 없다
    return text && JSON.parse(text);
  }

  private createClientSecret() {
    return this.jwtService.sign(
      {},
      {
        // privateKey로 넘기면 전역으로 설정된 서버 비밀키가 대신 쓰인다
        secret: this.privateKey,
        algorithm: 'ES256',
        keyid: this.configService.getOrThrow(ENV_VARIABLE_KEY.APPLE_KEY_ID),
        issuer: this.configService.getOrThrow(ENV_VARIABLE_KEY.APPLE_TEAM_ID),
        subject: this.clientId,
        audience: APPLE_URL,
        expiresIn: '5m',
      },
    );
  }
}
