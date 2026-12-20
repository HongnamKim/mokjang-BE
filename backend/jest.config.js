const base = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  transform: { '^.+\\.(t|j)s$': 'ts-jest' },
  testEnvironment: 'node',
};

module.exports = {
  collectCoverageFrom: ['src/**/*.ts', '!src/main.ts', '!src/**/*.spec.ts'],
  coverageDirectory: 'coverage',
  // testTimeout은 프로젝트 단위 옵션이 아니라 최상위에서만 적용된다 (unit에도 적용됨)
  testTimeout: 30000,
  // e2e 파일들은 테스트 DB 하나를 같이 쓰므로 --runInBand 없이 실행해도 병렬로 돌지 않게 한다 (unit 은 파일이 적어 비용이 거의 없다)
  maxWorkers: 1,
  projects: [
    {
      ...base,
      displayName: 'unit',
      rootDir: '.',
      testMatch: [
        '<rootDir>/src/**/*.spec.ts',
        '<rootDir>/test/support/**/*.spec.ts',
      ],
    },
    {
      ...base,
      displayName: 'e2e',
      rootDir: '.',
      testMatch: ['<rootDir>/test/e2e/**/*.e2e-spec.ts'],
      setupFiles: ['<rootDir>/test/support/setup-env.ts'],
      globalSetup: '<rootDir>/test/support/global-setup.ts',
    },
  ],
};
