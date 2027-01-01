import {
  escapeLike,
  formatDate,
  formatDateTime,
  formatNumber,
  formatPhone,
  toHref,
  toPage,
  toText,
} from './admin-format.util';

describe('어드민 표시 도구', () => {
  it.each([
    ['3', 3],
    ['abc', 1],
    ['0', 1],
    ['-1', 1],
    ['2.9', 2],
    [undefined, 1],
    [['2'], 1],
  ])('toPage(%p) = %p', (value, expected) => {
    expect(toPage(value)).toBe(expected);
  });

  it.each([
    ['  은혜 ', '은혜'],
    [undefined, ''],
    [['a', 'b'], ''],
    [{ a: 1 }, ''],
  ])('toText(%p) = %p', (value, expected) => {
    expect(toText(value)).toBe(expected);
  });

  it('검색어의 LIKE 특수문자를 글자로 바꾼다', () => {
    expect(escapeLike('50%_\\')).toBe('50\\%\\_\\\\');
  });

  it('전화번호에 하이픈을 넣는다', () => {
    expect(formatPhone('01012345678')).toBe('010-1234-5678');
    expect(formatPhone('0111234567')).toBe('011-123-4567');
    expect(formatPhone('')).toBe('');
  });

  it('날짜는 서울 시간으로 보여준다', () => {
    const date = new Date('2026-12-31T15:30:00Z');

    expect(formatDate(date)).toBe('2027-01-01');
    expect(formatDateTime(date)).toBe('2027-01-01 00:30');
  });

  it('숫자에 쉼표를 넣는다', () => {
    expect(formatNumber(100000)).toBe('100,000');
  });
});

describe('서울 전화번호', () => {
  it.each([
    ['0212345678', '02-1234-5678'],
    ['021234567', '02-123-4567'],
    ['0311234567', '031-123-4567'],
  ])('formatPhone(%p) = %p', (value, expected) => {
    expect(formatPhone(value)).toBe(expected);
  });
});

describe('toHref', () => {
  it('빈 값은 빼고, 한글과 특수문자를 안전하게 붙인다', () => {
    expect(toHref('/admin/churches', { name: '', page: undefined })).toBe(
      '/admin/churches',
    );
    expect(toHref('/a', { name: '은혜&"', page: 2 })).toBe(
      `/a?name=${encodeURIComponent('은혜&"')}&page=2`,
    );
  });
});
