import { Injectable, mixin, Type } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthGuard, IAuthGuard } from '@nestjs/passport';
import { SsoEnum } from '../../auth/const/enum/sso.enum';
import { ENV_VARIABLE_KEY } from '../../common/const/env.const';

const CALLBACK_URL_KEY = {
  [SsoEnum.google]: ENV_VARIABLE_KEY.GOOGLE_CALLBACK_URL,
  [SsoEnum.naver]: ENV_VARIABLE_KEY.NAVER_CALLBACK_URL,
  [SsoEnum.kakao]: ENV_VARIABLE_KEY.KAKAO_CALLBACK_URL,
};

export type AdminSso = keyof typeof CALLBACK_URL_KEY;

// 기존 소셜 로그인 전략을 그대로 쓰고, 돌아올 주소만 어드민용으로 바꾼다
export const AdminOAuthGuard = (provider: AdminSso): Type<IAuthGuard> => {
  @Injectable()
  class AdminOAuthGuardMixin extends AuthGuard(provider) {
    constructor(private readonly configService: ConfigService) {
      super();
    }

    getAuthenticateOptions() {
      const callbackUrl = this.configService.getOrThrow<string>(
        CALLBACK_URL_KEY[provider],
      );

      return {
        callbackURL: new URL(`/admin/login/${provider}/redirect`, callbackUrl)
          .href,
      };
    }
  }

  return mixin(AdminOAuthGuardMixin);
};
