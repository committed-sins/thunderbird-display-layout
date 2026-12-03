const PREF_PREFIX = "extensions.display-layout.";
const SETTLE_MS = 750;

function readWindowSize(preferences, key)
{
  try {
    const size = JSON.parse(preferences.getStringPref(key, "null"));
    if (Array.isArray(size) && size.length === 2 &&
        size.every((value) => Number.isInteger(value) && value > 0)) {
      return size;
    }
  } catch {
    // Ignore a malformed preference and allow a fresh size to be saved.
  }
  return null;
}

class WindowSize
{
  constructor(window, preferences)
  {
    this.window = window;
    this.preferences = preferences;
    this.screenKey = null;
    this.restorePending = true;
    this.savePending = false;
    this.ignoreChangesUntil = 0;
    this.lastChange = 0;
    this.lastSize = "";
    this.lastPlacement = "";
    this.onClose = () =>
    {
      const { window } = this;
      if (this.canResize() && !this.restorePending &&
          Date.now() >= this.ignoreChangesUntil &&
          this.screenKey === displayKey(window.screen) &&
          (this.savePending || this.lastSize !== this.getSize().join("x"))) {
        this.save();
      }
    };
    window.addEventListener("close", this.onClose);
  }

  canResize()
  {
    return this.window.windowState === this.window.STATE_NORMAL &&
      !this.window.fullScreen;
  }

  getSize()
  {
    return [this.window.outerWidth, this.window.outerHeight];
  }

  get preferenceKey()
  {
    return `${PREF_PREFIX}${this.screenKey}.windowSize`;
  }

  save()
  {
    this.preferences.setStringPref(this.preferenceKey, JSON.stringify(this.getSize()));
    this.savePending = false;
  }

  update(screen, now)
  {
    const { window } = this;
    const key = displayKey(screen);
    if (key !== this.screenKey) {
      this.screenKey = key;
      this.restorePending = true;
      this.savePending = false;
      this.lastChange = now;
      this.lastPlacement = "";
    }

    if (!this.canResize()) {
      this.lastChange = now;
      return;
    }

    const size = this.getSize().join("x");
    const placement = `${size}@${window.screenX},${window.screenY}`;
    if (this.restorePending && placement !== this.lastPlacement) {
      this.lastPlacement = placement;
      this.lastChange = now;
    }
    if (this.restorePending) {
      if (now - this.lastChange < SETTLE_MS) {
        return;
      }
      this.restorePending = false;
      const saved = readWindowSize(this.preferences, this.preferenceKey);
      if (saved) {
        this.restore(screen, saved);
      } else {
        this.save();
      }
      this.lastSize = this.getSize().join("x");
      this.ignoreChangesUntil = now + SETTLE_MS;
      return;
    }

    if (now < this.ignoreChangesUntil) {
      this.lastSize = size;
      return;
    }
    if (size !== this.lastSize) {
      this.lastSize = size;
      this.lastChange = now;
      this.savePending = true;
    }
    if (this.savePending && now - this.lastChange >= SETTLE_MS) {
      this.save();
    }
  }

  restore(screen, saved)
  {
    const { window } = this;
    const workWidth = screen.availWidth || screen.width;
    const workHeight = screen.availHeight || screen.height;
    const width = Math.min(saved[0], workWidth);
    const height = Math.min(saved[1], workHeight);
    if (width !== window.outerWidth || height !== window.outerHeight) {
      window.resizeTo(width, height);
    }

    const { availLeft, availTop } = screen;
    if (Number.isFinite(availLeft) && Number.isFinite(availTop)) {
      const x = Math.max(availLeft, Math.min(window.screenX, availLeft + workWidth - width));
      const y = Math.max(availTop, Math.min(window.screenY, availTop + workHeight - height));
      if (x !== window.screenX || y !== window.screenY) {
        window.moveTo(x, y);
      }
    }
  }

  detach()
  {
    if (!Components.utils.isDeadWrapper(this.window)) {
      this.window.removeEventListener("close", this.onClose);
    }
  }
}

function displayKey(screen)
{
  return `${screen.width}x${screen.height}`;
}

