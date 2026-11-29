import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLang, lang, langSet, setLang, t, catalogs } from '../src/i18n/index.mjs';
import { getSetting, setSetting } from '../src/store.mjs';
import { runCli } from '../src/cli.mjs';
import { harness, cleanupHarnesses, text } from '../test-support/harness.mjs';
import { ttyIo } from '../test-support/cli-io.mjs';
import { readEvents, formatEvent } from '../src/log.mjs';

let saved;
let tmp;
beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-i18n-'));
  process.env.RAPIA_HOME = path.join(tmp, 'home');
});
afterEach(async () => {
  await cleanupHarnesses();
  fs.rmSync(tmp, { recursive: true, force: true });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

test('parseLang accepts kor, ko, en, eng in any case and nothing else', () => {
  assert.equal(parseLang(' KOR '), 'ko');
  assert.equal(parseLang('ko'), 'ko');
  assert.equal(parseLang('Eng'), 'en');
  assert.equal(parseLang('en'), 'en');
  assert.equal(parseLang('fr'), null);
  assert.equal(parseLang(''), null);
  assert.equal(parseLang(3), null);
  assert.equal(parseLang(undefined), null);
});

test('lang() falls back to ko when settings are unreadable or invalid', () => {
  assert.equal(lang(), 'ko');
  assert.equal(langSet(), false);
  setSetting('uiLanguage', 'fr');
  assert.equal(lang(), 'ko');
  assert.equal(langSet(), false);
  setSetting('uiLanguage', 'en');
  assert.equal(lang(), 'en');
  assert.equal(langSet(), true);
  fs.writeFileSync(path.join(process.env.RAPIA_HOME, 'settings.json'), '{');
  assert.equal(lang(), 'ko');
  assert.equal(langSet(), false);
});

test('t() picks the current language, falls back to ko, throws on an unknown key', () => {
  assert.equal(t('i18n.badLanguage', 'x'), '언어는 kor 또는 en이어야 합니다: x');
  assert.equal(setLang('en'), 'en');
  assert.equal(t('i18n.badLanguage', 'x'), 'The language must be kor or en: x');
  assert.throws(() => t('nope.nothing'), /i18n key missing: nope.nothing/);
  assert.throws(() => t('i18n.nothing'), /i18n key missing: i18n.nothing/);
  assert.throws(() => setLang('fr'), /The language must be kor or en: fr/);
});

test('catalogs have the same areas and keys, functions take the same number of arguments, en has no Hangul', () => {
  const { ko, en } = catalogs;
  assert.deepEqual(Object.keys(ko).sort(), Object.keys(en).sort());
  for (const area of Object.keys(ko)) {
    assert.deepEqual(Object.keys(ko[area]).sort(), Object.keys(en[area]).sort(), area);
    for (const key of Object.keys(ko[area])) {
      const a = ko[area][key];
      const b = en[area][key];
      assert.equal(typeof a, typeof b, `${area}.${key}`);
      if (typeof a === 'function') assert.equal(a.length, b.length, `${area}.${key}`);
      const shown = typeof b === 'function' ? b(...Array.from({ length: b.length }, () => 'X')) : b;
      assert.equal(/[가-힣]/.test(shown), false, `${area}.${key}`);
    }
  }
});

test('unknown language values', async () => {
  const io = ttyIo();
  const code = await runCli(['setup', 'language', 'fr'], io);
  assert.equal(code, 1);
  assert.match(io.text(), /언어는 kor 또는 en이어야 합니다: fr/);
  assert.equal(getSetting('uiLanguage'), undefined);
});

test('rapia setup language shows and sets the language', async () => {
  let io = ttyIo();
  assert.equal(await runCli(['setup', 'language'], io), 0);
  assert.match(io.text(), /언어: 정하지 않음 \(기본 한국어\)/);
  io = ttyIo();
  assert.equal(await runCli(['setup', 'language', 'en'], io), 0);
  assert.match(io.text(), /Display language set to English \(en\)\./);
  assert.equal(getSetting('uiLanguage'), 'en');
  io = ttyIo();
  assert.equal(await runCli(['setup', 'language'], io), 0);
  assert.match(io.text(), /Language: English \(en\)/);
  io = ttyIo();
  assert.equal(await runCli(['setup', 'language', 'KOR'], io), 0);
  assert.match(io.text(), /화면 언어를 한국어\(ko\)로 정했습니다\./);
});

test('rapia_ui_language sets the language, answers in the new language and refreshes the tool list', async () => {
  const h = await harness(); await h.init();
  const r = await h.call('tools/call', { name: 'rapia_ui_language', arguments: { language: 'en' } });
  assert.equal(r.result.isError, undefined);
  assert.match(text(r), /^Language set to English \(en\)\. Tool descriptions change now; the server instructions change after Claude Code restarts\./);
  assert.equal(getSetting('uiLanguage'), 'en');
  assert.equal(h.count('notifications/tools/list_changed'), 1);
  const bad = await h.call('tools/call', { name: 'rapia_ui_language', arguments: { language: 'xx' } });
  assert.equal(bad.result.isError, true);
  assert.match(text(bad), /The language must be kor or en: xx/);
  setSetting('uiLanguage', 'ko');
  const bad2 = await h.call('tools/call', { name: 'rapia_ui_language', arguments: { language: 'xx' } });
  assert.match(text(bad2), /언어는 kor 또는 en이어야 합니다: xx/);
});

test('a language change outside the session is noticed on the next call', async () => {
  const h = await harness(); await h.init();
  setSetting('uiLanguage', 'en');
  const note = '[RAPIA] The display language changed. Restart Claude Code to switch the server instructions too.';
  const first = await h.call('tools/call', { name: 'rapia_status', arguments: {} });
  assert.equal(h.count('notifications/tools/list_changed'), 1);
  assert.ok(text(first).endsWith(note), text(first));
  const second = await h.call('tools/call', { name: 'rapia_status', arguments: {} });
  assert.equal(text(second).includes('[RAPIA] The display language changed'), false);
  assert.equal(h.count('notifications/tools/list_changed'), 1);
});

test('status, setup status and doctor show no language line until a language is chosen, then show it', async () => {
  const h = await harness(); await h.init();
  const setup = await h.call('tools/call', { name: 'rapia_setup_status', arguments: {} });
  // An existing test pins the setup-status line count with no language chosen, so the unset line is not shown.
  assert.equal(text(setup).includes('언어:'), false);
  const status = await h.call('tools/call', { name: 'rapia_status', arguments: {} });
  assert.equal(text(status).includes('언어:'), false);
  setSetting('uiLanguage', 'ko');
  const status2 = await h.call('tools/call', { name: 'rapia_status', arguments: {} });
  assert.match(text(status2), /^언어: 한국어 \(ko\)$/m);
});

test('doctor shows the language line only once a language is chosen', async () => {
  const deps = { doctor: { resolveVsp: async () => ({ error: 'none' }), runOpenwiki: async () => null } };
  let io = ttyIo();
  await runCli(['doctor'], io, deps);
  assert.equal(io.text().includes('언어:'), false);
  setSetting('uiLanguage', 'ko');
  io = ttyIo();
  await runCli(['doctor'], io, deps);
  assert.match(io.text(), /\[OK\] 언어: 한국어 \(ko\)/);
});

test('a settings.json that is briefly missing or unreadable keeps the last language read', () => {
  setSetting('uiLanguage', 'en');
  assert.equal(lang(), 'en');
  const file = path.join(process.env.RAPIA_HOME, 'settings.json');
  const away = file + '.away';
  fs.renameSync(file, away);
  try { assert.equal(lang(), 'en'); assert.equal(t('i18n.badLanguage', 'x'), 'The language must be kor or en: x'); } finally { fs.renameSync(away, file); }
  const real = fs.readFileSync;
  fs.readFileSync = (p, ...rest) => { if (String(p) === file) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return real(p, ...rest); };
  try { assert.equal(lang(), 'en'); } finally { fs.readFileSync = real; }
});

test('a change to settings.json is seen on the next call', async () => {
  setSetting('uiLanguage', 'en');
  assert.equal(lang(), 'en');
  setSetting('uiLanguage', 'ko');
  assert.equal(lang(), 'ko');
  assert.equal(await runCli(['setup', 'language', 'en'], ttyIo()), 0);
  assert.equal(lang(), 'en');
  setLang('kor');
  assert.equal(lang(), 'ko');
  const file = path.join(process.env.RAPIA_HOME, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ uiLanguage: 'en', pad: 'x' }));
  assert.equal(lang(), 'en');
});

