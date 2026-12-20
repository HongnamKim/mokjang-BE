// Date 만 고정한다. pg 드라이버·supertest·Nest 가 쓰는 타이머·nextTick·setImmediate 등은 실제 것을 유지해야 요청이 멈추지 않는다.
// resetState 가 매 테스트 직전에 jest.useRealTimers()로 되돌린다.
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
