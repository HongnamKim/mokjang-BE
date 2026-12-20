// AppModule 을 import 하기 전에 실행돼야 한다 (ConfigModule.forRoot() 가 import 시점에 env 를 읽는다)
import { assertSafeTestDatabase, loadTestEnv } from './env';

loadTestEnv();
assertSafeTestDatabase(process.env.DB_HOST);
