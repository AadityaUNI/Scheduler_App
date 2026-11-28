'use strict';

// Stands in for preload.js when the widget runs on the phone (Android app
// built with Capacitor). Data lives in localStorage. On first launch it is
// filled from seed.json, the PC's schedule copied in at build time.

(function () {
  const L = window.Logic;
  const DATA_KEY = 'study-tracker-data';
  const SEED_KEY = 'study-tracker-seeded-at';

  function stamp() {
    const d = new Date();
    return `${L.toISODate(d)}_${L.pad2(d.getHours())}${L.pad2(d.getMinutes())}${L.pad2(d.getSeconds())}`;
  }

  async function readSeed() {
    try {
      const res = await fetch('seed.json', { cache: 'no-store' });
      if (!res.ok) return null;
      const seed = await res.json();
      const result = L.validateData(seed && seed.data);
      return result.ok ? { seededAt: String(seed.seededAt || ''), data: result.data } : null;
    } catch (e) {
      return null;
    }
  }

  function store(data) {
    localStorage.setItem(DATA_KEY, JSON.stringify(data));
  }

  function useSeed(seed) {
    store(seed.data);
    localStorage.setItem(SEED_KEY, seed.seededAt);
    return seed.data;
  }

  function seedLabel(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? 'a newer build'
      : d.toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  }

  async function loadData() {
    const seed = await readSeed();
    const raw = localStorage.getItem(DATA_KEY);

    if (raw === null) {
      return { data: seed ? useSeed(seed) : L.emptyData(), notice: null, path: null };
    }

    let data = null;
    let reason = null;
    try {
      const result = L.validateData(JSON.parse(raw));
      if (result.ok) data = result.data;
      else reason = result.error;
    } catch (err) {
      reason = `The saved data isn't valid JSON (${err.message}).`;
    }

    if (!data) {
      // Keep the broken copy instead of throwing it away.
      localStorage.setItem(`${DATA_KEY}-corrupt-${stamp()}`, raw);
      localStorage.removeItem(DATA_KEY);
      if (seed) return { data: useSeed(seed), notice: null, path: null };
      return { data: L.emptyData(), notice: { kind: 'corrupt', message: reason }, path: null };
    }

    // An updated app brings a newer schedule from the PC. Ask before replacing
    // whatever was ticked on the phone.
    if (seed && seed.seededAt && seed.seededAt > (localStorage.getItem(SEED_KEY) || '')) {
      const replace = window.confirm(
        `This version of the app includes your schedule from the PC (${seedLabel(seed.seededAt)}).\n\n`
        + 'Replace what is on this phone with it? Times you ticked here since then will be lost.');
      if (replace) return { data: useSeed(seed), notice: null, path: null };
      localStorage.setItem(SEED_KEY, seed.seededAt); // don't ask again for this version
    }

    return { data, notice: null, path: null };
  }

  async function saveData(data) {
    const result = L.validateData(data);
    if (!result.ok) return { ok: false, error: `Refusing to save invalid data: ${result.error}` };
    try {
      store(result.data);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  window.api = {
    platform: 'web',
    loadData,
    saveData,
    onDataChanged: () => {}, // only one window on the phone
  };
})();
