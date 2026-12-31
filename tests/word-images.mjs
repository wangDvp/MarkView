// Run with CHROME_PATH pointing to Chrome for Testing: node tests/word-images.mjs
// Uses a disposable profile, local fixtures and DOCX download. Requires unzip.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = fileURLToPath(new URL('../', import.meta.url));
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'markview-word-'));
const folder = path.join(temp, '配置手册');
const source = path.join(folder, '示例.md');
const icon = path.join(root, 'icons/icon128.png');
let browser;
try {
  await fs.mkdir(path.join(folder, '图片和附件'), { recursive: true });
  await fs.copyFile(icon, path.join(folder, '图片和附件', 'connection.png'));
  await fs.copyFile(icon, path.join(folder, 'local.png'));
  await fs.copyFile(icon, path.join(temp, 'outside.png'));
  await fs.copyFile(icon, path.join(folder, 'other.txt'));
  await fs.copyFile(icon, path.join(folder, 'large.png'));
  await fs.truncate(path.join(folder, 'large.png'), 5 * 1024 * 1024 + 1);
  await fs.writeFile(source, [
    '![连接测试](图片和附件/connection.png)',
    '![同目录](./local.png)',
    '![上级目录](../outside.png)',
    '![错误类型](other.txt)',
    '![超限](large.png)',
    '![缺失](missing.png)',
    '![](missing-no-label.png)',
  ].join('\n\n'));

  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH,
    enableExtensions: [root],
    args: ['--disable-background-networking', '--disable-sync'],
  });
  await browser.defaultBrowserContext().setDownloadBehavior({ policy: 'allow', downloadPath: temp });
  const worker = await browser.waitForTarget(t => t.type() === 'service_worker' && t.url().endsWith('/background.js'));
  const page = await browser.newPage();
  await page.goto('chrome://extensions');
  await page.evaluate(extensionId => new Promise((resolve, reject) => {
    chrome.developerPrivate.updateExtensionConfiguration({ extensionId, fileAccess: true }, () => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve();
    });
  }), new URL(worker.url()).host);
  await page.goto(pathToFileURL(source).href);
  await page.waitForFunction(() =>
    document.querySelector('#__mdp_overlay__')?.shadowRoot.querySelector('.mdp-markdown img')?.naturalWidth === 128);
  console.log('PASS local PNG visible in preview');
  await page.evaluate(() => document.querySelector('#__mdp_overlay__').shadowRoot.querySelector('[data-action=word]').click());
  const docx = path.join(temp, '示例.docx');
  for (let i = 0; i < 150 && !(await fs.stat(docx).catch(() => null)); i++) await delay(100);
  const read = entry => execFileSync('unzip', ['-p', docx, entry]);
  const xml = read('word/document.xml').toString();
  const rels = read('word/_rels/document.xml.rels').toString();
  for (const alt of ['连接测试', '同目录']) {
    assert.ok(!xml.includes(`[图片：${alt}]`), `${alt} unexpectedly exported as placeholder`);
    const drawing = xml.match(/<w:drawing>.*?<\/w:drawing>/g)?.find(item => item.includes(`descr="${alt}"`));
    const id = drawing?.match(/r:embed="(rId\d+)"/)?.[1];
    assert.ok(id, `missing embedded drawing for ${alt}`);
    const target = rels.match(new RegExp(`Id="${id}" Type="[^"]+/image" Target="(media/image[0-9]+[.]png)"`))?.[1];
    assert.ok(target);
    const png = read(`word/${target}`);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), 128);
  }
  for (const alt of ['上级目录', '错误类型', '超限', '缺失']) assert.ok(xml.includes(`[图片：${alt}]`), alt);
  assert.ok(!xml.includes('file:///'), 'local path exposed in Word');
  console.log('PASS DOCX embedded local PNGs, relationships and restricted/missing image fallback');
} finally {
  await browser?.close();
  await fs.rm(temp, { recursive: true, force: true });
}
