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

function splitterLayoutWidth(splitter)
{
  const style = splitter.ownerDocument.defaultView.getComputedStyle(splitter);
  // Thunderbird extends the hit area onto the next pane with a negative margin.
  return splitter.getBoundingClientRect().width +
    parseFloat(style.marginInlineStart) + parseFloat(style.marginInlineEnd);
}

function fitPaneWidths(available, separators, folder, message)
{
  const compact = available < 1750;
  const defaultFolderLimit = compact ? Math.round(available * 0.19) : available - 650;
  const folderLimit = folder.saved
    ? available - separators - 300 - (message.collapsed ? 0 : 300)
    : defaultFolderLimit;
  const folderWidth = Math.max(100, Math.min(folder.saved || folder.initial, folderLimit));
  const occupied = folder.collapsed ? 0 : folderWidth;
  const messageLimit = message.saved
    ? available - separators - occupied - 300
    : Math.min(compact ? Math.round(available * 0.46) : Infinity, available - occupied - 342);
  const messageWidth = Math.max(300, Math.min(message.saved || message.initial, messageLimit));
  return { folderWidth, messageWidth };
}

const RESIZE_EVENTS = ["splitter-before-resize", "splitter-resize-end", "splitter-resized"];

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
      for (const event of RESIZE_EVENTS) {
        state.body.removeEventListener(event, state.handleResize);
      }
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
            const handleResize = ({ target, type }) =>
            {
              if (target !== folder && target !== message) {
                return;
              }
              state.resizing = type === "splitter-before-resize";
              if (type !== "splitter-resized" || !body.classList.contains("layout-vertical")) {
                return;
              }

              // Moving one divider can change the other pane's rendered width.
              const key = `${PREF_PREFIX}${displayKey(window.screen)}`;
              for (const splitter of [folder, message]) {
                if (!splitter.isCollapsed) {
                  const width = Math.round(splitter.resizeElement.getBoundingClientRect().width);
                  if (width > 0) {
                    Services.prefs.setIntPref(`${key}.${splitter.id}`, width);
                  }
                }
              }
            };
            state = {
              body,
              window,
              message,
              resizeWithWindow: message.resizeWithWindow,
              folderDefault: folder.width || 250,
              messageDefault: message.width || 650,
              handleResize,
            };
            panes.set(body, state);
            for (const event of RESIZE_EVENTS) {
              body.addEventListener(event, handleResize);
            }
            message.resizeWithWindow = false;
          }

          if ((state.screen === screenKey && state.available === available &&
              state.folderCollapsed === folder.isCollapsed &&
              state.messageCollapsed === message.isCollapsed) || state.resizing) {
            continue;
          }
          state.screen = screenKey;
          state.available = available;
          state.folderCollapsed = folder.isCollapsed;
          state.messageCollapsed = message.isCollapsed;

          const separators = Math.ceil(
            splitterLayoutWidth(folder) + splitterLayoutWidth(message)
          );
          const key = `${PREF_PREFIX}${screenKey}`;
          const { folderWidth, messageWidth } = fitPaneWidths(
            available,
            separators,
            {
              saved: Services.prefs.getIntPref(`${key}.${folder.id}`, 0),
              initial: state.folderDefault,
              collapsed: folder.isCollapsed,
            },
            {
              saved: Services.prefs.getIntPref(`${key}.${message.id}`, 0),
              initial: state.messageDefault,
              collapsed: message.isCollapsed,
            }
          );
          folder.width = folderWidth;
          message.width = messageWidth;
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
