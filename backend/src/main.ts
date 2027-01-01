import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { TypeOrmExceptionFilter } from './common/filter/typeorm-exception.filter';
import * as cookieParser from 'cookie-parser';
import { XssSanitizerPipe } from './common/pipe/xss-sanitizer.pipe';
import helmet from 'helmet';
import * as bodyParser from 'body-parser';
import { NestExpressApplication } from '@nestjs/platform-express';
import { setupAdmin } from './admin/admin.setup';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.use(cookieParser.default());
  app.use(bodyParser.json({ limit: '20mb' }));
  app.use(bodyParser.urlencoded({ limit: '20mb', extended: true }));
  app.use(
    helmet({
      // 1. 콘덴츠 스니핑 방지
      xContentTypeOptions: true,

      // 2. 클릭 재킹 방지 (iframe 삽입 금지)
      frameguard: { action: 'deny' },

      // 3. referrer 최소화
      referrerPolicy: { policy: 'no-referrer' },

      // 4. hsts - 프로덕션 환경에서만
      hsts: process.env.NODE_ENV === 'production' && {
        maxAge: 60 * 60 * 24 * 365,
        includeSubDomains: true,
        preload: true,
      },

      // 5. DNS Prefetch 제어
      dnsPrefetchControl: { allow: false },

      // 6. Cross-Origin 정책
      crossOriginEmbedderPolicy: false, // 필요 시 true
      crossOriginOpenerPolicy: { policy: 'same-origin' },
      crossOriginResourcePolicy: { policy: 'same-origin' },

      // 7. CSP
      contentSecurityPolicy: false,
    }),
  );

  setupAdmin(app);

  const isProduction = process.env.NODE_ENV === 'production';

  // CORS 설정 — 운영: ekkly.life 및 서브도메인(+임시 허용 출처)만, 그 외 환경: 모든 출처 허용
  app.enableCors({
    //origin: ['https://www.ekkly.life', 'https://www.app.ekkly.life'],
    origin: isProduction
      ? (origin, callback) => {
          if (!origin) return callback(null, true);

          if (/^https:\/\/([a-z0-9-]+\.)?ekkly\.life$/.test(origin)) {
            callback(null, true); // ekkly.life 및 모든 서브도메인 허용
          } else if (
            // TODO: 임시 허용 — 로컬 프론트 개발용, 작업 끝나면 제거
            origin === 'http://localhost:3000' ||
            origin === 'http://localhost:3001'
          ) {
            callback(null, true);
          } else {
            callback(new Error('Not allowed by CORS'), false);
          }
        }
      : true,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  // class-validator, transformer 설정
  app.useGlobalPipes(
    new ValidationPipe({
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

  //app.useGlobalGuards(new GetHandlerGuard());

  // swagger 설정
  const config = new DocumentBuilder()
    .setTitle('ekkly')
    .setDescription('ekkly 스웨거 문서')
    .setVersion('1.0.0')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  // 운영은 숨긴 경로, 그 외 환경은 /api
  SwaggerModule.setup(isProduction ? 'rhjPSm53yBnIM33h' : 'api', app, document);

  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
