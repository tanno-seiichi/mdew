# mdew (a simple Markdown editor with inline editing)

English | [Japanese](README.ja.md)

mdew is a Markdown editor for the Windows desktop that lets you edit Markdown files directly, in the same look as
the preview. There is no separate editing screen and preview screen, so you can keep writing while you see how
the formatting actually looks. It is used in the same way as mde, with the screen rebuilt in HTML (Microsoft Edge
WebView2).

This document is a guide for people who are new to mdew.

## Contents

- [Starting mdew](#starting-mdew)
- [The screen](#the-screen)
- [Basic operations](#basic-operations)
- [Formatting](#formatting)
- [Tables](#tables)
- [Working with Excel and other apps](#working-with-excel-and-other-apps)
- [Images](#images)
- [Links](#links)
- [Folder view](#folder-view)
- [Outline](#outline)
- [Find and replace](#find-and-replace)
- [Source mode](#source-mode)
- [Exporting to PDF](#exporting-to-pdf)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Troubleshooting](#troubleshooting)
- [License](#license)

## Starting mdew

When you install mdew with the installer (`mdew.msi`), "mdew" is added to the Start menu. If you choose it during
the installation, "Open with mdew" is also added to the right-click menu of File Explorer (when you select a .md
file, and when you right-click an empty area inside a folder). You can also start mdew without installing it, by
running the built `mdew.exe` directly.

mdew needs the following two (neither is included):

- **.NET 10 Desktop Runtime**: if it is missing, a message asking you to install .NET appears when you try to start
  mdew (this is a standard feature of .NET itself). Install it as instructed, then start mdew again.
- **Microsoft Edge WebView2 Runtime**: Windows 11 already has it.

If you start mdew with the path of a Markdown file as a command-line argument, mdew opens that file. If you pass the
path of a folder, mdew opens that folder in the folder view and opens the first file directly inside it. If you add
a path to the target of a desktop shortcut (the "Target" box in its properties), you can quickly open that file or
folder from the shortcut.

The first time you start mdew, the outline and the status bar are hidden (you can show them from the "View" menu),
the text fits the width of the editor pane, and the text color is "Easy on the Eyes" (the same as mde).
From the second time on, mdew restores the window position and size (and whether it was maximized), whether the
outline and the status bar are shown, the widths of the outline and the folder view, and how line breaks in
paragraphs are shown, as they were when you last closed it.

## The screen

- **Menu bar** (top): the "File" and "View" menus, the "Find and Replace" button, and the "Help" menu ("Open
  Readme" opens this document in a new window; you can also press F1).
- **Folder view** (left): the list of Markdown files in the folder you opened with "File" → "Open Folder...". It is
  shown only when a folder is open.
- **Outline**: the list of headings in the open file. Click a heading to jump to it.
- **Editing area** (most of the right side): where you write. What you see here is what is saved.
- **Status bar** (bottom): the "Hide Folder / Show Folder" and "Hide Outline / Show Outline" buttons on the left
  show or hide the folder view and the outline with one click (the folder button appears only when a folder is
  open). The "Show Source" button to their right ("Show Markdown" in source mode) switches between source mode
  and the normal view. When you rest the mouse pointer on a link, its URL is shown here.

Drag the border of a pane to change the width of the folder view or the outline (double-click the border to go back
to the original width). In the "View" menu, you can show or hide the folder view, the outline, and the status bar
(✓ marks the ones that are shown). You can also switch them with "Show Folder" and "Show Outline" in the
right-click menu of the editing area.

You can change the zoom level of the document with "View" → "Zoom In", "Zoom Out", "Reset to 100%", or with
**Ctrl+mouse wheel** (over the editing area). The zoom level is one of 48%, 57%, 69%, 83%, 100%, 120%, 144%, 172%,
207%, and 248%, and the current level is shown in the "View" menu. Text and images are zoomed together. The menus,
the outline, and so on keep their size. The zoom level is kept the next time you start mdew.

You can change the text width with "View" → "Text Width". With "Readable Width (Max 884px)", the text is shown in
the center at most 884px wide, however wide the window is. With "Fit to the Editor Width" (the initial setting), the
text fills the width of the editing area (useful for tables with many columns). The choice is kept the next time
you start mdew.

You can change the look of the document with "View" → "Display Style": "GitHub Style" (default) or "VS Code
Style", which looks like the Markdown preview of Visual Studio Code (14px Segoe UI, a light line under headings,
links without underlines, inline code in red, tables without vertical lines, and so on). Source mode and PDF
export also use the style you choose. The choice is kept the next time you start mdew.

You can change the text color with "View" → "Text Color": "Sharp" (almost black) or "Easy on the Eyes"
(the initial setting; a slightly lighter gray that looks thinner). The color of the text in the document, source
mode, the menus, and the status bar changes together. The choice is kept the next time you start mdew.

You can switch between light and dark with "View" → "Theme": "Use Windows Setting" (default; follows Windows
"Personalization" → "Colors" → "Choose your default app mode", and switches as soon as you change the Windows
setting), "Light", or "Dark". In dark mode, the editing area, the menus, windows such as Find and Replace, and the
title bar are dark (PDF export stays light). The choice is kept the next time you start mdew.

You can switch the language of the screen (menus, right-click menus, dialogs, and so on) between "日本語" and
"English" with "View" → "Language". At first, mdew follows the Windows display language (English unless it is
Japanese). Once you switch, mdew starts in that language from then on (other windows also switch when they come to
the front). "Help" → "Open Readme" (F1) also opens the README in the language of the screen (this document in
English, the Japanese version `README.ja.md` in Japanese).

The name of the open file is shown in the title bar. When there are unsaved changes, `*` is added at the start of
the name. When a folder is open ("Open Folder...", "Recent Folders", or "Open with mdew" in File Explorer), the
folder name is shown before the file name, as in `[Desktop] Sample.md - mdew v0.1.7.0` (`[Desktop] - mdew v0.1.7.0`
when no file is open).

## Basic operations

| Operation | How |
|---|---|
| New (new window) | "File" → "New", or `Ctrl+N` |
| Open a file | "File" → "Open", or `Ctrl+O` |
| Open a recent file | Choose it from "File" → "Recent Files" |
| Open a recent folder | Choose it from "File" → "Recent Folders" |
| Open a folder | "File" → "Open Folder..." |
| Save | "File" → "Save", or `Ctrl+S` |
| Save as | "File" → "Save As", or `Ctrl+Shift+S` |
| Save all | "File" → "Save All" (when a folder is open, saves all the changed files at once) |
| Export to PDF | "File" → "Export to PDF…", or `Ctrl+P` |
| Close the window | "File" → "Close", or `Ctrl+W` |
| Open the file you had open before / after | `Ctrl+←` / `Ctrl+→` (goes back and forward through the files you opened in this window, like "Back" and "Forward" in a browser) |
| Undo / redo | `Ctrl+Z` / `Ctrl+Y` |

"New" opens a new window (the current window stays as it is).

"Open", "Recent Files", "Open Folder...", and "Recent Folders" in the menu (and `Ctrl+O`) open the file or folder in
a new window when the current window has a file or folder open or contains some text (the current window stays as
it is). In a new window with nothing written in it, they open in that window. If you choose the file or folder that
is already open in the current window, no new window opens.

If you close a window that has unsaved changes, "Save before closing?" appears. "Yes" saves and closes, "No" closes
without saving, and "Cancel" keeps the window open.

"File" → "Recent Files" lists up to 10 files you opened or saved recently, newest first, with their full paths.
Click one to open it. If a file has been moved or deleted, mdew tells you so and removes it from the list. "Clear
History" empties the list. The list is shared with other windows. Files you open or save in mdew are also added to
Windows' recent items, so they appear when you right-click the mdew icon on the taskbar (under "Recent") and in File
Explorer's recent files.

"File" → "Recent Folders" lists up to 10 folders you opened with "Open Folder...", newest first, in the same way.
Click one to open it in the folder view. These folders also appear under "Recent Folders" (above the files under
"Recent") when you right-click the mdew icon on the taskbar. Choosing one starts mdew with that folder open.

### Parts you did not edit are saved as they are

mdew rewrites only the blocks (headings, paragraphs, lists, tables, code blocks, and so on) that you actually
edited. The parts you did not touch keep the way they were written when the file was loaded (spacing, line break
positions, and so on). This means that opening and saving a file does not fill it with changes.

## Formatting

Formatting is shown as it looks, right in the editing area.

| What you want | How to type it |
|---|---|
| Heading | `#` followed by a space at the start of a line (`#` to `######` for heading 1 to 6) |
| Quote | `>` followed by a space at the start of a line |
| Bold | `**text to make bold**`, or select text and press `Ctrl+B` |
| Italic | `*text to make italic*`, or select text and press `Ctrl+I` |
| Strikethrough | `~~text to strike through~~`, or select text and press `Alt+Shift+5` |
| Underline | Select text and press `Ctrl+U` (saved as `<u>…</u>`) |
| Highlight | `==text to highlight==` |
| Inline code | `` `text to show as code` ``, or select text and press `` Ctrl+Shift+` `` (`Ctrl+Shift+@` on a Japanese keyboard) |
| Bulleted list | `-` (or `*` or `+`) followed by a space at the start of a line |
| Numbered list | A number and a period followed by a space at the start of a line, such as `1.` (a closing parenthesis such as `1)` also works; starting with a number other than 1, such as `3.`, starts the list from that number) |
| Check box | `[ ]` (unchecked) or `[x]` (checked) followed by a space at the start of a list item, or at the start of a table cell (except in the header row; in a table cell, the space is optional) |
| Horizontal line | `---` (or `***` or `___`), then Enter |
| Code block | `` ``` `` at the start of a line (or `~~~`; you can add a language name: `` ```csharp ``), then Enter |
| Table | Type `|Heading 1|Heading 2|`, then Enter |
| Link | `[text to show](URL)` or `<https://...>` |
| Link for an email address | `<name@example.com>` |

These marks turn into formatting as soon as you finish typing the closing mark. When the file is saved, they are
written back as Markdown.

Select text and right-click to turn bold, italic, underline, strikethrough, inline code, and highlight on or off
from the menu (the formatting the text already has is marked with ✓). "Plain Text" removes all the formatting from
the selected text.

Select text and right-click → "Make Link…" to enter a URL and turn the selected text into a link.

Right-click → "Back to Top" shows the top of the document (the cursor also moves to the top). It also works in
source mode.

Right-click a paragraph or heading → "Heading" to change the heading level (heading 1 to 6) or turn it back into a
normal paragraph (the current level is marked with ✓).

### Lists

- **Enter** in an item: add the next item
- **Shift+Enter** in an item: start a new line inside the item (does not make a new item)
- **Tab**: indent (make a nested list)
- **Shift+Tab**: remove the indent
- **Enter** in an empty item: leave the list (in a nested item, go back up one level)
  - If you go back up one level in the middle of a list, the items after it become nested in that item (this is
    how Markdown works). When you type text in that item, the following items line up under it. To leave it empty,
    press **BackSpace** on that empty line to go back to the original shape
- **BackSpace** at the start of an item that has nested items: join the text of the item to the line above, and
  move the nested items under the previous item (the same as Word)

Click a check box to check or uncheck it. Pressing Enter in a check box item makes the next item a check box item
too. Pressing BackSpace at the start of a check box item removes the check box and makes it a normal item.

You can also put a table inside a list item (right-click in the item → "Insert Table…", or paste a table). Pressing
Enter in the last row of a table in an item adds the next item (a new bullet; if the item has more text after the
table, the cursor moves there instead). If you click just right of the last row of the table, Enter there also adds
the next item, and Shift+Enter adds a line in the same item.
Blank lines between items are also saved as they are.

You can also put a check box at the start of a table cell (except in the header row). Type `[ ]` or `[x]` at the
start of a cell (the space after it is optional) to make a check box (it is saved as `[ ]` or `[x]` at the start
of the cell; other apps such as GitHub show the `[ ]` characters as they are). Press BackSpace at the start of the
cell to remove the check box.

### Headings and quotes

Pressing BackSpace at the start of a heading turns it into a normal paragraph. Pressing BackSpace at the start of a
quote removes the quote. Pressing Enter on the last empty line of a quote leaves the quote. Inside a quote, you can
also start a line with `# `, `- `, or `1. ` to make a heading or a list.

### Code blocks

Inside a code block, the Enter key starts a new line. **Tab** inserts a tab character, and **Shift+Tab** removes one
level of indentation at the start of the line (one tab or up to four spaces). To leave a code block, click the line
above or below it. Text you paste into a code block goes in as it is, without formatting.

Pressing BackSpace at the start of a code block that has text does not join it with the paragraph before it (so the
code does not get mixed into the text). An empty code block can be removed with BackSpace.

Right-click a code block → "Copy Entire Code Block (with ```)" copies it as Markdown, including the opening and
closing `` ``` `` and the language name (useful for pasting into other Markdown documents or chats).

### Pasting

Text copied from other apps is read as Markdown and pasted as headings, lists, tables, bold, and other formatting.
Formatted content copied from a chat such as Claude, a web page, Word, and so on is converted into Markdown when you
paste it (bulleted lists, numbered lists (including nested ones), headings, bold, italic, strikethrough, links,
inline code, code blocks, quotes, tables, and images; decoration such as text color and size is removed).
If you do not want formatting, press **Ctrl+Shift+V** (or right-click → "Paste without Formatting") to paste the text as
it is. Copied images are pasted as images (see [Images](#images)).

When you paste into a table cell, line breaks are joined into one line (an Excel range is pasted as the cell texts
side by side). Pasting a list into a list item adds the items after the current item.

### Line breaks in paragraphs

You can choose how the end of a source line (a simple line break without a blank line) is shown with "View" → "Line
Breaks in Paragraphs". The default is "Do Not Break Until a Blank Line": a line break without a blank line is treated as
a space, and a paragraph wraps at the width of the screen (the same as the VS Code Markdown preview). If you switch
to "Break Lines as in the Source", each line break in the source is shown as a line break. Either way, what is saved
does not change. A line that contains only an image is always shown on its own line, without being joined to the
lines before and after it.

Pressing **Shift+Enter** in a paragraph breaks the line there (it is saved as a line break in the source).

### Empty lines (several blank lines in a row)

Where three or more blank lines separate blocks, mdew shows empty lines there (three or four blank lines show one
empty line, five or six show two). You can type in an empty line, and remove it with BackSpace. An empty line you
make by pressing Enter twice after a paragraph is also saved as it is (one empty line is saved as two blank lines).
Other apps such as GitHub show any number of blank lines as a single paragraph break.

## Tables

Type `|Heading 1|Heading 2|` and press Enter to make a table (a header row and one empty row are created).
You can also right-click → "Insert Table…" to make an empty table with the number of rows (including the header
row) and columns you specify (it is created after the paragraph you right-clicked; on an empty paragraph, that
paragraph becomes the table).

- **Tab** / **Shift+Tab**: move to the next / previous cell (the text of the cell you move to is selected). Pressing
  Tab in the last cell adds a row.
- **Enter**: move to the cell below (in the last row, move to after the table; in a table inside a list item, add
  the next item).
- **Shift+Enter**: start a new line in the cell (saved as `<br>`).
- **↑** / **↓**: when a cell has several lines, move between the lines. On the top or bottom line, move to the cell
  above or below (in the top or bottom row of the table, move to before or after the table). When you enter a table
  with ↑ or ↓ from the paragraph before or after it, the cursor moves to the cell at the same horizontal position.
- **Ctrl+Enter**: insert a row below.
- Right-click a table cell to insert or delete rows and columns, copy the table, or delete the table.

## Working with Excel and other apps

- **Pasting from Excel**: copy a range in Excel and paste it into mdew to get a table (the first row becomes the
  header row). If the range has images, they are pasted too. Tab-separated text is also pasted as a table.
- **Pasting into Excel**: right-click → "Copy for Excel" copies the selected headings, paragraphs, list items, and
  so on in a form that Excel pastes as one cell per line, keeping bold and other formatting. In a table, the
  selected range of cells is copied. Right-click → "Copy Table" (on a table cell) copies the whole table with its
  borders. Images can be pasted too (images are written out as temporary files, so paste soon after copying). In
  Excel, an image may overlap the text in the rows below it.
- **Normal copy** (`Ctrl+C`): other apps such as Word receive headings, tables, and other formatting. Between mdew
  windows, headings, lists, tables, and so on are pasted with their formatting.

## Images

Images written as `![description](images/a.png)` and images written as `<img src="images/a.png" width="200">` (an
HTML tag) are both shown. Images with a relative path are shown relative to the folder of the open file. Images
with an absolute path such as `C:\...` are shown too.

An image you copied to the clipboard (such as a screenshot) can be pasted with `Ctrl+V`. You can also drag an image
file from File Explorer and drop it onto the editing area to insert it as an image where you drop it. **Until you
save, pasted and dropped images are kept in a temporary folder.** When you save, they are moved to the
`<file name>.images` folder next to the file you are editing (if a file with the same name exists, a number is added
to avoid a conflict).

Double-click an image, or right-click → "Open Image", to open it in the default app associated with it in Windows
(such as Photos). Right-click → "Save Image…" saves the image file anywhere you like (if a file with the same name
exists, it is not overwritten; `_1` or a similar number is added to the name). Right-click → "Delete Image" deletes
the image from the document.

Right-click → "Image Size" changes the display size of an image as a percentage of its original size (25% to
200%). The size is saved as `width`, as in `<img src="images/a.png" alt="description" width="320" />`, so the image
has the same size in other apps such as GitHub and the VS Code preview. "100% (Original Size)" removes the size and
returns the image to the `![description](images/a.png)` form. Images whose size is set with `style="zoom:50%;"`
are also shown at that size.

## Links

Links are shown in blue with an underline, and a **click** opens them (you do not need Ctrl). To edit the text of a
link, move the cursor with the arrow keys. When you rest the mouse pointer on a link, its URL is shown on the status
bar.
If you switch to "Open with Ctrl+Click" with "View" → "Opening Links", a link opens only when you click it while
holding Ctrl (a click without Ctrl just moves the cursor, as usual). The choice is kept the next time you start
mdew.

- Links to `http://`, `https://`, and `mailto:` open in your default browser or email app.
- An email address written as it is in the text (`name@example.com`) is also shown as a mailto link (the same as
  GitHub; it is saved as written, without `< >`). When you type one, it becomes a link when you type a space or a
  punctuation mark after it, or press Enter.
- A URL written as it is in the text (one that starts with `http://` or `https://`, such as `https://example.com`)
  is also shown as a link in the same way, and is saved as written. A punctuation mark (such as `.` or `,`) or
  Japanese text right after the URL is not part of the link. When you type one, it becomes a link when you type a
  space or a punctuation mark after it, or press Enter.
- Typing `[text to show](URL)`, `<https://...>`, or `<name@example.com>` makes a link when you type the closing mark.
- A `#heading` link moves to that heading in the document.
- A link to another file (with a relative path such as `other.md`, or an absolute path such as `C:\...`): a Markdown
  file opens in a new window (the current window stays as it is). However, when a folder is open and the file is in
  that folder, the file opens in the current window, the same as clicking it in the folder view. If the link has a
  `#heading`, as in `other.md#heading`, mdew moves to that heading after opening the file (a link to the file that is
  open now just moves to the heading).
- A link to a file that is not Markdown (such as `LICENSE.txt`, a PDF, or an image) does not open in mdew; it opens
  in the app associated with that file in Windows (for a link to a program, such as `.exe` or `.bat`, mdew asks
  whether to run it).

Right-click a link → "Link" to do the following (the same as mde):

- **Open Link**: opens the link, the same as clicking it.
- **Copy URL**: copies the URL of the link.
- **Edit Link…**: enter the URL of the link again (the text of the link stays as it is).
- **Remove Link**: removes the link and makes it normal text.

## Folder view

Choose a folder with "File" → "Open Folder..." to list the subfolders and Markdown files (`.md` and `.markdown`) in
that folder in the folder view on the left. Click a file to open it. Click a folder to expand or collapse it.
Folders whose names start with "." are not shown.

While a folder is open, your changes are kept even if you switch to another file without saving. Files with
unsaved changes have `* ` at the start of their names. "File" → "Save All" saves them all at once.

## Outline

The outline lists the headings of the open file, with their levels. Click a heading to jump to it in the editing
area. This is useful for quickly finding a place in a long document.

A heading that has lower-level headings under it has "▾"; click it to collapse the headings under it (click "▸" to
expand them, the same as the folder view). The collapsed state is kept when you edit the text or switch to source
mode.

## Find and replace

"Find and Replace" in the menu bar (or `Ctrl+F`) opens the find and replace window. The window opens to the right of
the main window if there is room, otherwise to the left, and if there is no room on either side, at the top right of
the main window (you can also move it outside the main window). If you select some text before opening it, that
text is put in the find box (not when the selection spans several lines).

- **Look in**: choose "Current file" or "Entire folder (including subfolders)" (the entire folder can be chosen only
  when a folder is open).
- **Match case** / **Use regular expressions**: turn each on or off with its check box (in the replacement text of a
  regular expression, you can use `$1` and so on).
- **Find Previous / Find Next**: move through the matches one at a time. The current match is shown in orange and
  the other matches in yellow.
- **Find All** (Enter): lists all the matches. Double-click an item in the list to jump to that match (for the
  entire folder, the file is opened).
- When you open "Replace with" (the replace part of the window), **Replace One by One…** (go through the matches choosing "Replace", "Skip", or
  "Replace All Remaining") and **Replace All** are available.

Replacements across the entire folder **are not written to the actual files until you save**. The replaced files
have `* ` in the folder view, so save them all with "File" → "Save All".

The search settings, such as the text to find, are kept when you close the window, until you open it next time (they
are cleared when you exit mdew). Press Esc to close the window.

## Source mode

"View" → "Source Mode" switches to a mode where you edit the Markdown source as it is. This is useful when you want
to edit the text all at once without the formatting getting in the way. Choose it again to go back to the normal
view. You can also switch with right-click → "Switch to Source Mode" ("Switch to Markdown Mode" in source mode), or
with "Show Source" on the status bar ("Show Markdown" in source mode).

When you switch, the paragraph you were looking at stays at the top of the view. Saving, find and replace, and PDF
export also work in source mode. Source mode is not remembered when you exit (mdew starts in the normal view next
time).

## Exporting to PDF

"File" → "Export to PDF…" (`Ctrl+P`) exports what you are editing as a PDF. When you choose where to save it, mdew
makes an A4 portrait PDF and opens it. You do not need to install other software or connect to the internet.

- `#heading` links in the document also jump to that heading when you click them in the PDF.
- You can set the top, bottom, left, and right page margins with "File" → "PDF Margins…" (the default is 64px at the
  top and bottom and 80px on the left and right).
- When a table continues on the next page, its header row is shown at the top of that page too. If you clear "File"
  → "Repeat Table Header Row on Each Page", the header row is shown only at the start of the table (the choice is
  kept the next time you start mdew).

## Keyboard shortcuts

| Key | Action |
|---|---|
| `Ctrl+N` | New (new window) |
| `Ctrl+O` | Open |
| `Ctrl+S` | Save |
| `Ctrl+Shift+S` | Save As |
| `Ctrl+P` | Export to PDF… |
| `Ctrl+W` | Close the window |
| `Ctrl+←` / `Ctrl+→` | Open the file you had open before / after |
| `Ctrl+F` | Find and replace |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+U` | Bold / italic / underline |
| `Alt+Shift+5` | Strikethrough |
| `` Ctrl+Shift+` `` | Inline code |
| `Ctrl+Shift+V` | Paste as plain text |
| `Ctrl+Enter` (in a table) | Insert a row below |
| `Tab` / `Shift+Tab` | Indent / remove the indent (lists and code blocks), next / previous cell (tables) |
| `Enter` (in a table) | Move to the cell below (in the last row, move to after the table) |
| `↑` / `↓` (in a table) | Move between the lines in a cell (on the top or bottom line, move to the cell above or below) |
| `Shift+Enter` | New line inside a paragraph, list item, or table cell |
| `Ctrl++` / `Ctrl+-` / `Ctrl+0` | Zoom in / zoom out / reset the zoom to 100% (Ctrl+mouse wheel also zooms in and out) |
| `F1` | Open the Readme (opens this document in a new window) |
| `Alt+F` / `Alt+V` / `Alt+H` | Open the "File" / "View" / "Help" menu |
| `↑` / `↓` (while a menu is open) | Choose an item (`Enter` runs it, `→` / `←` opens / closes a submenu or moves to the next menu, `Esc` closes the menu) |

## Troubleshooting

- If something does not seem to work right, save the file, close the window, and open it again.
- Settings such as the window position, recent files, and PDF margins are saved in
  `%LocalAppData%\mdew\settings.json`. Delete this file to go back to the initial state.
- When an error occurs, it is recorded in `%LocalAppData%\mdew\error.log` (the file is not created if no error has
  occurred).

For developer information (file structure, design, and so on), see `doc\DESIGN.md` (in Japanese).

## License

mdew is released under the MIT License (`LICENSE.txt`). However, `msi\UpgradeConfirmDlg.wxs` in the installer source
is based on `WixUI_Minimal.wxs` from the WiX Toolset, so it is under the Microsoft Reciprocal License (MS-RL)
(`msi\LICENSE-MS-RL.txt`). The license of WebView2, which mdew uses, is in `msi\THIRD-PARTY-NOTICES.txt`.
