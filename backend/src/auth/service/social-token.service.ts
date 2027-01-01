import {
  BadGatewayException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createPublicKey } from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { ENV_VARIABLE_KEY } from '../../common/const/env.const';
import { SsoEnum } from '../const/enum/sso.enum';
import { AuthException } from '../const/exception/auth.exception';
import { OauthDto } from '../dto/oauth.dto';

const KAKAO_TOKEN_INFO_URL = 'https://kapi.kakao.com/v1/user/access_token_info';
const NAVER_PROFILE_URL = 'https://openapi.naver.com/v1/nid/me';
const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_KEYS_URL = `${APPLE_ISSUER}/auth/keys`;
const REQUEST_TIMEOUT_MS = 5000;

@Injectable()
export class SocialTokenService {
  constructor(
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
  ) {}

  private readonly logger = new Logger(SocialTokenService.name);
  private readonly googleClient = new OAuth2Client();

  // 앱이 보낸 소셜 토큰을 제공사에 확인하고, 웹 로그인과 같은 providerId를 얻는다
  async verify(provider: SsoEnum, token: string): Promise<OauthDto> {
    return new OauthDto(provider, await this.getProviderId(provider, token));
  }

  private getProviderId(provider: SsoEnum, token: string): Promise<string> {
    switch (provider) {
      case SsoEnum.google:
        return this.getGoogleId(token);
      case SsoEnum.kakao:
        return this.getKakaoId(token);
      case SsoEnum.naver:
        return this.getNaverId(token);
      case SsoEnum.apple:
        return this.getAppleId(token);
    }
  }

  private async getGoogleId(idToken: string) {
    try {
      const ticket = await this.googleClient.verifyIdToken({
        idToken,
        audience: this.configService.getOrThrow<string>(
          ENV_VARIABLE_KEY.GOOGLE_CLIENT_ID,
        ),
      });

      return ticket.getPayload()!.sub;
    } catch (error) {
      // 라이브러리 오류 메시지의 ':' 뒤에는 토큰이나 개인정보가 들어 있어 앞부분만 남긴다
      this.logger.warn(`구글 토큰 검증 실패: ${error.message.split(':')[0]}`);
      throw new UnauthorizedException(AuthException.TOKEN_INVALID);
    }
  }

  private async getKakaoId(accessToken: string) {
    const tokenInfo = await this.request(KAKAO_TOKEN_INFO_URL, accessToken);
    const appId = this.configService.getOrThrow(ENV_VARIABLE_KEY.KAKAO_APP_ID);

    if (tokenInfo.app_id !== Number(appId)) {
      this.logger.warn(
        `카카오 토큰 검증 실패: 다른 앱의 토큰 (app_id: ${tokenInfo.app_id})`,
      );
      throw new UnauthorizedException(AuthException.TOKEN_INVALID);
    }

    return tokenInfo.id.toString();
  }

  private async getNaverId(accessToken: string) {
    const profile = await this.request(NAVER_PROFILE_URL, accessToken);

    return profile.response?.id;
  }

  private async getAppleId(idToken: string) {
    const { keys } = await this.request(APPLE_KEYS_URL);

    try {
      const decoded = this.jwtService.decode(idToken, { complete: true });
      const jwk = keys.find(({ kid }) => kid === decoded?.header.kid);

      if (!jwk) {
        throw new Error('일치하는 공개키 없음');
      }

      const payload = await this.jwtService.verifyAsync(idToken, {
        // publicKey로 넘기면 전역으로 설정된 서버 비밀키가 대신 쓰인다
        secret: createPublicKey({ key: jwk, format: 'jwk' }).export({
          type: 'spki',
          format: 'pem',
        }),
        algorithms: ['RS256'],
        issuer: APPLE_ISSUER,
        audience: this.configService.getOrThrow<string>(
          ENV_VARIABLE_KEY.APPLE_CLIENT_ID,
        ),
      });

      return payload.sub;
    } catch (error) {
      this.logger.warn(`애플 토큰 검증 실패: ${error.message}`);
      throw new UnauthorizedException(AuthException.TOKEN_INVALID);
    }
  }

  private async request(url: string, accessToken?: string): Promise<any> {
    let response: Response;

    try {
      response = await fetch(url, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      // 오류 메시지에 토큰이 포함될 수 있어 이름만 남긴다
      this.logger.error(`소셜 로그인 제공사 연결 실패: ${url} ${error.name}`);
      throw new BadGatewayException(AuthException.SSO_UNAVAILABLE);
    }

    if (response.status === 401) {
      throw new UnauthorizedException(AuthException.TOKEN_INVALID);
    }

    if (!response.ok) {
      this.logger.error(`소셜 로그인 제공사 오류: ${url} ${response.status}`);
      throw new BadGatewayException(AuthException.SSO_UNAVAILABLE);
    }

    return response.json();
  }
}
