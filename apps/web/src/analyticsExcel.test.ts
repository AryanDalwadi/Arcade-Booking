import { describe, expect, it } from 'vitest';
import { excelBlob } from './analyticsExcel';

describe('analytics excel', () => {
  it('writes an xlsx zip with the requested sheet names', async () => {
    const blob = excelBlob([
      { name: 'Filters', rows: [['Period', 'month']] },
      { name: 'Revenue', rows: [['Net cash', 34463.67]] },
    ]);
    const bytes = await readBlob(blob);
    const text = new TextDecoder().decode(bytes);
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(text).toContain('Filters');
    expect(text).toContain('Revenue');
    expect(text).toContain('34463.67');
    expect(text).toContain('customWidth="1"');
    expect(text).toContain('xl/styles.xml');
  });
});

function readBlob(blob: Blob) {
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}
