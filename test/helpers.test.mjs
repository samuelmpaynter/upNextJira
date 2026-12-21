import assert from 'assert';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { fmtSeconds, adfToText, truncate, buildJql, remapClasses } = require('../upnextjira.user.js');

// fmtSeconds
assert.strictEqual(fmtSeconds(null), '—');
assert.strictEqual(fmtSeconds(undefined), '—');
assert.strictEqual(fmtSeconds(0), '0m');
assert.strictEqual(fmtSeconds(30), '<1m');
assert.strictEqual(fmtSeconds(60), '1m');
assert.strictEqual(fmtSeconds(3600), '1h');
assert.strictEqual(fmtSeconds(5400), '1h 30m');
assert.strictEqual(fmtSeconds(36000), '1d 2h');
assert.strictEqual(fmtSeconds(28800), '1d');

// adfToText
assert.strictEqual(adfToText(null), '');
assert.strictEqual(adfToText('x'), '');
assert.strictEqual(
  adfToText({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }, { type: 'text', text: ' world' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Second' }] },
    ],
  }),
  'Hello world Second'
);
assert.strictEqual(
  adfToText({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Hi ' },
          { type: 'mention', attrs: { text: '@Bob' } },
          { type: 'hardBreak' },
          { type: 'text', text: 'bye' },
        ],
      },
    ],
  }),
  'Hi @Bob bye'
);
assert.strictEqual(
  adfToText({
    type: 'doc',
    content: [
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'b' }] }] },
        ],
      },
    ],
  }),
  'a b'
);

assert.strictEqual(fmtSeconds(-5), '—');
assert.strictEqual(fmtSeconds(NaN), '—');
assert.strictEqual(fmtSeconds(Infinity), '—');

assert.strictEqual(adfToText({ type: 'status', attrs: { text: 'Done' } }), 'Done');
assert.strictEqual(adfToText({ type: 'date', attrs: { timestamp: '1700000000000' } }), '2023-11-14');
assert.strictEqual(adfToText({ type: 'date', attrs: { timestamp: 1700000000000 } }), '2023-11-14');
assert.strictEqual(adfToText({ type: 'date', attrs: {} }), '');
assert.strictEqual(
  adfToText({ type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'State: ' }, { type: 'status', attrs: { text: 'Done' } }] }] }),
  'State: Done'
);
assert.strictEqual(adfToText({ type: 'mediaSingle', content: [{ type: 'media', attrs: {} }] }), '[attachment]');

// truncate
assert.strictEqual(truncate('ab😀cd', 3), 'ab😀…');
assert.strictEqual(truncate('abc', 5), 'abc');
assert.strictEqual(truncate('abcdef', 3), 'abc…');
assert.strictEqual(truncate('x'.repeat(250)).length, 201);
assert.strictEqual(truncate(null), '');

// buildJql
assert.strictEqual(
  buildJql(),
  'assignee = currentUser() AND statusCategory != Done ORDER BY priority DESC, updated DESC'
);

// remapClasses
assert.deepStrictEqual(remapClasses(['_1UtDYzjTy9'], ['_1UtDYzZpcK'], false), ['_1UtDYzZpcK']);
assert.deepStrictEqual(remapClasses(['a', '_0KLXruY9q9'], ['_1UtDYzZpcK'], true), ['a']);
assert.deepStrictEqual(remapClasses(['a', '_0KLXruY9q9'], ['_1UtDYzZpcK'], false), ['a', '_0KLXruY9q9']);
assert.deepStrictEqual(
  remapClasses(['_1UtDYzjTy9', 'x', '_1UtDYzjTy9', '_4Gpka1kLmD', 'x'], ['_4Gpka1s4Fm', '_1UtDYzZpcK'], true),
  ['_1UtDYzZpcK', 'x', '_4Gpka1s4Fm']
);
assert.deepStrictEqual(remapClasses(['_short', 'plain'], [], true), ['_short', 'plain']);

console.log('All helper tests passed');