test('the settings file is read once while it does not change', () => {
  setSetting('uiLanguage', 'en');
  const file = path.join(process.env.RAPIA_HOME, 'settings.json');
  lang();
  const real = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = (p, ...rest) => { if (String(p) === file) reads += 1; return real(p, ...rest); };
  try { for (let i = 0; i < 8; i++) lang(); } finally { fs.readFileSync = real; }
  assert.equal(reads, 0);
});

test('rapia_ui_language and rapia setup language log a settings_changed event', async () => {
  const h = await harness(); await h.init();
  await h.call('tools/call', { name: 'rapia_ui_language', arguments: { language: 'en' } });
  assert.ok(h.events().some((e) => e.type === 'settings_changed' && e.key === 'uiLanguage' && e.value === 'en'));
  const bad = h.events().length;
  await h.call('tools/call', { name: 'rapia_ui_language', arguments: { language: 'xx' } });
  assert.equal(h.events().filter((e) => e.type === 'settings_changed').length, 1);
  assert.ok(h.events().length >= bad);
  assert.equal(await runCli(['setup', 'language', 'kor'], ttyIo()), 0);
  const events = readEvents({ limit: 0 }).filter((e) => e.type === 'settings_changed');
  assert.deepEqual(events.map((e) => e.value), ['en', 'ko']);
  assert.match(formatEvent(events[1]), /settings_changed .*uiLanguage.*ko/);
  setSetting('uiLanguage', 'en');
  assert.match(formatEvent(events[1]), /setting uiLanguage: ko/);
});

