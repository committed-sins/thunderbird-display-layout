const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const source = readFileSync(join(__dirname, "display-layout.js"), "utf8");
const wide = { width: 3440, height: 1440, availWidth: 3440, availHeight: 1400,
  availLeft: 0, availTop: 0 };
const laptop = { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040,
  availLeft: 0, availTop: 0 };

function fixture()
{
  const values = new Map();
  const listeners = new Map();
  const preferences = {
    getStringPref: (key, fallback) => values.get(key) ?? fallback,
    setStringPref: (key, value) => values.set(key, value),
  };
  const window = {
    STATE_NORMAL: 3,
    windowState: 3,
    screen: wide,
    screenX: 0,
    screenY: 0,
    outerWidth: 2400,
    outerHeight: 1200,
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type) => listeners.delete(type),
    resizeTo(width, height)
    {
      this.outerWidth = width;
      this.outerHeight = height;
    },
    moveTo(x, y)
    {
      this.screenX = x;
      this.screenY = y;
    },
  };
  const WindowSize = runInNewContext(source + "\nWindowSize;", {
    ExtensionCommon: { ExtensionAPI: class {} },
    Components: { utils: { isDeadWrapper: () => false } },
  });
  const geometry = new WindowSize(window, preferences);
  return { geometry, window, values, listeners };
}

test("restores normal sizes after switching between displays", () =>
{
  const { geometry, window, values } = fixture();
  geometry.update(wide, 0);
  geometry.update(wide, 750);
  window.resizeTo(2500, 1150);
  geometry.update(wide, 1500);
  geometry.update(wide, 2250);

  window.screen = laptop;
  window.resizeTo(1250, 900);
  geometry.update(laptop, 3000);
  geometry.update(laptop, 3750);
  assert.equal(values.get("extensions.display-layout.3440x1440.windowSize"), "[2500,1150]");
  assert.equal(values.get("extensions.display-layout.1920x1080.windowSize"), "[1250,900]");

  window.screen = wide;
  geometry.update(wide, 4000);
  geometry.update(wide, 4750);
  assert.deepEqual([window.outerWidth, window.outerHeight], [2500, 1150]);

  window.screen = laptop;
  geometry.update(laptop, 5000);
  geometry.update(laptop, 5750);
  assert.deepEqual([window.outerWidth, window.outerHeight], [1250, 900]);
});

test("fits within the work area without overwriting the preferred size", () =>
{
  const { geometry, window, values } = fixture();
  const key = "extensions.display-layout.1920x1080.windowSize";
  values.set(key, "[2200,1200]");
  window.screen = laptop;
  window.screenX = 400;
  window.screenY = 200;
  geometry.update(laptop, 0);
  geometry.update(laptop, 750);
  assert.deepEqual([window.outerWidth, window.outerHeight], [1920, 1040]);
  assert.deepEqual([window.screenX, window.screenY], [0, 0]);
  geometry.update(laptop, 1500);
  geometry.update(laptop, 2250);
  assert.equal(values.get(key), "[2200,1200]");
});

test("leaves maximized windows alone and saves a last resize at close", () =>
{
  const { geometry, window, values, listeners } = fixture();
  const key = "extensions.display-layout.3440x1440.windowSize";
  values.set(key, "[2400,1200]");
  window.windowState = 1;
  window.resizeTo(3440, 1400);
  geometry.update(wide, 0);
  geometry.update(wide, 1000);
  assert.equal(window.outerWidth, 3440);
  assert.equal(values.get(key), "[2400,1200]");
  window.windowState = window.STATE_NORMAL;
  geometry.update(wide, 2000);
  geometry.update(wide, 2750);
  assert.equal(window.outerWidth, 2400);
  geometry.update(wide, 3500);
  window.resizeTo(2250, 1000);
  listeners.get("close")();
  assert.equal(values.get(key), "[2250,1000]");
  geometry.detach();
  assert.equal(listeners.size, 0);
});

test("manual splitter sizes take precedence over compact defaults", () =>
{
  const fitPaneWidths = runInNewContext(source + "\nfitPaneWidths;", {
    ExtensionCommon: { ExtensionAPI: class {} },
  });
  const folder = { saved: 0, initial: 250, collapsed: false };
  const message = { saved: 0, initial: 650, collapsed: false };
  const sizes = (width) =>
  {
    const fitted = fitPaneWidths(width, 10, folder, message);
    return [fitted.folderWidth, fitted.messageWidth];
  };
  assert.deepEqual(sizes(1200), [228, 552]);
  folder.saved = 308;
  message.saved = 552;
  assert.deepEqual(sizes(1200), [308, 552]);
  folder.saved = 260;
  message.saved = 615;
  assert.deepEqual(sizes(1200), [260, 615]);
  assert.deepEqual(sizes(1000), [260, 430]);
  assert.deepEqual(sizes(1200), [260, 615]);
});
