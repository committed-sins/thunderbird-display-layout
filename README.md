# Thunderbird Display Layout

## Summary

Thunderbird add-on that remembers your main window size and three-column pane widths separately for each display resolution.

## Use

Install the XPI in Thunderbird 161 under **Add-ons and Themes → gear menu → Install Add-on From File**. Repeat for each Thunderbird profile you use.

Resize the main window on each display. In **View → Layout → Vertical View**, drag the separators to set the folder and message pane widths. When you move to a display whose layout has been saved, the add-on restores its sizes. The first layout on a narrow display leaves room for the message list and Quick Filter. You can then adjust both separators, and the add-on remembers your choices.

Displays with the same reported dimensions in CSS pixels share settings. Window size means the main mail window's outer width and height in its normal state. You can still maximize or minimize it as usual. If a restored size extends past the available work area, the add-on fits the window within that display.

## Build and test

Run `python build.py` from the checkout. The XPI is written to `dist/`. The builder uses only Python's standard library. Run `node --test` for the layout tests.

## How it works

Thunderbird 161's `pane-layout.mjs` stores the vertical splitter widths by Thunderbird profile. It uses `folderPaneBox` and `messagepaneboxwrapper` in the XUL store. The standard MailExtension `mailTabs` API exposes layout and pane visibility.

The add-on registers a Thunderbird Experiment to access the `about:3pane` splitters in the main window. On `splitter-resized`, it writes the chosen width to a preference keyed by the display dimensions. A single poll detects monitor moves that leave the window size unchanged. Window size is observed after the move or resize settles so the previous display's size survives automatic adjustments during the switch.

Thunderbird shows its full-access confirmation for Experiment add-ons. This implementation works with window and pane geometry and local preferences. It has no network code. The compatibility range is limited to Thunderbird 161 because the splitter and tab APIs are internal.

- [Thunderbird's mail front end](https://developer.thunderbird.net/thunderbird-development/codebase-overview/mail-front-end)
- [Thunderbird Experiment APIs](https://developer.thunderbird.net/add-ons/mailextensions/experiments)
