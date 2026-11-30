import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Exercise the same upload and parsing path as a reader importing their files.
export async function seedBooks(request, apiBase) {
  const books = [];
  for (const name of ['field-notes.epub', 'tides.epub', 'moon.epub']) {
    const data = await readFile(new URL('./fixtures/books/' + name, import.meta.url));
    const response = await request.post(apiBase + '/docs?name=' + encodeURIComponent(name), {
      data, headers: { 'Content-Type': 'application/octet-stream' },
    });
    assert.ok(response.ok(), name + ' upload returned ' + response.status());
    books.push(await response.json());
  }
  return books;
}
