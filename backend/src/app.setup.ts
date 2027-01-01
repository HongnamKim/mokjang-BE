import { INestApplication } from '@nestjs/common';
import * as cookieParser from 'cookie-parser';
import * as bodyParser from 'body-parser';
import { AppValidationPipe } from './common/pipe/app-validation.pipe';
import { XssSanitizerPipe } from './common/pipe/xss-sanitizer.pipe';
import { TypeOrmExceptionFilter } from './common/filter/typeorm-exception.filter';

// 환경과 무관한 전역 설정 — main.ts 와 테스트 부팅 헬퍼(test/support/app.ts)가 함께 호출한다
// (NODE_ENV 에 따라 달라지는 helmet·CORS·Swagger 는 main.ts 에 둔다)
export function configureApp(app: INestApplication): void {
  app.use(cookieParser.default());
  app.use(bodyParser.json({ limit: '20mb' }));
  app.use(bodyParser.urlencoded({ limit: '20mb', extended: true }));

  // class-validator, transformer 설정
  app.useGlobalPipes(
    new AppValidationPipe({
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
    new XssSanitizerPipe(),
  );

  app.useGlobalFilters(new TypeOrmExceptionFilter());
}
