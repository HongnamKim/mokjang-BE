import {
  MigrationInterface,
  QueryRunner,
  TableColumn,
  TableIndex,
  TableUnique,
} from 'typeorm';
import { decrypt, encrypt, hashPhone } from '../common/utils/encryption.util';

type Row = Record<string, string | null>;

const BATCH_SIZE = 500;

const ENCRYPTED_COLUMNS: Record<string, string[]> = {
  member_model: ['mobilePhone', 'homePhone'],
  user_model: ['mobilePhone'],
  request_info_model: ['mobilePhone'],
  temp_user_model: ['mobilePhone'],
  mobile_verification_model: ['mobilePhone'],
  visitation_detail_model: ['visitationContent', 'visitationPray'],
  payment_method_model: ['bid'],
};

// 번호로 찾는 컬럼. 해시 컬럼 이름은 `${column}Hash`
const HASHED_PHONES = [
  { table: 'member_model', column: 'mobilePhone', name: '휴대폰 번호' },
  { table: 'member_model', column: 'homePhone', name: '집 전화 번호' },
  { table: 'user_model', column: 'mobilePhone', name: '휴대폰 번호' },
  { table: 'request_info_model', column: 'mobilePhone', name: '휴대폰 번호' },
];

// 길이 제한과 인덱스가 번호 컬럼에 있던 곳
const INDEXED_PHONES = [
  { table: 'member_model', column: 'mobilePhone' },
  { table: 'member_model', column: 'homePhone' },
  { table: 'request_info_model', column: 'mobilePhone' },
];

export class EncryptPersonalData1798848000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "migrations" ENABLE ROW LEVEL SECURITY',
    );

    // 빈 DB는 동기화가 새 구조로 만든다
    if (!(await queryRunner.hasTable('member_model'))) return;

    await this.resizePhones(queryRunner, 120);

    for (const { table, column, name } of HASHED_PHONES) {
      await queryRunner.addColumn(
        table,
        new TableColumn({
          name: `${column}Hash`,
          type: 'varchar',
          length: '64',
          isNullable: true,
          comment: `${name} 검색용 해시`,
        }),
      );
    }

    for (const [table, columns] of Object.entries(ENCRYPTED_COLUMNS)) {
      const phones = HASHED_PHONES.filter((phone) => phone.table === table).map(
        ({ column }) => column,
      );

      await this.rewrite(queryRunner, table, columns, (row) => ({
        ...Object.fromEntries(columns.map((c) => [c, encrypt(row[c])])),
        ...Object.fromEntries(
          phones.map((c) => [`${c}Hash`, hashPhone(row[c])]),
        ),
      }));
    }

    for (const { table, column } of HASHED_PHONES) {
      if (column === 'mobilePhone') {
        await queryRunner.query(
          `ALTER TABLE "${table}" ALTER COLUMN "${column}Hash" SET NOT NULL`,
        );
      }
      await queryRunner.createIndex(
        table,
        new TableIndex({ columnNames: [`${column}Hash`] }),
      );
    }

    for (const { table, column } of INDEXED_PHONES) {
      const { indices } = (await queryRunner.getTable(table))!;
      await queryRunner.dropIndices(
        table,
        indices.filter(({ columnNames }) => columnNames.join() === column),
      );
    }

    await this.replaceRequestInfoUnique(
      queryRunner,
      'mobilePhone',
      'mobilePhoneHash',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await this.replaceRequestInfoUnique(
      queryRunner,
      'mobilePhoneHash',
      'mobilePhone',
    );

    for (const { table, column } of HASHED_PHONES) {
      await queryRunner.dropColumn(table, `${column}Hash`);
    }

    for (const [table, columns] of Object.entries(ENCRYPTED_COLUMNS)) {
      await this.rewrite(queryRunner, table, columns, (row) =>
        Object.fromEntries(columns.map((c) => [c, decrypt(row[c])])),
      );
    }

    await this.resizePhones(queryRunner, 15);

    for (const { table, column } of INDEXED_PHONES) {
      await queryRunner.createIndex(
        table,
        new TableIndex({ columnNames: [column] }),
      );
    }
  }

  // queryRunner.changeColumn은 길이를 바꿀 때 컬럼을 지우고 다시 만들어 값이 사라진다
  private async resizePhones(queryRunner: QueryRunner, length: number) {
    for (const { table, column } of INDEXED_PHONES) {
      await queryRunner.query(
        `ALTER TABLE "${table}" ALTER COLUMN "${column}" TYPE character varying(${length})`,
      );
    }
  }

  private async replaceRequestInfoUnique(
    queryRunner: QueryRunner,
    from: string,
    to: string,
  ) {
    const table = (await queryRunner.getTable('request_info_model'))!;
    await queryRunner.dropUniqueConstraints(
      table,
      table.uniques.filter(({ columnNames }) => columnNames.includes(from)),
    );
    await queryRunner.createUniqueConstraint(
      table,
      new TableUnique({ columnNames: ['churchId', 'name', to] }),
    );
  }

  private async rewrite(
    queryRunner: QueryRunner,
    table: string,
    columns: string[],
    convert: (row: Row) => Row,
  ) {
    const selected = columns.map((column) => `"${column}"`).join(', ');
    let lastId = 0;

    while (true) {
      const rows: (Row & { id: number })[] = await queryRunner.query(
        `SELECT id, ${selected} FROM "${table}" WHERE id > $1 ORDER BY id LIMIT ${BATCH_SIZE}`,
        [lastId],
      );
      if (rows.length === 0) return;

      const converted = rows.map(convert);
      const targets = Object.keys(converted[0]);
      const assignments = targets.map((c, i) => `"${c}" = v.c${i}`).join(', ');
      const params = targets.map((_, i) => `$${i + 2}::text[]`).join(', ');
      const aliases = targets.map((_, i) => `c${i}`).join(', ');

      await queryRunner.query(
        `UPDATE "${table}" AS t SET ${assignments}
         FROM unnest($1::int[], ${params}) AS v(id, ${aliases})
         WHERE t.id = v.id`,
        [
          rows.map(({ id }) => id),
          ...targets.map((target) => converted.map((row) => row[target])),
        ],
      );

      lastId = rows[rows.length - 1].id;
    }
  }
}
