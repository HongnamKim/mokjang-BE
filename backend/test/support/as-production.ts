// 요청을 운영 환경(NODE_ENV=production)으로 실행하고 되돌린다. 앱은 이미 켜져 있으므로 요청 시점에 NODE_ENV 를 읽는 분기만 바뀐다
// (쿠키 옵션처럼 부팅 때 읽어 둔 값은 그대로다)
export async function asProduction<T>(run: () => PromiseLike<T>): Promise<T> {
  const original = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    return await run();
  } finally {
    process.env.NODE_ENV = original;
  }
}