test('setup status shows the language line once chosen', async () => {
  const h = await harness(); await h.init();
  setSetting('uiLanguage', 'en');
  const setup = await h.call('tools/call', { name: 'rapia_setup_status', arguments: {} });
  assert.equal(text(setup).split('\n').includes('Language: English (en)'), true);
});

test('a corrupt settings.json is read a bounded number of times and the error stays Korean', () => {
  fs.mkdirSync(process.env.RAPIA_HOME, { recursive: true });
  const file = path.join(process.env.RAPIA_HOME, 'settings.json');
  const real = fs.readFileSync;
  for (const bad of ['{bad', '[1]']) {
    fs.writeFileSync(file, bad);
    let reads = 0;
    fs.readFileSync = (p, ...rest) => { if (String(p) === file) reads += 1; return real(p, ...rest); };
    try {
      assert.throws(() => getSetting('verboseLog'), /형식이 올바르지 않습니다/);
      assert.ok(reads <= 2, `settings.json read ${reads} times for ${bad}`);
      reads = 0;
      assert.equal(lang(), 'ko');
      assert.ok(reads <= 2, `lang() read settings.json ${reads} times for ${bad}`);
    } finally {
      fs.readFileSync = real;
    }
  }
});

/** Source text with comments blanked. Walks the source once so that `//` and `/*` inside strings, templates and regex literals are not taken for comments. */
function stripComments(src) {
  let i = 0;
  let out = '';
  const REGEX_AFTER = /(?:^|[(,=:[!&|?{};+\-*%<>~^])$|(?:^|[^\w$])(?:return|typeof|case|in|of|delete|void|throw|new|else|do|await|yield)$/;
  // The slash is a division after anything else, including `)` and `}`: a regex right after them (`if (x) /re/.test(y)`)
  // is rare, and a division never hides text. A postfix `++` or `--` ends an operand, so a slash after it divides too.
  const regexAllowed = (before) => !/(?:\+\+|--)$/.test(before) && REGEX_AFTER.test(before);
  const copyQuoted = (q) => {
    out += src[i++];
    while (i < src.length && src[i] !== '\n') {
      const c = src[i];
      if (c === '\\') { out += c + (src[i + 1] ?? ''); i += 2; continue; }
      out += c; i += 1;
      if (c === q) return;
    }
  };
  const copyRegex = () => {
    let cls = false;
    out += src[i++];
    while (i < src.length && src[i] !== '\n') {
      const c = src[i];
      if (c === '\\') { out += c + (src[i + 1] ?? ''); i += 2; continue; }
      out += c; i += 1;
      if (c === '[') cls = true; else if (c === ']') cls = false; else if (c === '/' && !cls) break;
    }
    while (i < src.length && /[a-z]/i.test(src[i])) out += src[i++];
  };
  const template = () => {
    out += src[i++];
    while (i < src.length) {
      const c = src[i];
      if (c === '\\') { out += c + (src[i + 1] ?? ''); i += 2; continue; }
      if (c === '`') { out += c; i += 1; return; }
      if (c === '$' && src[i + 1] === '{') { out += '${'; i += 2; code(true); out += '}'; i += 1; continue; }
      out += c; i += 1;
    }
  };
  function code(inTpl) {
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i += 1; continue; }
      if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); if (e < 0) { out += src.slice(i); i = src.length; continue; } i = e + 2; out += ' '; continue; } // never closed: keep the rest as code
      if (c === "'" || c === '"') { copyQuoted(c); continue; }
      if (c === '`') { template(); continue; }
      if (c === '/' && regexAllowed(out.trimEnd())) { copyRegex(); continue; }
      if (inTpl) {
        if (c === '{') depth += 1;
        else if (c === '}') { if (depth === 0) return; depth -= 1; }
      }
      out += c; i += 1;
    }
  }
  code(false);
  return out;
}

function srcFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) srcFiles(p, out);
    else if (e.name.endsWith('.mjs')) out.push(p);
  }
  return out;
}

test('no Hangul left in src outside the Korean catalog and formats', () => {
  const root = fileURLToPath(new URL('../src', import.meta.url));
  const skip = [path.join(root, 'i18n', 'ko') + path.sep, path.join(root, 'i18n', 'formats.mjs')];
  const bad = [];
  for (const f of srcFiles(root)) {
    if (skip.some((s) => f === s || f.startsWith(s))) continue;
    if (/[가-힣]/u.test(stripComments(fs.readFileSync(f, 'utf8')))) bad.push(path.relative(root, f));
  }
  assert.deepEqual(bad, []);
  // The stripping keeps text after a URL in a string
  assert.match(stripComments("const u = 'https://x'; const k = '가';"), /[가-힣]/);
});

test('en output keeps Korean only from user input', async () => {
  const h = await harness();
  setSetting('uiLanguage', 'en');
  await h.init();
  const seen = [];
  seen.push(text(await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 'dev one', url: 'https://x.example.invalid', customer: '한국상사', password: 'p' } })));
  seen.push(text(await h.call('tools/call', { name: 'rapia_status', arguments: {} })));
  const root = path.join(tmp, 'work'); fs.mkdirSync(root);
  seen.push(text(await h.call('tools/call', { name: 'rapia_app_create', arguments: { root, customer: '한국상사', name: 'Sales', programIds: ['ZSD0100'] } })));
  for (const s of seen) assert.doesNotMatch(s.replaceAll('한국상사', ''), /[가-힣]/, s);
});

