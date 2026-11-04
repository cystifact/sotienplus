import { describe, it, expect } from 'vitest';
import { findNearDuplicates, isXuatBanFamily } from '../duplicate-records';

const rec = (id: string, customerName: string | null, amount: number, date = '2026-10-28') => ({
  id,
  date,
  customerName,
  amount,
});

describe('findNearDuplicates', () => {
  it('flags same customer, same day, same amount', () => {
    const map = findNearDuplicates([rec('a', 'Chú Hùng P5', 738000), rec('b', 'Chú Hùng P5', 738000)]);
    expect([...map.keys()].sort()).toEqual(['a', 'b']);
    expect(map.get('a')).toEqual([738000]);
  });

  it('flags amounts within 2.000đ (typo) but not beyond', () => {
    expect(findNearDuplicates([rec('a', 'X', 1000000), rec('b', 'X', 1002000)]).size).toBe(2);
    expect(findNearDuplicates([rec('a', 'X', 1000000), rec('b', 'X', 1002001)]).size).toBe(0);
  });

  it('ignores different days and different customers', () => {
    expect(findNearDuplicates([rec('a', 'X', 5000, '2026-10-28'), rec('b', 'X', 5000, '2026-10-29')]).size).toBe(0);
    expect(findNearDuplicates([rec('a', 'X', 5000), rec('b', 'Y', 5000)]).size).toBe(0);
  });

  it('matches names case-insensitively and ignoring surrounding spaces', () => {
    expect(findNearDuplicates([rec('a', 'Chú Hùng', 5000), rec('b', ' chú hùng ', 5000)]).size).toBe(2);
  });

  it('never flags "Xuất bán" / "Xuất bán 1" (many walk-in sales per day)', () => {
    const map = findNearDuplicates([
      rec('a', 'Xuất bán', 430000),
      rec('b', 'Xuất bán', 431000),
      rec('c', 'Xuất bán 1', 100000),
      rec('d', 'Xuất bán 1', 100000),
    ]);
    expect(map.size).toBe(0);
  });

  it('does not lump records with no customer name together', () => {
    expect(findNearDuplicates([rec('a', '', 5000), rec('b', null, 5000)]).size).toBe(0);
  });

  it('collects every conflicting amount when 3 records clash', () => {
    const map = findNearDuplicates([rec('a', 'X', 100000), rec('b', 'X', 100000), rec('c', 'X', 101000)]);
    expect(map.get('a')).toEqual([100000, 101000]);
    expect(map.get('c')).toEqual([100000, 100000]);
  });
});

describe('isXuatBanFamily', () => {
  it('matches exactly the two walk-in names', () => {
    expect(isXuatBanFamily('Xuất bán')).toBe(true);
    expect(isXuatBanFamily(' Xuất bán 1 ')).toBe(true);
    expect(isXuatBanFamily('Xuất bán 2')).toBe(false);
    expect(isXuatBanFamily(undefined)).toBe(false);
  });
});
