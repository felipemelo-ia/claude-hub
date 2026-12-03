// teste: node test-theme.js
const assert = require('assert');
const T = require('./ui/theme');
assert.strictEqual(T.merge().preset, 'gelo');
assert.strictEqual(T.merge({}, { preset: 'noite' }).preset, 'noite');
assert.strictEqual(T.merge({ preset: 'noite' }, { preset: '<x>' }).preset, 'noite');
assert.strictEqual(T.merge({}, { preset: '__proto__' }).preset, 'gelo');
assert.strictEqual(T.merge({}, { accent: 'red;}' }).accent, '');
assert.strictEqual(T.merge({}, { glass: 99 }).glass, 0);
assert.strictEqual(T.merge({ compact: { ram: true } }, { compact: { clock: true } }).compact.ram, true);
assert.strictEqual(T.merge({}, { tabs: { sys: false, claude: false, usage: false, widgets: false } }).tabs.sys, true);
assert.ok(T.cssVars({ glass: 20 }).ink.startsWith('rgba('));
assert.strictEqual(T.cssVars({ accent: '#FFEE88' })['on-accent'], '#08183A');
for (const p of Object.keys(T.PRESETS)) assert.deepStrictEqual(Object.keys(T.PRESETS[p].vars).sort(), Object.keys(T.PRESETS.preto.vars).sort(), p);
console.log('tema ok');
