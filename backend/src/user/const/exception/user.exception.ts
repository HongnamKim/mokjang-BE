export const UserException = {
  NOT_FOUND: '사용자를 찾을 수 없습니다.',
  ALREADY_EXIST: '이미 가입된 계정입니다.',
  ALREADY_JOINED: '이미 소속된 교회가 있습니다.',
  CANNOT_CREATE_CHURCH: '소속된 교회가 있을 경우, 교회를 생성할 수 없습니다.',
  OWNER_CANNOT_WITHDRAW:
    '교회 소유자는 탈퇴할 수 없습니다. 소유자를 변경하거나 교회를 삭제한 뒤 다시 시도해주세요.',
  APPLE_CODE_INVALID:
    '애플 인증이 만료됐거나 올바르지 않습니다. 다시 시도해주세요.',
  UPDATE_ERROR: '사용자 업데이트 도중 에러 발생',
  DELETE_ERROR: '사용자 삭제 도중 에러 발생',
  EXPIRE_TRIAL_ERROR: '무료 체험 만료 처리 중 에러 발생',
};
