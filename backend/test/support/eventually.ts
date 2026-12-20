// 비동기 처리기(이벤트 등)의 결과를 기다린다: fn 이 예외 없이 끝날 때까지 재시도하고, 시간 초과 시 마지막 예외를 던진다.
// freezeTime 중에도 동작하도록 경과 시간은 Date 대신 performance.now()로 잰다.
export async function eventually<T>(
  fn: () => Promise<T>,
  opts: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<T> {
  const { timeoutMs = 2000, intervalMs = 25 } = opts;
  const deadline = performance.now() + timeoutMs;

  for (;;) {
    try {
      return await fn();
    } catch (error) {
      if (performance.now() >= deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
}
