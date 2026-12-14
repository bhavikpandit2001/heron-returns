// Writes every fixture form to test/fixtures/pdfs/<name>.pdf for uploading by hand.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildPdf, FORMS } from './forms.js';

const dir = fileURLToPath(new URL('./pdfs/', import.meta.url));
mkdirSync(dir, { recursive: true });
for (const form of FORMS) {
  writeFileSync(`${dir}${form.name}.pdf`, await buildPdf(form));
  console.log(`${form.name}.pdf  ${form.covers}`);
}
