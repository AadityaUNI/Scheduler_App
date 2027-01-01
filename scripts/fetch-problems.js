// Downloads the LeetCode and USACO problem lists and writes the snapshot that
// ships inside the app: src/data/catalog.json. Run with `npm run catalog`.
const fs = require('fs');
const path = require('path');
const Catalog = require('../dist-electron/src/shared/catalog.js');

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (study-tracker)' } });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

(async () => {
  const [lcRaw, usRaw] = await Promise.all([getJson(Catalog.SOURCES.leetcode), getJson(Catalog.SOURCES.usaco)]);
  const catalog = {
    fetchedAt: new Date().toISOString(),
    leetcode: Catalog.normalizeLeetcode(lcRaw),
    usaco: Catalog.normalizeUsaco(usRaw),
  };
  if (!Catalog.isValidCatalog(catalog)) {
    throw new Error(`Lists look incomplete: ${catalog.leetcode.length} LeetCode, ${catalog.usaco.length} USACO.`);
  }
  const out = path.join(__dirname, '..', 'src', 'data', 'catalog.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(catalog));
  console.log(`Wrote ${out}: ${catalog.leetcode.length} LeetCode, ${catalog.usaco.length} USACO problems.`);
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
