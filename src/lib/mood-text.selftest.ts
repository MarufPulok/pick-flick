import { keywordMood } from './mood-text';
import assert from 'node:assert';
const sort = (x: string[]) => [...x].sort();
const cases: [string, string[], string[], string][] = [
  ['time travel english', [], ['en'], 'time travel'],
  ['horror comedy english or hindi', ['27', '35'], ['en', 'hi'], ''],
  ["I'm in the mood for a heist movie", [], [], 'heist'],
  ['something cozy', ['10751', '35'], [], ''],
  ['korean zombie thrillers', ['53'], ['ko'], 'zombie'],
];
for (const [text, g, l, theme] of cases) {
  const got = keywordMood(text);
  assert.deepStrictEqual({ g: sort(got.genres), l: sort(got.languages), theme: got.theme }, { g: sort(g), l: sort(l), theme }, text);
}
console.log('ok');
