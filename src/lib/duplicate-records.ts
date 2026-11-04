/** Chênh lệch số tiền tối đa (đ) để coi là "gần trùng" — vd gõ nhầm 1.000.000 thành 1.001.000. */
export const NEAR_DUPLICATE_MAX_DIFF = 2000;

/** "Xuất bán" / "Xuất bán 1" là khách gộp chung (bán lẻ): một ngày có hàng chục phiếu, số tiền
 * trùng nhau là chuyện bình thường → không bao giờ kiểm trùng. */
export function isXuatBanFamily(customerName: string | null | undefined): boolean {
  const name = (customerName ?? '').trim();
  return name === 'Xuất bán' || name === 'Xuất bán 1';
}

interface DuplicateCandidate {
  id: string;
  date: string;
  customerName?: string | null;
  amount: number;
}

/**
 * Tìm các phiếu thu có thể bị nhập trùng: cùng ngày + cùng khách, số tiền chênh ≤ NEAR_DUPLICATE_MAX_DIFF.
 * Trả về Map: id phiếu → số tiền của các phiếu xung đột với nó.
 * Bỏ qua khách "Xuất bán"/"Xuất bán 1" và phiếu không có tên khách (không biết là cùng một người).
 */
export function findNearDuplicates(records: DuplicateCandidate[]): Map<string, number[]> {
  const map = new Map<string, number[]>();

  const groups = new Map<string, DuplicateCandidate[]>();
  for (const record of records) {
    const name = (record.customerName ?? '').trim().toLowerCase();
    if (!name || isXuatBanFamily(record.customerName)) continue;
    const key = `${record.date}|${name}`;
    const group = groups.get(key);
    if (group) group.push(record);
    else groups.set(key, [record]);
  }

  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        if (Math.abs(group[i].amount - group[j].amount) <= NEAR_DUPLICATE_MAX_DIFF) {
          if (!map.has(group[i].id)) map.set(group[i].id, []);
          map.get(group[i].id)!.push(group[j].amount);
          if (!map.has(group[j].id)) map.set(group[j].id, []);
          map.get(group[j].id)!.push(group[i].amount);
        }
      }
    }
  }

  return map;
}
