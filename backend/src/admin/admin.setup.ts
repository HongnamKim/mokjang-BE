import { HttpStatus } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { NextFunction, Request, Response } from 'express';
import { join } from 'path';

export function setupAdmin(app: NestExpressApplication) {
  app.setBaseViewsDir(join(__dirname, 'views'));
  app.setViewEngine('hbs');

  app.use('/admin', (req: Request, res: Response, next: NextFunction) => {
    // ekkly.life 하위 도메인끼리는 같은 사이트라 sameSite 쿠키가 실리고 CORS 도 통과한다.
    // 링크로 들어오는 것만 받고, 다른 화면이 보낸 저장이나 스크립트 요청은 막는다
    const fromOtherOrigin = ['same-site', 'cross-site'].includes(
      req.get('sec-fetch-site') ?? '',
    );
    const isLink =
      req.method === 'GET' && req.get('sec-fetch-mode') === 'navigate';

    if (fromOtherOrigin && !isLink) {
      return res.sendStatus(HttpStatus.FORBIDDEN);
    }

    // no-referrer 이면 브라우저가 폼을 저장할 때 Origin: null 을 보내 CORS 에 막힌다
    res.setHeader('Referrer-Policy', 'same-origin');
    // 로그아웃한 뒤 뒤로 가기로 개인정보가 보이지 않게 한다
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
}