var displayLayout = class extends ExtensionCommon.ExtensionAPI
{
  onStartup()
  {
    const { setInterval, clearInterval } = ChromeUtils.importESModule(
      "resource://gre/modules/Timer.sys.mjs"
    );
    const panes = new Map();
    const windows = new Map();

    const detach = (state) =>
    {
      if (Components.utils.isDeadWrapper(state.body)) {
        return;
      }
      state.body.removeEventListener("splitter-resized", state.save);
      state.message.resizeWithWindow = state.resizeWithWindow;
    };

    const update = () =>
    {
      const activePanes = new Set();
      const activeWindows = new Set();
      const now = Date.now();
      for (const window of Services.wm.getEnumerator("mail:3pane")) {
        if (window.document.readyState !== "complete") {
          continue;
        }
        activeWindows.add(window);
        if (!windows.has(window)) {
          windows.set(window, new WindowSize(window, Services.prefs));
        }
        const screen = window.screen;
        windows.get(window).update(screen, now);

        if (window.windowState === window.STATE_MINIMIZED) {
          for (const state of panes.values()) {
            if (state.window === window) {
              activePanes.add(state.body);
            }
          }
          continue;
        }

        const tabmail = window.document.getElementById("tabmail");
        for (const tab of tabmail?.tabInfo ?? []) {
          const browser = tab.chromeBrowser;
          if (browser?.currentURI?.spec !== "about:3pane") {
            continue;
          }
          const body = browser.contentDocument?.body;
          const folder = body?.folderPaneSplitter;
          const message = body?.messagePaneSplitter;
          if (!folder || !message || !body.classList.contains("layout-vertical")) {
            continue;
          }
          activePanes.add(body);
          if (body.classList.contains("account-central") || !body.clientWidth) {
            continue;
          }

          const screenKey = displayKey(screen);
          const available = body.clientWidth;
          let state = panes.get(body);
          if (!state) {
            const save = ({ target }) =>
            {
              if ((target === folder || target === message) &&
                  body.classList.contains("layout-vertical") &&
                  target.width > 0) {
                Services.prefs.setIntPref(
                  `${PREF_PREFIX}${displayKey(window.screen)}.${target.id}`,
                  Math.round(target.width)
                );
                state.available = 0;
              }
            };
            state = {
              body,
              window,
              message,
              resizeWithWindow: message.resizeWithWindow,
              folderDefault: folder.width || 250,
              messageDefault: message.width || 650,
              save,
            };
            panes.set(body, state);
            body.addEventListener("splitter-resized", save);
            message.resizeWithWindow = false;
          }

          if ((state.screen === screenKey && state.available === available &&
              state.folderCollapsed === folder.isCollapsed) ||
              folder.classList.contains("splitter-resizing") ||
              message.classList.contains("splitter-resizing")) {
            continue;
          }
          state.screen = screenKey;
          state.available = available;
          state.folderCollapsed = folder.isCollapsed;

          const folderWidth = Services.prefs.getIntPref(
            `${PREF_PREFIX}${screenKey}.${folder.id}`,
            state.folderDefault
          );
          const messageWidth = Services.prefs.getIntPref(
            `${PREF_PREFIX}${screenKey}.${message.id}`,
            state.messageDefault
          );
          const compact = available < 1750;
          const folderMax = compact ? Math.round(available * 0.19) : available - 650;
          const boundedFolder = Math.max(100, Math.min(folderWidth, folderMax));
          const occupied = folder.isCollapsed ? 0 : boundedFolder;
          const messageMax = compact
            ? Math.min(Math.round(available * 0.46), available - occupied - 342)
            : available - occupied - 342;

          folder.width = boundedFolder;
          message.width = Math.max(300, Math.min(messageWidth, messageMax));
        }
      }

      for (const [body, state] of panes) {
        if (!activePanes.has(body)) {
          detach(state);
          panes.delete(body);
        }
      }
      for (const [window, geometry] of windows) {
        if (!activeWindows.has(window)) {
          geometry.detach();
          windows.delete(window);
        }
      }
    };

    // Moving a window across two displays at the same DPI can leave its size unchanged.
    const timer = setInterval(update, 500);
    this.stop = () =>
    {
      clearInterval(timer);
      for (const state of panes.values()) {
        detach(state);
      }
      for (const geometry of windows.values()) {
        geometry.detach();
      }
    };
    update();
  }

  onShutdown(isAppShutdown)
  {
    if (!isAppShutdown) {
      this.stop?.();
    }
  }
};
