const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const logic = require('../js/whereshot-logic.js');
const ExifReader = require('../vendor/exifreader/exif-reader.min.js');

// Minimal synthetic JPEG containing only a TIFF Make tag. No real image or location data.
const tiff = Buffer.from('49492a000800000001000f0102000a0000001a0000000000000053796e74686574696300', 'hex');
const payload = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
const length = Buffer.alloc(2);
length.writeUInt16BE(payload.length + 2);
const valid = Buffer.concat([Buffer.from('ffd8ffe1', 'hex'), length, payload, Buffer.from('ffd9', 'hex')]);
const damaged = Buffer.from([0, 1, 2, 3]);
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

function setup() {
  const events = [];
  const loading = [];
  const context = {
    console, Uint8Array, WhereShotLogic: logic, ExifReader,
    document: { readyState: 'loading', addEventListener() {}, getElementById() { return { replaceChildren() {} }; } },
    window: {}, confirm: () => true,
  };
  context.window.I18n = { t: key => key };
  context.window.WhereShotUtils = {
    FileUtils: { validateFile: () => ({ isValid: true, errors: [] }) },
    UIUtils: { showLoading: (_, value) => loading.push(value), showError: key => events.push(key),
      showSuccess: key => events.push(key) },
    SecurityUtils: { clearSensitiveData(data) { for (const key in data) data[key] = null; } },
  };
  context.window.WhereShotMapController = { resetMap() {}, toggleManualLocationMode() {} };
  context.window.WhereShotSunCalculator = { clearData() {} };
  vm.createContext(context);
  for (const file of ['exif-parser.js', 'main.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file), 'utf8'), context);
  }
  const app = context.window.WhereShotApp;
  for (const method of ['hideImagePreview', 'resetUI', 'renderFileInfo', 'renderDropZone', 'showImagePreview',
    'chooseOffset', 'updateExifDisplay', 'renderHash', 'showAnalysisResults', 'refreshAnalysis']) app[method] = () => {};
  app.updateEstimation = () => { app.currentEstimationResult = { estimatedUtcMs: null }; };
  return { app, parser: context.window.WhereShotExifParser, events, loading };
}

for (const currentFails of [true, false]) {
  test(`each selection retains its own Exif outcome when the older ${currentFails ? 'success' : 'failure'} finishes during hashing`, async () => {
    const { app, parser, events } = setup();
    const oldRead = deferred();
    const hash = deferred();
    const hashing = deferred();
    app.calculateFileHash = () => { hashing.resolve(); return hash.promise; };
    const older = app.handleFileSelection({ name: 'old.jpg', arrayBuffer: () => oldRead.promise });
    const newer = app.handleFileSelection({ name: 'current.jpg', arrayBuffer: async () => currentFails ? damaged : valid });
    await hashing.promise;
    oldRead.resolve(currentFails ? valid : damaged);
    await older;
    hash.resolve();
    await newer;
    assert.deepEqual(events, [currentFails ? 'error.exifUnavailable' : 'toast.analyzed']);
    assert.equal(app.currentFile.name, 'current.jpg');
    assert.equal(app.currentExifData.make, currentFails ? null : 'Synthetic');
    assert.equal(parser.getExtractedData().make, currentFails ? null : 'Synthetic');
  });
}

test('clearing during a pending read does not restore cached metadata or notify later', async () => {
  const { app, parser, events, loading } = setup();
  const read = deferred();
  const task = app.handleFileSelection({ name: 'pending.jpg', arrayBuffer: () => read.promise });
  app.resetApplication();
  read.resolve(valid);
  await task;
  assert.equal(app.currentFile, null);
  assert.equal(parser.getExtractedData(), null);
  assert.deepEqual(events, ['toast.reset']);
  assert.equal(loading.at(-1), false);
});

test('parser returns metadata and read status together for every call', async () => {
  const { parser } = setup();
  const success = await parser.extractExifData({ arrayBuffer: async () => valid });
  const failure = await parser.extractExifData({ arrayBuffer: async () => damaged });
  assert.equal(success.data.make, 'Synthetic');
  assert.equal(success.readFailed, false);
  assert.equal(failure.data.make, null);
  assert.equal(failure.readFailed, true);
  assert.equal(success.data.make, 'Synthetic');
});

test('an obsolete map failure after reset does not overwrite the reset notice', async () => {
  const { app, events } = setup();
  const started = deferred();
  let rejectMap;
  app.calculateFileHash = async () => {};
  app.showAnalysisResults = () => {
    started.resolve();
    return new Promise((_, reject) => { rejectMap = reject; });
  };
  const task = app.handleFileSelection({ name: 'pending.jpg', arrayBuffer: async () => valid });
  await started.promise;
  app.resetApplication();
  rejectMap(new Error('synthetic map failure'));
  await task;
  assert.deepEqual(events, ['toast.reset']);
});

test('a current map failure still notifies and releases the loading state', async () => {
  const { app, events, loading } = setup();
  app.calculateFileHash = async () => {};
  app.showAnalysisResults = async () => { throw new Error('synthetic map failure'); };
  await app.handleFileSelection({ name: 'current.jpg', arrayBuffer: async () => valid });
  assert.deepEqual(events, ['error.analyzeFailed']);
  assert.equal(loading.at(-1), false);
});