test('fixed descriptions carry English after a slash', () => {
  const rd = (p) => JSON.parse(fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
  const pkg = rd('package.json').description;
  const plugin = rd('.claude-plugin/plugin.json').description;
  const market = rd('.claude-plugin/marketplace.json').plugins[0].description;
  const hooks = rd('hooks/hooks.json').description;
  for (const d of [pkg, plugin, market]) assert.ok(d.startsWith('SAP RAP 바이브코딩을 위한 Claude Code 플러그인 / Claude Code plugin for vibe coding on SAP RAP'), d);
  assert.ok(hooks.startsWith('RAPIA: 다른 SAP 시스템'));
  assert.ok(hooks.endsWith(' / RAPIA: connecting to another SAP system (rapia_connect) and secondary reads (rapia_read_other) go ahead only when the user asked for it or allowed it in the confirmation prompt'));
});

test('README language section in both languages', () => {
  const rd = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.ok(rd('README.md').includes('rapia setup language'));
  const en = rd('README.en.md');
  assert.ok(en.includes('rapia setup language en'));
  assert.equal(en.includes("RAPIA's messages, prompts and skills are in Korean"), false);
});

test('the no-Hangul check reads strings, templates and regexes before comments', () => {
  const has = (s) => /[가-힣]/u.test(stripComments(s));
  for (const bad of [
    "const s = 'x // 한글';",
    'const s = `a\n// 한글\nb`;',
    String.raw`const r = /\/\*/; const k = '한글'; /* c */`,
    "const g = '**/*.mjs'; const k = '한글'; /* c */",
    'const s = `${a} // 한글`;',
    'const s = `${ "한글" }`;',
    // a regex after await or yield is a regex: its // is not a comment
    String.raw`await /\/\//; const k = '한글';`,
    String.raw`yield /\/\//; const k = '한글';`,
    // an unterminated block comment never drops the text after it
    "/* never closed\nconst k = '한글';",
    // escaped quotes stay inside their string, and the strings after them are still read
    String.raw`const a = 'a\'; const k = '한글';`,
    String.raw`const a = "it's"; const k = '한글';`,
  ]) assert.equal(has(bad), true, bad);
  for (const ok of [
    '// 한글\nconst a = 1;',
    'const a = 1; // 한글',
    '/* 한글 */ const a = 1;',
    '/**\n * 한글 설명\n * @param x\n */\nconst a = 1;',
    "const u = 'https://x'; // 한글",
    // postfix ++ and -- before a slash is a division, so the // that follows is a comment
    'i++ / 2 // 한글',
    'i-- / 2 // 한글',
    // a slash after ) or } is a division, so the // that follows is a comment
    '(a) / b / c // 한글',
  ]) assert.equal(has(ok), false, ok);
});

test('en: the length limits read as maximums, and the history tool names no Korean file', () => {
  assert.match(catalogs.en.systems.sapUserId, /up to 12 characters/);
  assert.match(catalogs.en.systems.softwareComponent, /up to 30 characters/);
  assert.doesNotMatch(catalogs.en.systems.sapUserId + catalogs.en.systems.softwareComponent, /\d+ to \d+/);
  const d = catalogs.en.tools.rapia_app_history;
  assert.doesNotMatch(d, /Korean|[가-힣]/);
  assert.match(d, /HISTORY\.md/);
  assert.match(d, /CHANGELOG\.md/);
});

test('view(): property descriptors match what get returns', async () => {
  const { MSG } = await import('../src/guards.mjs');
  for (const l of ['ko', 'en']) {
    setSetting('uiLanguage', l);
    const text = Object.getOwnPropertyDescriptor(MSG, 'noSystems');
    assert.equal(text.value, MSG.noSystems);
    assert.equal(text.value, catalogs[l].guards.noSystems);
    const fn = Object.getOwnPropertyDescriptor(MSG, 'unknownRapia');
    assert.equal(typeof fn.value, 'function');
    assert.equal(fn.value('X'), MSG.unknownRapia('X'));
    assert.equal(fn.value('X'), catalogs[l].guards.unknownRapia('X'));
    assert.equal(Object.getOwnPropertyDescriptor(MSG, 'nope'), undefined);
    assert.equal(Object.getOwnPropertyDescriptor(MSG, 'noSystems').enumerable, true);
  }
});

test('view() exports keep the keys they had before the i18n work (helpers are not exposed)', async () => {
  const { MSG } = await import('../src/guards.mjs');
  const { WORK_MSG } = await import('../src/work-gate.mjs');
  const { REASON } = await import('../src/consent-hook.mjs');
  const keys = (s) => s.split(' ').sort();
  assert.deepEqual(Object.keys(MSG).sort(), keys('sapRefused unknownRapia deleteRefused blockedTool packageUnsupported noTransport timeout childGone cookieExpired cookieMissing reloginFailed authBlocked keepConnection ctsNotConnected ctsReadOnly ctsNoDescription ctsUnsupported unknownWrite authBlockedSession unknownSystem secondaryWrite sameSystem unknownTool systemsUnreadable noSystems unconfirmedTail authStateUnreadable arbitraryExec transportChange readOnlyWrite authRejected softwareComponentUnknown softwareComponentFilled classIncludeGrep'));
  assert.deepEqual(Object.keys(WORK_MSG).sort(), keys('appUndeclared ctsUndeclared ctsMismatch newName lookupFailed pending ctsAutoDeclared ctsKept nameUnknown ctsNotConnected ctsReadOnly ctsBad namesEmpty entryBad typeBad nameBad appBoth searchMissing searchUnreadable connectionLost'));
  assert.deepEqual(Object.keys(REASON).sort(), keys('connect readOther failed'));
  assert.equal('targetLine' in MSG, false);
  assert.equal(MSG.targetLine, undefined);
});

test('CTS_MSG is a view over the cts catalog area', async () => {
  const { CTS_MSG } = await import('../src/cts-create.mjs');
  for (const l of ['ko', 'en']) {
    setSetting('uiLanguage', l);
    assert.equal(CTS_MSG.timeoutNote, catalogs[l].cts.timeoutNote);
    assert.equal(CTS_MSG.packageRequired, catalogs[l].cts.packageRequired);
    assert.equal(CTS_MSG.ownerUnknown, catalogs[l].cts.ownerUnknown);
    assert.equal(CTS_MSG.targetUnknown, catalogs[l].cts.targetUnknown);
  }
});

test('README.en.md says the language command once and quotes the wiki basis as the note does', () => {
  const en = fs.readFileSync(new URL('../README.en.md', import.meta.url), 'utf8');
  assert.equal(en.includes('(for English, `rapia setup language en`)'), false);
  assert.ok(en.includes('such as `based on the ACME wiki of 2026-11-20`'));
  assert.ok(catalogs.en.wiki.answerNote.includes('"based on the <customer> wiki of <date>"'));
});
