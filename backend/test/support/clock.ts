// Date 만 고정한다. pg 드라이버·supertest·Nest 가 쓰는 타이머·nextTick·setImmediate 등은 실제 것을 유지해야 요청이 멈추지 않는다.
// resetState 가 매 테스트 직전에 jest.useRealTimers()로 되돌린다.
//
// 주의
// - JS Date 만 고정되고 DB 시계는 그대로다. DB 기본값(@CreateDateColumn 의 createdAt = now() 등)은 실제 시각으로 들어가므로,
//   createdAt 같은 DB 시각이 정책 계산에 쓰이면 픽스처에서 시각을 직접 넣는다(API 가 만든 행이면 다음 요청 전에 update 로 맞춘다).
// - 고정 시각은 실제 오늘이 아닌 날로 잡는다(예: KST 정오 '2025-06-15T03:00:00Z'). 실제 오늘과 같으면 DB now() 에 기대는
//   테스트가 작성 당일에만 통과하고, 그 의존이 드러나지 않는다.
export function freezeTime(iso: string): void {
  jest.useFakeTimers({
    now: new Date(iso),
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });
}

export function unfreezeTime(): void {
  jest.useRealTimers();
}
