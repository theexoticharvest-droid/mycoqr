/* Publishes MycoQR to Cloudflare Pages (owner 2026-12-07: the GitHub repo goes private, the app moves to a free Cloudflare host).
   Copies only what the phones need into dist/ (the files the service worker keeps, plus sw.js and the font licence: never
   sheets/, the notes or this script), then uploads dist/ with Cloudflare's wrangler.
     node publish.js            the live address, https://tfc-mycoqr.pages.dev
     node publish.js preview    a test address, https://preview.tfc-mycoqr.pages.dev (the live one is not touched)
     node publish.js dry        only make dist/, upload nothing
   Needs: wrangler (npm i -g wrangler) and a one-time "wrangler login" with the farm's Cloudflare account. */
'use strict';
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');

const ROOT = __dirname, OUT = path.join(ROOT, 'dist'), PROJECT = 'tfc-mycoqr';
const branch = process.argv.includes('preview') ? 'preview' : 'main', dry = process.argv.includes('dry');

// the file list comes from the service worker, so a file the app needs offline is always published
const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const shell = JSON.parse(sw.match(/var SHELL = (\[[^\]]*\])/)[1].replace(/'/g, '"'));
const version = (sw.match(/var CACHE = 'mycoqr-(v\d+)'/) || [])[1] || '';
const files = shell.filter(f => f !== './').concat(['sw.js', 'fonts/OFL.txt']);

fs.rmSync(OUT, { recursive: true, force: true });
files.forEach(f => {
  const from = path.join(ROOT, f);
  if (!fs.existsSync(from)) throw new Error('missing: ' + f);
  fs.mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true });
  fs.copyFileSync(from, path.join(OUT, f));
});
// keep the app out of search engines
fs.writeFileSync(path.join(OUT, '_headers'), '/*\n  X-Robots-Tag: noindex\n');
// a real "not found": without a 404.html, Cloudflare Pages answers every unknown address with index.html (200), which the
// service worker would then keep under that address
fs.writeFileSync(path.join(OUT, '404.html'), '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<title>Not found - MycoQR</title><body style="font:16px system-ui,sans-serif;margin:40px 24px;color:#1d2a1f">' +
  '<h1 style="font-size:20px">Not found</h1><p>This page is not part of MycoQR.</p><p><a href="/">Open MycoQR</a></p></body>\n');
console.log('dist/: ' + files.length + ' files, ' + version + ', to ' + (branch === 'main' ? 'the live address' : 'the preview address'));

if (!dry) execSync('wrangler pages deploy dist --project-name=' + PROJECT + ' --branch=' + branch + ' --commit-dirty=true' +
         (version ? ' --commit-message="' + version + '"' : ''), { cwd: ROOT, stdio: 'inherit' });
