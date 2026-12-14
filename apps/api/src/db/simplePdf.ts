/**
 * A one-page text PDF, like the forms a shop generates: Helvetica 11pt, one line of text per
 * entry, spaces for column alignment. No dependencies, so the seed and the large-data loader
 * can build return forms in the production image.
 */
export function simplePdf(lines: string[]): Buffer {
  // WinAnsi covers the pound and euro signs and accented letters; anything else becomes "?".
  const escape = (s: string) =>
    s
      .replace(/[^\x20-\x7e\u00a0-\u00ff\u20ac]/g, '?')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)')
      .replace(/\u20ac/g, '\\200');
  const text = lines.map((l) => `(${escape(l)}) '`).join(' ');
  const stream = `BT /F1 11 Tf 15 TL 60 760 Td ${text} ET`;
  const streamBytes = Buffer.from(stream, 'latin1');

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null, // the content stream, written below
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let length = chunks[0]!.length;
  const offsets: number[] = [];
  const push = (b: Buffer) => {
    chunks.push(b);
    length += b.length;
  };
  objects.forEach((body, i) => {
    offsets.push(length);
    if (body === null) {
      push(Buffer.from(`${i + 1} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`, 'latin1'));
      push(streamBytes);
      push(Buffer.from('\nendstream\nendobj\n', 'latin1'));
    } else {
      push(Buffer.from(`${i + 1} 0 obj\n${body}\nendobj\n`, 'latin1'));
    }
  });
  const xrefAt = length;
  const xref = [
    `xref\n0 ${objects.length + 1}\n`,
    '0000000000 65535 f \n',
    ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`,
  ].join('');
  push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(chunks);
}

/** The usual return-form layout, filled with the given values. */
export function returnFormPdf(f: {
  orderNumber: string;
  customer: string;
  delivered: string;
  reason: string;
  items: { sku: string; name: string; qty: number; price: string }[];
  total: string;
  notes?: string;
}): Buffer {
  const col = (s: string, w: number) => s.padEnd(w);
  return simplePdf([
    'RETURN REQUEST',
    `Order number: ${f.orderNumber}`,
    `Customer: ${f.customer}`,
    `Delivered on: ${f.delivered}`,
    `Reason for return: ${f.reason}`,
    '',
    'SKU        Item                    Qty   Unit price',
    ...f.items.map(
      (i) =>
        `${col(i.sku, 11)}${col(i.name, 24)}${String(i.qty).padStart(3)}${i.price.padStart(13)}`,
    ),
    '',
    `Total value                             ${f.total}`,
    ...(f.notes ? [`Customer notes: ${f.notes}`] : []),
  ]);
}
