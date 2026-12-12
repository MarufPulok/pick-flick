// Run: npx tsx --tsconfig tsconfig.json src/lib/mood-text.check.ts
import assert from 'node:assert';
import { keywordMood } from './mood-text';

assert.deepStrictEqual(keywordMood('cozy korean night'), { genres: ['35', '10751'], languages: ['ko'] });
assert.deepStrictEqual(keywordMood('scary'), { genres: ['27'], languages: [] });
assert.deepStrictEqual(keywordMood('anime'), { genres: ['16'], languages: ['ja'] });
assert.deepStrictEqual(keywordMood('xyzzy'), { genres: [], languages: [] });
assert.ok(!keywordMood('something warm and cozy').genres.includes('10752'));
assert.ok(keywordMood('some thrillers').genres.includes('53'));
console.log('mood-text ok');
