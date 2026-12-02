import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC_DIR = join(ROOT, 'src');
const ASSETS_DIR = join(ROOT, 'assets', 'swarm_board');
const LIB_DIR = join(ROOT, 'lib');

function rewriteRelativeImports(code) {
  return code
    .replace(/(from\s+['"])(\.\.?\/[^'"]+)\.ts(['"])/g, '$1$2.js$3')
    .replace(/(import\s*\(\s*['"])(\.\.?\/[^'"]+)\.ts(['"]\s*\))/g, '$1$2.js$3');
}

function stripTs(code, filePath) {
  const stripped = stripTypeScriptTypes(code, { mode: 'strip', sourceUrl: filePath });
  return rewriteRelativeImports(stripped);
}

function walkTsFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (extname(entry) === '.ts' && !entry.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

function buildHost() {
  const hostFiles = [
    join(SRC_DIR, 'index.ts'),
    ...walkTsFiles(join(SRC_DIR, 'host')),
  ];
  for (const srcFile of hostFiles) {
    const rel = relative(SRC_DIR, srcFile).replace(/\.ts$/, '.js');
    const outFile = join(LIB_DIR, rel);
    mkdirSync(dirname(outFile), { recursive: true });
    const raw = readFileSync(srcFile, 'utf8');
    const js = stripTs(raw, rel);
    writeFileSync(outFile, js, 'utf8');
  }
}

function buildTypes() {
  const typesDir = join(LIB_DIR, 'types');
  mkdirSync(typesDir, { recursive: true });
  const dtsSrc = join(SRC_DIR, 'public-types.d.ts');
  writeFileSync(join(typesDir, 'index.d.ts'), readFileSync(dtsSrc, 'utf8'), 'utf8');
}

function assembleEmbeddedBoardHtml() {
  const rawHtml = readFileSync(join(ASSETS_DIR, 'index.html'), 'utf8');
  const stylesCss = readFileSync(join(ASSETS_DIR, 'styles.css'), 'utf8');
  const hiveCss = readFileSync(join(ASSETS_DIR, 'hive.css'), 'utf8');
  const preloadJs = readFileSync(join(ASSETS_DIR, 'preload.js'), 'utf8');
  const gifJs = readFileSync(join(ASSETS_DIR, 'gif.js'), 'utf8');
  const hiveJs = readFileSync(join(ASSETS_DIR, 'hive.js'), 'utf8');
  const appJs = readFileSync(join(ASSETS_DIR, 'app.js'), 'utf8');

  const safeInlineScript = (code) =>
    `<script>\n${code.replace(/<\/script/gi, () => '<\\/script')}\n</script>`;

  // IMPORTANT: Always pass () => replacement functions to String.prototype.replace
  // so `$&`, `$'`, `` $` ``, and `$$` inside JS/CSS source are NEVER expanded!
  const assembled = rawHtml
    .replace(
      '<script src="./preload.js"></script>',
      () =>
        `<script id="dsh-swarm-init" type="application/json">__DSH_SWARM_INIT__</script>\n  ${safeInlineScript(preloadJs)}`,
    )
    .replace('<link rel="stylesheet" href="./styles.css">', () => `<style>\n${stylesCss}\n</style>`)
    .replace('<link rel="stylesheet" href="./hive.css">', () => `<style>\n${hiveCss}\n</style>`)
    .replace('<script src="./gif.js"></script>', () => safeInlineScript(gifJs))
    .replace('<script src="./hive.js"></script>', () => safeInlineScript(hiveJs))
    .replace('<script src="./app.js"></script>', () => safeInlineScript(appJs));

  // Build-time integrity verification: ensure every inline JS <script> block parses cleanly!
  const scriptMatches = [...assembled.matchAll(/<script(?![^>]*application\/json)[^>]*>([\s\S]*?)<\/script>/gi)];
  if (scriptMatches.length !== 4) {
    throw new Error(`Expected exactly 4 executable <script> blocks in assembled HTML, got ${scriptMatches.length}`);
  }
  scriptMatches.forEach((m, idx) => {
    new Script(m[1], { filename: `embedded-board-script-${idx}.js` });
  });
  if (!assembled.trimEnd().endsWith('</html>')) {
    throw new Error('Assembled HTML was truncated or corrupted (does not end with </html>)');
  }

  return assembled;
}

function buildClient() {
  const clientEntry = join(SRC_DIR, 'client', 'index.js');
  const body = readFileSync(clientEntry, 'utf8');
  const embeddedHtml = assembleEmbeddedBoardHtml();
  const bootstrapJs = readFileSync(join(ASSETS_DIR, 'narrator_bootstrap.js'), 'utf8');

  const injectedConstants =
    `const __EMBEDDED_SWARM_BOARD_HTML__ = ${JSON.stringify(embeddedHtml)};\n` +
    `const __EMBEDDED_NARRATOR_BOOTSTRAP_JS__ = ${JSON.stringify(bootstrapJs)};\n`;

  const wrapped = `window.__ModuleLoader__.load({
\tid: "dsh-swarm",
\tfactory: (require) => {
\t\tvar module = { exports: {} };
\t\tvar exports = module.exports;
\t\tObject.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
${injectedConstants}
${body}
\t\treturn module.exports;
\t}
});
`;
  new Script(wrapped, { filename: 'lib/client.js' });
  writeFileSync(join(LIB_DIR, 'client.js'), wrapped, 'utf8');
}

rmSync(LIB_DIR, { recursive: true, force: true });
mkdirSync(LIB_DIR, { recursive: true });
buildHost();
buildTypes();
buildClient();
console.log('dsh-swarm: built and verified lib/index.js, lib/host/*, lib/types/index.d.ts, and lib/client.js');
