// mdew：画面全体の動きと、C# 側ホスト（WebView2）とのやり取り。
//
// ホストとのメッセージ（JSON）:
//   web → host : {cmd:'ready'} / {cmd:'revealed'} / {cmd:'open', newWindow} / {cmd:'save', markdown, saveAs, images} /
//                {cmd:'dirty', value} / {cmd:'newWindow'} / {cmd:'pasteImage', id, type, data} / {cmd:'imeOn'} /
//                {cmd:'openUrl', url} / {cmd:'openRelative', path} / {cmd:'devTools'} / {cmd:'about'} /
//                {cmd:'openFolder', relPath, newWindow} / {cmd:'listDir', path} / {cmd:'openPath', path} /
//                {cmd:'readFolderFiles', reqId, root} / {cmd:'saveAll', files:[{path, markdown, images, current}]} /
//                {cmd:'openFind'} / {cmd:'findUpdate', status | results, selectedIndex | step} /
//                {cmd:'openImage', src} / {cmd:'exportPdf', name} / {cmd:'pdfMargin'} /
//                {cmd:'openRecent', path, newWindow} / {cmd:'clearRecent'} / {cmd:'openRecentFolder', path, relPath, newWindow} /
//                {cmd:'clearRecentFolders'} / {cmd:'close'} / {cmd:'openReadme'} /
//                {cmd:'copyHtml', html, text} / {cmd:'importImages', id, srcs} /
//                {cmd:'tableSizeDialog'} / {cmd:'linkDialog', value?, edit?} / {cmd:'setLanguage', lang} /
//                {cmd:'showMenu', name, x, y, items, buttons, keyboard, textColor} /
//                {cmd:'confirmClose', files:[{path, markdown, images, current}]} / {cmd:'setTheme', mode} /
//                {cmd:'openNewWindow', path, anchor} / {cmd:'saveImage', src} /
//                {cmd:'backup', current:{path, markdown}|null, pending:[{path, markdown}]} / {cmd:'crashTest', kind}
//   host → web : {cmd:'load', path, name, docBase, markdown} /
//                {cmd:'saved', path, name, docBase, markdown, replacements} /
//                {cmd:'imagePasted', id, url, alt} / {cmd:'error', message} / {cmd:'focus'} / {cmd:'init', debug, tempDir, language} /
//                {cmd:'language', lang} /
//                {cmd:'folderOpened', root, name} / {cmd:'dirList', path, dirs, files} /
//                {cmd:'folderFiles', reqId, files:[{path, text}]} / {cmd:'savedAll', saved, failed:[{path, message}]} /
//                {cmd:'findCommand', action, query, replacement, folder, matchCase, regex, index} /
//                {cmd:'pdfExported', ok} / {cmd:'recentFiles', files, folders} / {cmd:'imagesImported', id, urls} /
//                {cmd:'tableSize', rows, cols} / {cmd:'linkUrl', url} /
//                {cmd:'menuSelected', id} / {cmd:'menuClosed', name} / {cmd:'menuSwitch', name, keyboard} /
//                {cmd:'confirmClose'} / {cmd:'theme', mode, dark, bg, fg, border, menuBg, menuFg, menuBorder, menuHover, menuHoverFg, menuSep} /
//                {cmd:'openLinkedFile', path, anchor} / {cmd:'jumpAnchor', anchor} /
//                {cmd:'restorePending', files:[{path, markdown}]} / {cmd:'restoreDirty'}
import { Editor, showMenu, closeMenu } from './editor.js';
import { setJoinSoftBreaks, parseBlocks, renderBlock, imageSource, linkTarget } from './markdown.js';
import { FolderView, pathKey } from './folder.js';
import { FindEngine } from './find.js';
import { setHostClipboardWriter } from './clipboard.js';
import { t, setLanguage, onLanguageChange } from './i18n.js';

/** main.js の実行が始まった時間（読み込み開始からの ms。import した js のファイルの実行が終わった後）。起動時間の記録用。 */
const MAIN_START = performance.now();

/**
 * 初めて起動したか（この画面の設定（localStorage）が何も無い）。初めての時だけ、表示の既定を mde と同じにする（アウトライン・
 * ステータスバーを隠す、本文を編集ペインの幅に合わせる、目にやさしい色）。以前の版から使っている時は、今までの既定のまま。
 */
const FIRST_RUN = (() => {
  try {
    return 0 === localStorage.length;
  } catch {
    return false;
  }
})();

/** ホスト（WebView2）とのやり取りの窓口。ブラウザ単体で開いた場合（動作確認用）は null。 */
const host = window.chrome?.webview ?? null;

/**
 * id で要素を取得する。
 * @param {string} a_id 要素の id
 * @returns {HTMLElement}
 */
const $ = (a_id) => document.getElementById(a_id);

/** 画面全体の状態。 */
const state = {
  path: null, // 開いているファイルのパス（新規は null）
  name: t('無題'), // タイトルバー等に表示するファイル名
  dirty: false, // 保存していない変更があるか
  pendingSave: null, // 保存要求中の内容（保存完了時に元テキストとして取り込み直す）
  nextImageId: 1, // 貼り付けた画像の番号（ホストからの imagePasted と対応させる）
  sourceMode: false, // ソースモード（Markdown のソースを直接編集する）か。終了時には覚えない
  tempDir: null, // 貼り付けた画像の一時フォルダ（ホストから init で届く。他のアプリへのコピーで使う）
  recentFiles: [], // 最近使ったファイル（フルパス。先頭が最新。ホストから recentFiles で届く）
  recentFolders: [], // 最近使ったフォルダ（フルパス。先頭が最新。ホストから recentFiles で届く）
};

/**
 * ホストにメッセージを送る（ブラウザ単体の場合は何もしない）。
 * @param {object} a_msg メッセージ（cmd と、cmd ごとの値。冒頭のコメント参照）
 */
function send(a_msg) {
  if (host) host.postMessage(JSON.stringify(a_msg));
}

/** 編集部分（editor.js）。変更・画像の貼り付け・リンクの操作は、ここで受け取ってホストとやり取りする。 */
/** 右クリックの「表を挿入…」で、表を置く位置（右クリックした段落を含む最上位のブロック。ホストの tableSize を待つ間だけ）。 */
let tableAnchor = null;
/** 右クリックの「リンクにする…」で、リンクにする選択範囲（ホストの linkUrl を待つ間だけ）。 */
let linkRange = null;
/** 右クリックの「リンクを編集…」で、リンク先を変えるリンク（ホストの linkUrl を待つ間だけ）。 */
let linkEditTarget = null;
const editor = new Editor($('doc'), {
  onChange: () => {
    setDirty(true);
    scheduleOutline();
    findEngine.onDocumentChanged();
    scheduleBackup();
  },
  onOpenLink: (a_href) => openLink(a_href),
  onError: (a_message) => alert(a_message),
  onHoverLink: (a_href) => {
    // リンクの開き方（メニュー「表示」→「リンクの開き方」）に合わせて、開き方も出す
    $('status-link').textContent = a_href ? t(linkNeedsCtrl ? 'Ctrl+クリックで開く：{0}' : 'クリックで開く：{0}', a_href) : '';
  },
  // リンクを開くのに Ctrl+クリックが要るか（メニュー「表示」→「リンクの開き方」）
  linkNeedsCtrl: () => linkNeedsCtrl,
  // 右クリックの「画像を保存…」：保存先を選ぶダイアログはホスト側で出す
  onSaveImage: host ? (a_src) => send({ cmd: 'saveImage', src: a_src }) : null,
  // 右クリックのメニューの下の「フォルダを表示」「アウトラインを表示」（mde と同じ）
  paneMenuItems: () => paneMenuItems(),
  onOpenImage: (a_src) => {
    if (a_src) send({ cmd: 'openImage', src: a_src });
  },
  imageFileUrl: (a_img) => imageFileUrl(a_img),
  importImages: (a_srcs) => importImages(a_srcs),
  // 右クリックの「表を挿入…」：行数・列数のダイアログはホスト側（dialog\TableSizeDialog）で出す。挿入する位置は、
  // 結果（tableSize）が届くまで覚えておく。ブラウザ単体で開いた時（動作確認用）は 3行×3列で挿入する
  onInsertTable: (a_anchor) => {
    if (!host) {
      editor.insertTable(a_anchor, 3, 3);
      return;
    }
    tableAnchor = a_anchor;
    send({ cmd: 'tableSizeDialog' });
  },
  // 右クリックの「リンクにする…」：URL を入力するダイアログはホスト側（dialog\LinkInputDialog）で出す。選んでいた範囲は、
  // 結果（linkUrl）が届くまで覚えておく。ブラウザ単体で開いた時（動作確認用）は prompt で聞く
  onMakeLink: (a_range) => {
    if (!host) {
      const url = (prompt(t('リンク先のURLを入力してください')) || '').trim();
      if (url) editor.makeLink(a_range, url);
      return;
    }
    linkRange = a_range;
    linkEditTarget = null;
    send({ cmd: 'linkDialog' });
  },
  // 右クリックの「リンクを編集…」：今のリンク先を入れたダイアログをホスト側で出す。編集するリンクは、結果（linkUrl）が
  // 届くまで覚えておく。ブラウザ単体で開いた時（動作確認用）は prompt で聞く
  onEditLink: (a_link) => {
    const current = linkTarget(a_link);
    if (!host) {
      const url = (prompt(t('リンク先のURLを入力してください'), current) || '').trim();
      if (url) editor.editLink(a_link, url);
      return;
    }
    linkRange = null;
    linkEditTarget = a_link;
    send({ cmd: 'linkDialog', value: current, edit: true });
  },
  // 右クリックの「ページトップに戻る」
  onPageTop: () => scrollToPageTop(),
  // 右クリックの「ソースモードに切り替え」
  onToggleSource: () => setSourceMode(true),
  onPasteImage: (a_file) => {
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result).replace(/^data:[^,]*,/, '');
      send({ cmd: 'pasteImage', id: state.nextImageId++, type: a_file.type, data });
    };
    reader.readAsDataURL(a_file);
  },
});

/** 画像のコピーを頼んで、結果を待っている要求（番号 → resolve）。 */
const importWaiters = new Map();
let nextImportId = 1;

/**
 * 他のアプリが置いた画像のファイル（Excel の一時ファイル等。file:///…）を、貼り付けた画像と同じ一時フォルダへ
 * ホストにコピーしてもらう（保存する時に「<ファイル名>.images」へ移る）。
 * @param {string[]} a_srcs 画像の参照先
 * @returns {Promise<(string|null)[]>} それぞれの画像の URL（https://tmp.mdew/…。コピーできなければ null）
 */
function importImages(a_srcs) {
  if (!host) return Promise.resolve(a_srcs.map(() => null));
  const id = nextImportId++;
  return new Promise((resolve) => {
    importWaiters.set(id, resolve);
    send({ cmd: 'importImages', id, srcs: a_srcs });
  });
}

// 「Excel用にコピー」「表をコピー」は、ホストがクリップボードに書き込む（clipboard.js の setHostClipboardWriter）
if (host) setHostClipboardWriter((a_data) => send({ cmd: 'copyHtml', html: a_data.html, text: a_data.text }));

/**
 * パスを file:/// の URL にする（C:\dir\a b.png → file:///C:/dir/a%20b.png、\\server\share\a.png → file://server/share/a.png）。
 * @param {string} a_path Windows のパス
 * @returns {string}
 */
function toFileUrl(a_path) {
  const unc = /^[\\/]{2}/.test(a_path);
  const parts = a_path.replace(/^[\\/]+/, '').split(/[\\/]+/).map((p, k) =>
    (0 === k && /^[a-zA-Z]:$/.test(p) ? p : encodeURIComponent(p)));
  return `${unc ? 'file://' : 'file:///'}${parts.join('/')}`;
}

/**
 * フォルダのパスと相対パスをつなぐ（「.」「..」を解決する）。
 * @param {string} a_dir フォルダのパス
 * @param {string} a_rel 相対パス（区切りは / か \）
 * @returns {string}
 */
function joinPath(a_dir, a_rel) {
  const prefix = /^[\\/]{2}/.test(a_dir) ? '\\\\' : ''; // \\server\share
  const parts = a_dir.split(/[\\/]+/).filter(Boolean);
  for (const p of a_rel.split(/[\\/]+/)) {
    if ('..' === p) { if (parts.length > 1) parts.pop(); } else if (p && '.' !== p) parts.push(p);
  }
  return prefix + parts.join('\\');
}

/**
 * 画像のファイルの場所（他のアプリへコピーする時に、HTML の画像の参照先にする。mde と同じく file:/// の URL）。
 * http・https の画像はそのまま。貼り付けた画像（まだ保存していない）は一時フォルダのファイル、相対パスは開いている
 * ファイルのフォルダ基準。分からない場合（保存していない文書の相対パス、data: 等）は null。
 * @param {HTMLImageElement} a_img 画像
 * @returns {string|null}
 */
function imageFileUrl(a_img) {
  const raw = imageSource(a_img).trim();
  if (!raw) return null;
  const tmp = raw.match(/^https:\/\/tmp\.mdew\/([^?#]+)/i);
  if (tmp) return state.tempDir ? toFileUrl(joinPath(state.tempDir, decodeURIComponentSafe(tmp[1]))) : null;
  if (/^https?:/i.test(raw) || /^file:/i.test(raw)) return raw;
  if (/^[a-zA-Z]:[\\/]/.test(raw) || /^\\\\/.test(raw)) return toFileUrl(raw);
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw) || raw.startsWith('//') || !state.path) return null;
  return toFileUrl(joinPath(state.path.replace(/[\\/][^\\/]*$/, ''), decodeURIComponentSafe(raw.split(/[?#]/)[0])));
}

/**
 * 画像など文書内の相対パスを、開いているファイルのフォルダ基準で解決させる
 * （ホストが渡す docBase への要求は、ホストがそのフォルダから画像を読んで返す）。
 * @param {string|null} a_docBase 基準の URL（https://doc.mdew/<世代>/）。無ければ画面自身の場所
 */
function setDocumentBase(a_docBase) {
  let base = document.querySelector('base');
  if (!base) {
    base = document.createElement('base');
    document.head.prepend(base);
  }
  base.href = a_docBase || location.href;
}

/**
 * 未保存の状態を変える（ステータスバー・タイトルを更新し、閉じる時の確認のためホストにも知らせる）。
 * @param {boolean} a_value 保存していない変更があるか
 */
function setDirty(a_value) {
  if (state.dirty === a_value) return;
  state.dirty = a_value;
  $('status-dirty').textContent = a_value ? t('● 未保存') : '';
  updateTitle();
  syncDirtyToHost();
  folderView.refresh();
}

// ---- 保存していない、開いていないファイルの内容（フォルダビューでの切り替え・フォルダ全体の置換）----
/**
 * フォルダを開いている時に、保存せずに別のファイルへ切り替えたファイルや、フォルダ全体の置換で書き換えたファイルの
 * 内容（mde と同じく、保存するまでファイルには書き出さない）。パスのキー（pathKey）→ {path, markdown, images}。
 * そのファイルを開き直すと、この内容を表示する（未保存のまま）。「すべて保存」で書き出す。
 */
const pendingEdits = new Map();

/** 保存していない変更が、どこかにあるか（開いているファイル・開いていないファイル）。 */
function hasUnsaved() {
  return state.dirty || pendingEdits.size > 0;
}
/** 閉じる時の確認のため、保存していない変更があるかをホストに知らせる。 */
function syncDirtyToHost() {
  send({ cmd: 'dirty', value: hasUnsaved() });
  scheduleBackup();
}

// ---- 編集中の内容をホストに預ける（WebView2 が止まった時に、画面を作り直して元に戻すため。Program.cs の RecoverWebView）----
/** 最後に変更してから預けるまでの時間（ms）。入力のたびに預けると重いので、手を止めた時に預ける。 */
const BACKUP_DELAY_MS = 1000;
/** 預けるのを待っているタイマー。 */
let backupTimer = 0;
/** 最後に預けた内容（同じなら送らない）。 */
let lastBackup = '';

/** 編集中の内容を、少し後でホストに預ける（変更・保存・ファイルの切り替えのたびに呼ぶ）。 */
function scheduleBackup() {
  if (!host) return;
  clearTimeout(backupTimer);
  backupTimer = setTimeout(sendBackup, BACKUP_DELAY_MS);
}

/**
 * 保存していない内容（開いているファイル・保存せずに置いてあるファイル）を、ホストに預ける。
 * 保存していない変更が無ければ、空にして預ける（ホストは、開いているファイルをファイルから読み直す）。
 */
function sendBackup() {
  backupTimer = 0;
  const json = JSON.stringify({
    cmd: 'backup',
    current: state.dirty ? { path: state.path, markdown: currentMarkdown() } : null,
    pending: [...pendingEdits.values()].map((p) => ({ path: p.path, markdown: p.markdown })),
  });
  if (json === lastBackup) return;
  lastBackup = json;
  host.postMessage(json);
}
/**
 * そのファイルに保存していない変更があるか（フォルダビューの「* 」に使う）。
 * @param {string} a_path ファイルのパス
 * @returns {boolean}
 */
function isPathDirty(a_path) {
  if (state.path && pathKey(a_path) === pathKey(state.path)) return state.dirty;
  return pendingEdits.has(pathKey(a_path));
}
/**
 * 開いていないファイルの内容を、保存せずに置いておく（フォルダ全体の置換）。
 * @param {string} a_path ファイルのパス
 * @param {string} a_markdown 内容
 */
function setPendingText(a_path, a_markdown) {
  const old = pendingEdits.get(pathKey(a_path));
  pendingEdits.set(pathKey(a_path), { path: a_path, markdown: a_markdown, images: old ? old.images : [] });
  folderView.refresh();
  syncDirtyToHost();
}
/**
 * 開いているファイルの内容を置き換える（すべて置換）。表示の位置は保ち、未保存にする。元に戻すの履歴は消える。
 * @param {string} a_markdown 置き換える内容
 */
function replaceCurrentMarkdown(a_markdown) {
  if (state.sourceMode) {
    // ソースモード：入力欄の内容を置き換える（入力欄の「元に戻す」で戻せる）
    replaceSourceRange(0, sourceArea.value.length, a_markdown);
    return;
  }
  const wrap = $('editor-wrap');
  const scrollTop = wrap.scrollTop;
  loadDocument(a_markdown);
  setDirty(true);
  wrap.scrollTop = scrollTop;
}

/** ウィンドウのタイトルを更新する（未保存なら先頭に「* 」）。 */
function updateTitle() {
  // ホスト側で、この後ろにアプリ名とバージョンを付けてタイトルバーに表示する（Program.cs の DocumentTitleChanged）
  document.title = `${state.dirty ? '* ' : ''}${state.name}`;
}

// ---- アウトライン（見出し一覧）----------------------------------------------
let outlineTimer = 0;

/** 入力のたびに作り直さないよう、入力が止まって 0.3 秒後にアウトラインを作り直す。 */
function scheduleOutline() {
  clearTimeout(outlineTimer);
  outlineTimer = setTimeout(buildOutline, 300);
}
/** アウトラインの項目（見出しの要素 → li）。検索で見つかった見出しに印を付けるのに使う。 */
let outlineItems = new Map();
/** 検索で見つかった箇所を含む見出しと、今の箇所の見出し（find.js の updateOutlineMarks が決める）。 */
let outlineMarks = { hits: new Set(), current: null };

/**
 * アウトラインの見出しに、検索の印を付ける。
 * @param {Set<Element>} a_hits 見つかった箇所を含む見出し（黄色）
 * @param {Element|null} a_current 今の箇所の見出し（選択した色）
 */
function setOutlineMarks(a_hits, a_current) {
  outlineMarks = { hits: a_hits, current: a_current };
  applyOutlineMarks();
}
/** アウトラインの各項目に、検索の印を付け直す。 */
function applyOutlineMarks() {
  for (const [h, li] of outlineItems) {
    li.classList.toggle('search-hit', outlineMarks.hits.has(h));
    li.classList.toggle('search-current', outlineMarks.current === h);
  }
}

/**
 * アウトラインで折りたたんでいる見出し（見出しのレベル・文字・同じ見出しの何番目か、から作るキー）。
 * 入力のたびにアウトラインを作り直しても、ソースモードに切り替えても、折りたたんだままにするため。
 */
const collapsedOutline = new Set();

/** アウトラインを作り直す（見出しをクリックすると、その見出しへ移動する）。 */
function buildOutline() {
  if (state.sourceMode) {
    buildSourceOutline();
    return;
  }
  renderOutline(editor.headings().map((h) => ({
    level: Number(h.tagName.substring(1)),
    text: h.textContent.replace(/\u200b/g, '').trim(),
    heading: h,
    jump: () => h.scrollIntoView({ block: 'start', behavior: 'smooth' }),
  })));
  applyOutlineMarks();
}

/**
 * アウトラインの一覧を作る。下のレベルの見出しを持つ見出しには「▸／▾」を付け、クリックで折りたたむ・広げる
 * （フォルダビューと同じ。mde のアウトラインと同じく、見出しの階層で折りたたむ）。見出しの文字をクリックすると、
 * その見出しへ移動する。
 * @param {{level:number, text:string, heading?:Element, jump:function}[]} a_entries 見出し（文書の順）
 */
function renderOutline(a_entries) {
  const list = $('outline-list');
  list.replaceChildren();
  outlineItems = new Map();
  const counts = new Map();
  // 開いている祖先の見出し（レベルと折りたたんでいるか）。折りたたんだ見出しの下の見出しは表示しない
  const ancestors = [];
  a_entries.forEach((entry, i) => {
    const name = entry.text || t('(無題)');
    const base = `${entry.level}\t${name}`;
    const n = (counts.get(base) || 0) + 1;
    counts.set(base, n);
    const key = `${base}\t${n}`;
    while (ancestors.length && ancestors[ancestors.length - 1].level >= entry.level) ancestors.pop();
    const hasChildren = i + 1 < a_entries.length && a_entries[i + 1].level > entry.level;
    const collapsed = hasChildren && collapsedOutline.has(key);
    const li = document.createElement('li');
    li.className = `lv${entry.level}`;
    li.title = name; // 幅が足りずに見切れた時も、マウスを乗せれば全体が見えるように
    li.hidden = ancestors.some((a) => a.collapsed);
    const toggle = li.appendChild(document.createElement('span'));
    toggle.className = 'toggle';
    if (hasChildren) {
      toggle.textContent = collapsed ? '▸' : '▾';
      toggle.title = collapsed ? t('広げる') : t('折りたたむ');
      toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        if (collapsed) collapsedOutline.delete(key);
        else collapsedOutline.add(key);
        buildOutline();
      });
    }
    li.appendChild(document.createElement('span')).textContent = name;
    li.addEventListener('click', entry.jump);
    if (entry.heading) outlineItems.set(entry.heading, li);
    list.appendChild(li);
    ancestors.push({ level: entry.level, collapsed });
  });
}

// ---- リンクを開く ------------------------------------------------------------
/**
 * クリックされたリンクを開く。
 *  - 「#見出し」：文書内の見出しへ移動する
 *  - http(s)・mailto：既定のブラウザ・メールソフトで開く（ホストに依頼）
 *  - 相対パスの .md ファイル：このウィンドウで開く（ホストに依頼）
 * @param {string} a_href リンクの href 属性の値
 */
function openLink(a_href) {
  if (a_href.startsWith('#')) {
    jumpToHeading(a_href.slice(1));
    return;
  }
  if (/^(https?:|mailto:)/i.test(a_href)) {
    send({ cmd: 'openUrl', url: a_href });
    return;
  }
  // ファイルへのリンク（相対パス・「C:\…」・「file:///C:/…」。「#見出し」が付いていてもよい）は、ホストが場所を確かめて、
  // Markdown のファイルなら openLinkedFile を返す（Markdown 以外のファイルは、ホストが Windows で関連付けられたアプリで開く）
  const target = /^file:\/\/\/[a-z]:[\\/]/i.test(a_href) ? a_href.slice(8) : a_href;
  const hash = target.indexOf('#');
  const path = hash < 0 ? target : target.slice(0, hash);
  const anchor = hash < 0 ? '' : target.slice(hash + 1);
  if ('' !== path && (!/^[a-z][a-z0-9+.-]*:/i.test(path) || /^[a-z]:[\\/]/i.test(path))) {
    send({ cmd: 'openRelative', path: decodeURIComponentSafe(path), anchor: decodeURIComponentSafe(anchor) });
    return;
  }
  alert(t('このリンクは開けません。\n{0}', a_href));
}

/**
 * リンク先の Markdown のファイルを開く（ホストの openLinkedFile。mde と同じ）。
 *  - 今のファイル自身：「#見出し」があれば、その見出しへ移動する
 *  - フォルダを開いていて、そのフォルダの中のファイル：このウィンドウで開く（フォルダビューでクリックした時と同じ）
 *  - それ以外：今の文書を置き換えず、新しいウィンドウで開く（このウィンドウが何も開いていない時は、このウィンドウで開く）
 * どの場合も、「#見出し」があれば、開いた後にその見出しへ移動する。
 * @param {string} a_path ファイルのフルパス
 * @param {string} a_anchor 「#」より後ろ（無ければ ''）
 */
async function openLinkedFile(a_path, a_anchor) {
  const jump = () => { if (a_anchor) jumpToHeading(a_anchor); };
  if (state.path && pathKey(a_path) === pathKey(state.path)) {
    jump();
    return;
  }
  if ((folderView.isOpen && folderView.contains(a_path)) || !opensInNewWindow()) {
    if (await openFile(a_path)) jump();
    return;
  }
  send({ cmd: 'openNewWindow', path: a_path, anchor: a_anchor });
}

/**
 * URL エンコードされた文字列（%E8%A6%8B 等）を元に戻す。正しくエンコードされていない場合はそのまま返す。
 * @param {string} a_text 文字列
 * @returns {string}
 */
function decodeURIComponentSafe(a_text) {
  try {
    return decodeURIComponent(a_text);
  } catch {
    return a_text;
  }
}

/**
 * 見出しの文字から、リンク先の名前（#以降）を作る。GitHub 等と同じ規則：
 * 英字は小文字にし、記号（句読点・括弧等）を除き、空白を「-」にする。同じ名前の見出しには -1, -2… を付ける
 * （-1, -2… は jumpToHeading 側で付ける）。
 * @param {string} a_text 見出しの文字
 * @returns {string}
 */
function slugify(a_text) {
  return a_text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-');
}

/**
 * 「#見出し」のリンク先の見出しへ移動し、見出しの先頭にカーソルを置く。
 * @param {string} a_fragment リンクの # より後ろ（URL エンコードされていてもよい）
 */
function jumpToHeading(a_fragment) {
  const h = findHeading(editor.headings(), a_fragment);
  if (!h) {
    alert(t('リンク先の見出しが見つかりません。\n#{0}', a_fragment));
    return;
  }
  h.scrollIntoView({ block: 'start', behavior: 'smooth' });
  const range = document.createRange();
  range.setStart(h, 0);
  range.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}

/**
 * 「#見出し」のリンク先の見出しを探す（GitHub と同じ形の名前か、見出しの文字そのものと比べる。同じ名前の見出しが
 * 複数ある場合は、2つ目以降は「名前-1」「名前-2」…）。
 * @param {Element[]} a_headings 文書の見出し（文書の順）
 * @param {string} a_fragment リンクの # より後ろ（URL エンコードされていてもよい）
 * @returns {Element|null}
 */
function findHeading(a_headings, a_fragment) {
  const target = decodeURIComponentSafe(a_fragment).toLowerCase();
  const used = new Map();
  for (const h of a_headings) {
    const base = slugify(h.textContent.replace(/\u200b/g, ''));
    const count = used.get(base) || 0;
    used.set(base, count + 1);
    const slug = 0 === count ? base : `${base}-${count}`;
    if (slug === target || h.textContent.trim().toLowerCase() === target) return h;
  }
  return null;
}

// ---- アウトラインの幅（境界をドラッグして変更。次回起動時も同じ幅にする）-----
const OUTLINE_WIDTH_KEY = 'outlineWidth';
const OUTLINE_DEFAULT_WIDTH = 220;

/**
 * アウトラインの幅を変える（120px 以上、画面の幅の 6 割以下に収める）。
 * @param {number} a_px 幅（px）
 * @returns {number} 実際に設定した幅
 */
function setOutlineWidth(a_px) {
  const width = Math.round(Math.max(120, Math.min(a_px, window.innerWidth * 0.6)));
  $('outline').style.width = `${width}px`;
  return width;
}
/**
 * アウトラインの幅を、次回起動時のために保存する（WebView2 の localStorage）。
 * @param {number} a_px 幅（px）
 */
function saveOutlineWidth(a_px) {
  try {
    localStorage.setItem(OUTLINE_WIDTH_KEY, String(a_px));
  } catch {
    // 保存できなくても動作には影響しない（次回は既定の幅になるだけ）
  }
}
// 前回のアウトラインの幅を復元する
try {
  const saved = Number(localStorage.getItem(OUTLINE_WIDTH_KEY));
  if (saved > 0) setOutlineWidth(saved);
} catch {
  // 読み込めなければ既定の幅のまま
}
/**
 * ペインの境界をドラッグして、ペインの幅を変えられるようにする（離した時に保存する。ダブルクリックで既定の幅に戻す）。
 * @param {HTMLElement} a_splitter 境界の要素
 * @param {HTMLElement} a_pane 幅を変えるペイン（境界の左側）
 * @param {(px: number) => number} a_setWidth 幅を設定する関数（実際に設定した幅を返す）
 * @param {(px: number) => void} a_saveWidth 幅を保存する関数
 * @param {number} a_defaultWidth 既定の幅
 */
function setupSplitter(a_splitter, a_pane, a_setWidth, a_saveWidth, a_defaultWidth) {
  a_splitter.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    a_splitter.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = a_pane.getBoundingClientRect().width;
    let width = startWidth;
    document.body.classList.add('resizing');
    const onMove = (ev) => { width = a_setWidth(startWidth + ev.clientX - startX); };
    const onUp = () => {
      a_splitter.removeEventListener('pointermove', onMove);
      a_splitter.removeEventListener('pointerup', onUp);
      a_splitter.removeEventListener('pointercancel', onUp);
      document.body.classList.remove('resizing');
      a_saveWidth(width);
    };
    a_splitter.addEventListener('pointermove', onMove);
    a_splitter.addEventListener('pointerup', onUp);
    a_splitter.addEventListener('pointercancel', onUp);
  });
  a_splitter.addEventListener('dblclick', () => a_saveWidth(a_setWidth(a_defaultWidth)));
}
setupSplitter($('splitter'), $('outline'), setOutlineWidth, saveOutlineWidth, OUTLINE_DEFAULT_WIDTH);

// ---- フォルダビューの幅（アウトラインと同じ。既定は mde と同じ 200px）-----------------
const FOLDER_WIDTH_KEY = 'folderWidth';
const FOLDER_DEFAULT_WIDTH = 200;
/**
 * フォルダビューの幅を変える（120px 以上、画面の幅の 6 割以下に収める）。
 * @param {number} a_px 幅（px）
 * @returns {number} 実際に設定した幅
 */
function setFolderWidth(a_px) {
  const width = Math.round(Math.max(120, Math.min(a_px, window.innerWidth * 0.6)));
  $('folder').style.width = `${width}px`;
  return width;
}
/**
 * フォルダビューの幅を、次回起動時のために保存する。
 * @param {number} a_px 幅（px）
 */
function saveFolderWidth(a_px) {
  try {
    localStorage.setItem(FOLDER_WIDTH_KEY, String(a_px));
  } catch {
    // 保存できなくても動作には影響しない
  }
}
try {
  const saved = Number(localStorage.getItem(FOLDER_WIDTH_KEY));
  if (saved > 0) setFolderWidth(saved);
} catch {
  // 読み込めなければ既定の幅のまま
}
setupSplitter($('folder-splitter'), $('folder'), setFolderWidth, saveFolderWidth, FOLDER_DEFAULT_WIDTH);

// ---- フォルダビュー（メニュー「ファイル」→「フォルダを開く...」で開いた時だけ表示する。folder.js）----
/** フォルダの中身の一覧を待っている要求（パスのキー → 結果を受け取る関数の配列）。 */
const dirListWaiters = new Map();
/**
 * フォルダの中身（サブフォルダ・Markdown ファイル）をホストに問い合わせる。
 * @param {string} a_path フォルダのパス
 * @returns {Promise<{dirs: string[], files: string[]}>}
 */
function listDir(a_path) {
  if (!host) return Promise.resolve({ dirs: [], files: [] });
  return new Promise((resolve) => {
    const key = pathKey(a_path);
    if (!dirListWaiters.has(key)) dirListWaiters.set(key, []);
    dirListWaiters.get(key).push(resolve);
    send({ cmd: 'listDir', path: a_path });
  });
}
const folderView = new FolderView($('folder-tree'), {
  onOpenFile: (a_path) => openFile(a_path),
  listDir,
  isDirty: isPathDirty,
});

/**
 * ファイルを切り替える前に、今の文書の変更を破棄してよいか確認が要るか。フォルダを開いている時は、保存していない
 * 変更は破棄せずに置いておく（mde と同じ）ので、確認は要らない（ただし新規の文書は置いておけないので確認する）。
 * @returns {boolean}
 */
function mustConfirmDiscard() {
  return state.dirty && (!state.path || !folderView.isOpen);
}

/** ファイルを開くのを待っている要求（{key, resolve}。開いたら true、開けなかったら false を渡す）。 */
let openWaiter = null;
/**
 * パスを指定してファイルを開く（フォルダビュー・検索結果から）。今のファイルの保存していない変更は置いておく。
 * @param {string} a_path ファイルのパス
 * @returns {Promise<boolean>} 開けたら true
 */
function openFile(a_path) {
  if (state.path && pathKey(a_path) === pathKey(state.path)) return Promise.resolve(true);
  if (mustConfirmDiscard() && !confirm(t('保存されていない変更があります。破棄して別のファイルを開きますか？'))) {
    return Promise.resolve(false);
  }
  if (!host) return Promise.resolve(false);
  if (openWaiter) openWaiter.resolve(false);
  return new Promise((resolve) => {
    openWaiter = { key: pathKey(a_path), resolve };
    send({ cmd: 'openPath', path: a_path });
  });
}

/**
 * メニュー「ファイル」→「最近使ったファイル」の項目：そのファイルを開く（保存していない変更があれば、開くと同じく確認する）。
 * ファイルが無い場合は、ホストが知らせて一覧から消す。
 * @param {string} a_path ファイルのフルパス
 */
function openRecent(a_path) {
  if (state.path && pathKey(a_path) === pathKey(state.path)) return;
  if (opensInNewWindow()) { send({ cmd: 'openRecent', path: a_path, newWindow: true }); return; }
  if (mustConfirmDiscard() && !confirm(t('保存されていない変更があります。破棄して別のファイルを開きますか？'))) return;
  send({ cmd: 'openRecent', path: a_path });
}

/**
 * メニュー「ファイル」→「最近使ったフォルダ」の項目：そのフォルダを開く（「フォルダを開く...」と同じく、保存していない
 * 変更があれば確認する）。フォルダが無い場合は、ホストが知らせて一覧から消す。
 * @param {string} a_path フォルダのフルパス
 */
function openRecentFolder(a_path) {
  // このウィンドウで既に開いているフォルダなら、何もしない（同じフォルダを2つのウィンドウで開かないように）
  if (folderView.isOpen && pathKey(a_path) === pathKey(folderView.rootPath)) return;
  if (opensInNewWindow()) { send({ cmd: 'openRecentFolder', path: a_path, newWindow: true }); return; }
  if (hasUnsaved() && !confirm(t('保存されていない変更があります。破棄して別のフォルダを開きますか？'))) return;
  send({ cmd: 'openRecentFolder', path: a_path, relPath: folderView.relativePath(state.path) });
}

/**
 * メニュー「ファイル」→「フォルダを開く...」：保存していない変更があれば確認してから、フォルダを選ぶダイアログを出してもらう。
 * @param {boolean} [a_fromMenu] メニューからか（メニューからの時は、opensInNewWindow なら新しいウィンドウで開く。
 *   false の時は、このウィンドウのフォルダを切り替える）
 */
function doOpenFolder(a_fromMenu = false) {
  if (a_fromMenu && opensInNewWindow()) { send({ cmd: 'openFolder', newWindow: true }); return; }
  if (hasUnsaved() && !confirm(t('保存されていない変更があります。破棄して別のフォルダを開きますか？'))) return;
  send({ cmd: 'openFolder', relPath: folderView.relativePath(state.path) });
}

/** フォルダ全体の検索の内容を待っている要求（番号 → 結果を受け取る関数）。 */
const folderFilesWaiters = new Map();
let nextFolderReqId = 1;
/**
 * フォルダ以下のすべての Markdown ファイルの今の内容を得る（開いているファイルは画面の内容、保存せずに置いてある
 * ファイルはその内容、それ以外はファイルの内容）。
 * @returns {Promise<{path: string, text: string}[]>}
 */
function folderFiles() {
  if (!host || !folderView.isOpen) return Promise.resolve([]);
  const reqId = nextFolderReqId++;
  return new Promise((resolve) => {
    folderFilesWaiters.set(reqId, resolve);
    send({ cmd: 'readFolderFiles', reqId, root: folderView.rootPath });
  }).then((a_files) => {
    const currentKey = state.path ? pathKey(state.path) : null;
    const currentText = currentKey ? currentMarkdown() : null;
    return a_files.map((f) => {
      const key = pathKey(f.path);
      if (key === currentKey) return { path: f.path, text: currentText };
      const p = pendingEdits.get(key);
      return p ? { path: f.path, text: p.markdown } : f;
    });
  });
}

/**
 * 開いているファイルを保存する内容（「すべて保存」・閉じる時の保存で、ホストに渡す）。
 * 保存が終わった時（saved）のために、編集部分の内容を state.pendingSave に覚えておく（doSave と同じ）。
 * @returns {{path: string, markdown: string, images: string[], current: boolean}}
 */
function currentSaveEntry() {
  if (state.sourceMode) {
    state.pendingSave = null;
    return { path: state.path, markdown: sourceArea.value, images: imageSourcesIn(sourceArea.value), current: true };
  }
  const result = editor.serialize();
  state.pendingSave = result;
  return { path: state.path, markdown: result.text, images: editor.collectImageSources(), current: true };
}

/**
 * 保存していない内容をすべて集める（開いているファイル（新規の文書も含む）と、保存せずに置いてあるファイル）。
 * ウィンドウを閉じる時の確認（ホストからの confirmClose）で使う。
 * @returns {{path: string, markdown: string, images: string[], current?: boolean}[]}
 */
function unsavedFiles() {
  const files = state.dirty ? [currentSaveEntry()] : [];
  for (const p of pendingEdits.values()) files.push({ path: p.path, markdown: p.markdown, images: p.images || [] });
  return files;
}

/** メニュー「ファイル」→「すべて保存」：開いているファイルと、保存せずに置いてあるファイルをすべて保存する。 */
function doSaveAll() {
  const files = [];
  if (state.path && state.dirty) files.push(currentSaveEntry());
  for (const p of pendingEdits.values()) files.push({ path: p.path, markdown: p.markdown, images: p.images || [] });
  // 保存するものが無ければ何もしない（mde と同じ。新規の文書は対象外。「保存」で保存する）
  if (!files.length) return;
  if (!confirm(t('編集中のすべてのファイルを保存します。よろしいですか？'))) {
    state.pendingSave = null;
    return;
  }
  send({ cmd: 'saveAll', files });
}

// ---- ソースモード（Markdown のソースを直接編集する。mde と同じ。メニュー「表示」→「ソースモード」）----
// 入力欄（textarea）で Markdown のソースをそのまま編集する。切り替えた時は、カーソルと表示の位置を、
// 同じ段落などのまとまりに合わせる（mde と同じく、まとまり単位のおおよその位置）。
// 入力欄の後ろに、同じ大きさ・同じ文字の配置の要素（#source-backdrop）を重ね、検索で見つかった箇所の色と、
// 行の位置を測るのに使う（入力欄の中の文字には色を付けられないため）。
const sourceArea = $('source');
const sourceBackdrop = $('source-backdrop');
/** ソースモードに切り替えた時（・読み込んだ時・保存した時）の入力欄の内容。変わっていなければ、戻る時に読み直さない。 */
let sourceOriginal = '';
/** ソースモード中に「段落中の改行」を切り替えた等で、戻る時に読み直しが要るか。 */
let sourceNeedsReload = false;
/** 後ろの要素の内容が、入力欄と合っていないか（入力するたびに作り直さず、使う時に作り直す）。 */
let sourceBackdropStale = true;
/** 検索で見つかった箇所（{start, end} の配列）と、今の箇所。 */
let sourceMarks = { matches: [], current: null };
/** ソースモードに切り替えた時の、各まとまりのソースの中の位置（変更せずに戻った時に使う）。 */
let sourcePositions = [];

/**
 * 開いているファイルの今の内容（Markdown）。ソースモードなら入力欄の内容。
 * @returns {string}
 */
function currentMarkdown() {
  return state.sourceMode ? sourceArea.value : editor.serialize().text;
}

/**
 * Markdown の中の画像の参照先を集める（ソースモードで保存する時に、名前を付けて保存で画像をコピーするため。
 * Markdown モードの editor.collectImageSources と同じ役目）。
 * @param {string} a_text Markdown
 * @returns {string[]}
 */
function imageSourcesIn(a_text) {
  const result = [];
  for (const m of a_text.matchAll(/!\[[^\]]*\]\(\s*(?:<([^>]*)>|([^\s)]+))/g)) result.push(m[1] || m[2]);
  for (const m of a_text.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) result.push(m[1]);
  return result;
}

/**
 * 入力欄の内容を置き換える（ファイルを読み込んだ時等。カーソルは先頭）。
 * @param {string} a_text 内容
 */
function setSourceText(a_text) {
  sourceArea.value = a_text;
  sourceOriginal = a_text;
  sourceNeedsReload = false;
  sourceMarks = { matches: [], current: null };
  sourceBackdropStale = true;
  sourceArea.setSelectionRange(0, 0);
  sourceArea.scrollTop = 0;
}

/**
 * HTML の特別な文字を文字参照にする（後ろの要素の内容を作る用）。
 * @param {string} a_text 文字列
 * @returns {string}
 */
function escapeSourceHtml(a_text) {
  return a_text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 後ろの要素の内容を、入力欄の内容と検索の色に合わせて作り直す（1行を1つの span にする。行の位置を測るため）。 */
function renderSourceBackdrop() {
  const text = sourceArea.value;
  const { matches, current } = sourceMarks;
  const lines = text.split('\n');
  let html = '';
  let pos = 0;
  let mi = 0;
  for (let li = 0; li < lines.length; li++) {
    const ls = pos;
    const le = pos + lines[li].length;
    while (mi < matches.length && matches[mi].end <= ls) mi++;
    let inner = '';
    let p = ls;
    for (let k = mi; k < matches.length && matches[k].start < le; k++) {
      const s = Math.max(matches[k].start, ls);
      const e = Math.min(matches[k].end, le);
      if (e <= s) continue;
      const cls = current && matches[k].start === current.start ? ' class="current"' : '';
      inner += `${escapeSourceHtml(text.slice(p, s))}<mark${cls}>${escapeSourceHtml(text.slice(s, e))}</mark>`;
      p = e;
    }
    inner += escapeSourceHtml(text.slice(p, le));
    // 最後の行の後ろに空白を置く（末尾が改行の場合も、入力欄と同じ高さになるように）
    html += `<span data-s="${ls}">${inner}${li < lines.length - 1 ? '\n' : ' '}</span>`;
    pos = le + 1;
  }
  sourceBackdrop.innerHTML = html;
  sourceBackdrop.scrollTop = sourceArea.scrollTop;
  sourceBackdropStale = false;
}

/** 後ろの要素が古ければ作り直す。 */
function ensureSourceBackdrop() {
  if (sourceBackdropStale) renderSourceBackdrop();
}

/**
 * 検索で見つかった箇所に色を付ける（find.js の SourceTarget から呼ぶ）。
 * @param {{start: number, end: number}[]} a_matches 見つかった箇所
 * @param {{start: number, end: number}|null} a_current 今の箇所
 */
function highlightSource(a_matches, a_current) {
  sourceMarks = { matches: a_matches, current: a_current };
  renderSourceBackdrop();
}

/**
 * ソースの位置を含む行の、入力欄の中での上端の位置（px。スクロールしていない時の位置）。
 * @param {number} a_pos ソースの中の文字の位置
 * @returns {number}
 */
function sourceLineTop(a_pos) {
  ensureSourceBackdrop();
  let top = 0;
  for (const span of sourceBackdrop.children) {
    if (Number(span.dataset.s) > a_pos) break;
    top = span.offsetTop;
  }
  return top;
}

/**
 * 入力欄の一番上に見えている行の、ソースの中の位置。
 * @returns {number}
 */
function sourceTopVisibleOffset() {
  ensureSourceBackdrop();
  const pad = parseFloat(getComputedStyle(sourceArea).paddingTop) || 0;
  for (const span of sourceBackdrop.children) {
    if (span.offsetTop + span.offsetHeight > sourceArea.scrollTop + pad) return Number(span.dataset.s);
  }
  return 0;
}

/**
 * ソースの位置の行を、入力欄の一番上に表示する。
 * @param {number} a_pos ソースの中の文字の位置
 */
function scrollSourceToTop(a_pos) {
  const pad = parseFloat(getComputedStyle(sourceArea).paddingTop) || 0;
  sourceArea.scrollTop = Math.max(0, sourceLineTop(a_pos) - pad);
  sourceBackdrop.scrollTop = sourceArea.scrollTop;
}

/**
 * ソースの位置が見えていなければ、見える位置（上から 3 分の 1 あたり）までスクロールする（検索で使う）。
 * @param {number} a_pos ソースの中の文字の位置
 */
function revealSourcePosition(a_pos) {
  const top = sourceLineTop(a_pos);
  const view = sourceArea.clientHeight;
  if (top < sourceArea.scrollTop + 20 || top > sourceArea.scrollTop + view - 60) {
    sourceArea.scrollTop = Math.max(0, top - view / 3);
  }
  sourceBackdrop.scrollTop = sourceArea.scrollTop;
}

/**
 * 入力欄の一部を置き換える。入力欄の「元に戻す」（Ctrl+Z）で戻せるよう、入力欄への入力として行う
 * （置換で使う。フォーカスは元の場所に戻す）。
 * @param {number} a_start 置き換える範囲の始まり
 * @param {number} a_end 置き換える範囲の終わり
 * @param {string} a_text 置き換える文字
 */
function replaceSourceRange(a_start, a_end, a_text) {
  const active = document.activeElement;
  sourceArea.focus();
  sourceArea.setSelectionRange(a_start, a_end);
  if (a_text) document.execCommand('insertText', false, a_text);
  else document.execCommand('delete');
  if (active && active !== sourceArea) active.focus();
}

// 入力欄を編集したら未保存にし、アウトラインと検索の色を作り直す。スクロールは後ろの要素にも合わせる
sourceArea.addEventListener('input', () => {
  setDirty(true);
  scheduleBackup();
  sourceMarks = { matches: [], current: null };
  sourceBackdropStale = true;
  sourceBackdrop.textContent = '';
  scheduleOutline();
  findEngine.onDocumentChanged();
});
sourceArea.addEventListener('scroll', () => { sourceBackdrop.scrollTop = sourceArea.scrollTop; });

// ソースモードの右クリック：「ページトップに戻る」（一番上）、切り取り・コピー・貼り付け・すべて選択、「フォルダを表示」
// 「アウトラインを表示」と、「Markdownモードに切り替え」（mde と同じ）
sourceArea.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const hasSelection = sourceArea.selectionStart !== sourceArea.selectionEnd;
  showMenu(e.clientX, e.clientY, [
    { label: t('ページトップに戻る'), run: () => scrollToPageTop() },
    null,
    { label: t('切り取り'), key: 'Ctrl+X', disabled: !hasSelection, run: () => document.execCommand('cut') },
    { label: t('コピー'), key: 'Ctrl+C', disabled: !hasSelection, run: () => document.execCommand('copy') },
    { label: t('貼り付け'), key: 'Ctrl+V', run: () => pasteIntoSource() },
    null,
    { label: t('すべて選択'), key: 'Ctrl+A', run: () => sourceArea.select() },
    null,
    ...paneMenuItems(),
    null,
    { label: t('Markdownモードに切り替え'), run: () => setSourceMode(false) },
  ], (a_item) => a_item.run());
});

/**
 * 右クリックの「ページトップに戻る」：文書の先頭を表示し、カーソルも先頭に置く（mde と同じ。カーソルを置かないと、
 * 続けて文字を打った時に元の位置へ戻ってしまうため）。ソースモードでは入力欄の先頭。
 */
function scrollToPageTop() {
  if (state.sourceMode) {
    sourceArea.focus();
    sourceArea.setSelectionRange(0, 0);
    sourceArea.scrollTop = 0;
    sourceBackdrop.scrollTop = 0;
    return;
  }
  editor.focus();
  editor.setCaret({ index: 0, offset: 0 });
  $('editor-wrap').scrollTop = 0;
}

/** ソースモードの右クリックの「貼り付け」：クリップボードの文字を、そのまま入力欄に貼る（元に戻せるよう、入力として入れる）。 */
async function pasteIntoSource() {
  let text;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    alert(t('クリップボードを読み取れませんでした。Ctrl+V で貼り付けてください。'));
    return;
  }
  sourceArea.focus();
  if (text) document.execCommand('insertText', false, text);
}

/** ソースモードのアウトライン：ソースの見出しの行（# で始まる行。コードブロックの中は除く）の一覧。 */
function buildSourceOutline() {
  const entries = [];
  const text = sourceArea.value;
  let pos = 0;
  let fence = null;
  for (const line of text.split('\n')) {
    const start = pos;
    pos += line.length + 1;
    const f = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const h = line.match(/^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/);
    if (!h) continue;
    entries.push({
      level: h[1].length,
      text: (h[2] || '').trim(),
      jump: () => {
        sourceArea.focus();
        sourceArea.setSelectionRange(start, start);
        scrollSourceToTop(start);
      },
    });
  }
  renderOutline(entries);
}

/**
 * まとまりの位置の一覧から、ソースの位置を含むまとまりの番号を探す。
 * @param {{start: number}[]} a_positions 各まとまりのソースの中の位置（文書の順）
 * @param {number} a_offset ソースの中の位置
 * @returns {number} まとまりの番号（無ければ -1）
 */
function blockIndexAt(a_positions, a_offset) {
  let found = -1;
  for (let i = 0; i < a_positions.length; i++) {
    if (a_positions[i].start <= a_offset) found = i;
    else break;
  }
  return found;
}

/**
 * ソースモードと Markdown モードを切り替える。未保存の印はそのまま残す。
 *  - ソースモードへ：今の内容を Markdown にして入力欄に表示する。カーソルのあったまとまりの先頭にカーソルを置き、
 *    一番上に見えていたまとまりを、入力欄でも一番上に表示する。
 *  - Markdown モードへ：入力欄の内容が変わっていれば、その内容で読み直す（変わっていなければ、元に戻すの履歴も
 *    そのまま残る）。カーソルと表示の位置は、入力欄で見ていた行のまとまりに合わせる。
 * @param {boolean} a_on ソースモードにするか
 */
function setSourceMode(a_on) {
  if (state.sourceMode === a_on) return;
  const wrap = $('editor-wrap');
  if (a_on) {
    const result = editor.serialize();
    const blocks = [...$('doc').children];
    const caret = editor.getCaret();
    const caretEl = caret ? blocks[caret.index] : null;
    const caretPos = result.positions.find((p) => p.el === caretEl);
    const wrapTop = wrap.getBoundingClientRect().top;
    const topPos = result.positions.find((p) => p.el.getBoundingClientRect().bottom > wrapTop + 1);
    state.sourceMode = true;
    document.body.classList.add('source-mode');
    // 入力欄のスクロールバーの幅（文字を書く幅を Markdown モードとそろえるため。app.css の --source-side）
    $('source-wrap').style.setProperty('--source-scrollbar', `${sourceArea.offsetWidth - sourceArea.clientWidth}px`);
    setSourceText(result.text);
    sourcePositions = result.positions;
    sourceArea.focus();
    const at = caretPos ? caretPos.start : 0;
    sourceArea.setSelectionRange(at, at);
    if (topPos) scrollSourceToTop(topPos.start);
    buildOutline();
  } else {
    const text = sourceArea.value;
    const caretOffset = sourceArea.selectionStart;
    const topOffset = sourceTopVisibleOffset();
    const changed = text !== sourceOriginal || sourceNeedsReload;
    state.sourceMode = false;
    document.body.classList.remove('source-mode');
    let positions = sourcePositions;
    if (changed) {
      const wasDirty = state.dirty;
      editor.load(text);
      if (wasDirty) setDirty(true);
      positions = editor.serialize().positions;
    }
    buildOutline();
    const blocks = positions.map((p) => p.el);
    // 先にカーソルを置く（カーソルを置くと、その位置まで表示が動くため）。その後で、入力欄の一番上に見えていた
    // まとまりを、一番上に表示する（ソースモードへ切り替えた時と同じ順）
    editor.focus();
    const ci = blockIndexAt(positions, caretOffset);
    if (ci >= 0) editor.setCaret({ index: [...$('doc').children].indexOf(blocks[ci]), offset: 0 });
    const top = blockIndexAt(positions, topOffset);
    if (top >= 0) blocks[top].scrollIntoView({ block: 'start' });
    else wrap.scrollTop = 0;
  }
  findEngine.onDocumentLoaded();
}

// ---- 検索と置換（find.js）---------------------------------------------------------
const findEngine = new FindEngine({
  editor,
  doc: $('doc'),
  folder: folderView,
  currentPath: () => state.path,
  folderFiles,
  openFile,
  replaceCurrentMarkdown,
  setPendingText,
  setOutlineMarks,
  currentMarkdown,
  source: {
    active: () => state.sourceMode,
    area: sourceArea,
    highlight: (a_matches, a_current) => highlightSource(a_matches, a_current),
    reveal: (a_pos) => revealSourcePosition(a_pos),
    replaceRange: (a_start, a_end, a_text) => replaceSourceRange(a_start, a_end, a_text),
  },
  postToWindow: (a_update) => {
    if (host) send({ cmd: 'findUpdate', ...a_update });
    else findUpdates.push(a_update); // ブラウザ単体の自動テスト用
  },
});
/** ブラウザ単体の自動テストで、ウィンドウへ送るはずだった表示の更新を記録する。 */
const findUpdates = [];
/** 検索と置換のウィンドウを開く（ホスト側の dialog\FindReplaceWindow。開いていれば前に出す）。編集領域（ソースモードでは
 * 入力欄）で文字列を範囲選択していれば、その文字列を検索する文字列に入れて開く（selectedTextForFind）。 */
function openFindWindow() {
  send({ cmd: 'openFind', text: selectedTextForFind() });
}
/**
 * 検索と置換のウィンドウを開く時に、検索する文字列に入れる文字列（編集領域・ソースモードの入力欄で範囲選択している文字列）。
 * 選択していない時・複数行にまたがる時は ''（検索する文字列の入力欄は1行のため。入力欄は前回の内容のままにする）。
 * @returns {string}
 */
function selectedTextForFind() {
  let text = '';
  if (state.sourceMode) {
    text = sourceArea.value.slice(sourceArea.selectionStart, sourceArea.selectionEnd);
  } else {
    const sel = getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && $('doc').contains(sel.getRangeAt(0).commonAncestorContainer)) {
      text = sel.toString();
    }
  }
  return /[\r\n]/.test(text) ? '' : text;
}

// ---- コマンド ---------------------------------------------------------------
/**
 * 文書を表示し、未保存の印を消して、アウトラインを作り直す。
 * @param {string} a_markdown 文書の全体（新規は ''）
 */
function loadDocument(a_markdown) {
  editor.load(a_markdown);
  setDirty(false);
  if (state.sourceMode) {
    // ソースモードでは、入力欄にも同じ内容を表示する
    setSourceText(a_markdown);
    buildOutline();
    sourceArea.focus();
    return;
  }
  buildOutline();
  editor.focus();
}
/** 新規：新しいウィンドウを開く（今のウィンドウの内容はそのまま）。 */
function doNew() {
  send({ cmd: 'newWindow' });
}
/**
 * メニューからファイル・フォルダを開く時（開く・最近使ったファイル・フォルダを開く・最近使ったフォルダ）に、
 * 新しいウィンドウで開くか。フォルダを開いている時や、ファイルを開いている・何か書いてある時は、今の内容を
 * 残したまま別のウィンドウで開く。何も書いていない新規のウィンドウなら、このウィンドウで開く。
 * @returns {boolean}
 */
function opensInNewWindow() {
  return folderView.isOpen || !!state.path || '' !== currentMarkdown().trim();
}
/** 開く：ホストにファイルを開くダイアログを出してもらう（opensInNewWindow なら、選んだファイルを新しいウィンドウで
 * 開く。このウィンドウで開く時は、未保存の変更があれば先に確認する）。 */
function doOpen() {
  if (opensInNewWindow()) { send({ cmd: 'open', newWindow: true }); return; }
  if (mustConfirmDiscard() && !confirm(t('保存されていない変更があります。破棄して別のファイルを開きますか？'))) return;
  send({ cmd: 'open' });
}
/**
 * 保存：内容を Markdown にしてホストに渡す。新規の文書は「名前を付けて保存」になる。
 * 保存が終わると、ホストから saved が届く。
 * @param {boolean} a_saveAs 名前を付けて保存か
 */
function doSave(a_saveAs) {
  if (state.sourceMode) {
    // ソースモード：入力欄の内容をそのまま保存する（saved を受け取った時に、編集部分も読み直す）
    state.pendingSave = null;
    const text = sourceArea.value;
    send({ cmd: 'save', markdown: text, saveAs: !!a_saveAs || !state.path, images: imageSourcesIn(text) });
    return;
  }
  const result = editor.serialize();
  state.pendingSave = result;
  send({ cmd: 'save', markdown: result.text, saveAs: !!a_saveAs || !state.path, images: editor.collectImageSources() });
}

/** PDF に書き出し中か（書き出しが終わるまで、次の書き出しを受け付けない）。 */
let exportingPdf = false;

/**
 * PDF に書き出す（mde のメニュー「PDFに書き出し…」）。今の内容（ソースモードなら入力欄の内容）を印刷用の要素
 * （#print-doc。見た目は app.css の @media print）に表示し、画像を読み終えてから、ホストに書き出してもらう
 * （保存先を選ぶダイアログ・A4・余白はホストが行う。Program.cs の ExportPdfAsync）。終わると pdfExported が届く。
 */
async function doExportPdf() {
  if (exportingPdf) return;
  const printDoc = $('print-doc');
  const markdown = currentMarkdown();
  printDoc.innerHTML = markdown ? parseBlocks(markdown).map(renderBlock).join('') : '';
  for (const box of printDoc.querySelectorAll('input')) box.disabled = true;
  linkPrintHeadings(printDoc);
  if (!host) {
    window.print(); // ブラウザ単体（動作確認用）
    printDoc.replaceChildren();
    return;
  }
  exportingPdf = true;
  await Promise.all([...printDoc.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((resolve) => {
    img.addEventListener('load', resolve, { once: true });
    img.addEventListener('error', resolve, { once: true });
  }))));
  send({ cmd: 'exportPdf', name: state.name });
}

/**
 * 印刷用の文書の「#見出し」のリンクを、PDF の中で見出しへ移動できるようにする。リンク先の見出しに id を付け、
 * リンクをその id にする（Chromium が PDF の中の移動先を作る。編集画面と同じく findHeading で見出しを探す）。
 * リンク先の見出しが無いリンクはそのまま。
 * @param {HTMLElement} a_printDoc 印刷用の文書（#print-doc）
 */
function linkPrintHeadings(a_printDoc) {
  const headings = [...a_printDoc.querySelectorAll(':scope > :is(h1, h2, h3, h4, h5, h6)')];
  for (const a of a_printDoc.querySelectorAll('a[href^="#"]')) {
    const h = findHeading(headings, a.getAttribute('href').slice(1));
    if (!h) continue;
    if (!h.id) h.id = `mdew-heading-${headings.indexOf(h) + 1}`;
    a.setAttribute('href', `#${h.id}`);
  }
}

/** メニューのボタン（data-cmd 属性）とコマンドの対応。 */
const commands = {
  new: doNew,
  open: doOpen,
  save: () => doSave(false),
  saveAs: () => doSave(true),
  openFolder: () => doOpenFolder(true),
  saveAll: doSaveAll,
  find: openFindWindow,
  exportPdf: doExportPdf,
  pdfMargin: () => send({ cmd: 'pdfMargin' }), // 余白の設定（ホスト側の dialog\PdfMarginDialog）
  clearRecent: () => send({ cmd: 'clearRecent' }),
  clearRecentFolders: () => send({ cmd: 'clearRecentFolders' }),
  close: () => send({ cmd: 'close' }), // このウィンドウを閉じる（保存していない変更があれば、ホストが確認する）
  toggleFolder: () => document.body.classList.toggle('no-folderpane'),
  linkModeCtrl: () => setLinkNeedsCtrl(true),
  linkModeClick: () => setLinkNeedsCtrl(false),
  pdfRepeatHeader: () => setPdfRepeatHeader(!pdfRepeatHeader),
  toggleOutline: () => togglePane('no-outline'),
  toggleStatusbar: () => togglePane('no-statusbar'),
  softBreakSource: () => setSoftBreakMode(false),
  softBreakJoin: () => setSoftBreakMode(true),
  docWidthLimited: () => setFullWidth(false),
  docWidthFull: () => setFullWidth(true),
  docStyleGithub: () => setDocStyle('github'),
  docStyleVscode: () => setDocStyle('vscode'),
  // テーマ（ライト・ダーク）は、ホストが決める（Windows の設定に合わせる時もあるため。Theme.cs）
  themeSystem: () => send({ cmd: 'setTheme', mode: 'system' }),
  themeLight: () => send({ cmd: 'setTheme', mode: 'light' }),
  themeDark: () => send({ cmd: 'setTheme', mode: 'dark' }),
  // 言語は、ホストが保存して、すべてのウィンドウに知らせる（language）。ブラウザ単体（動作確認用）では、この画面だけ切り替える
  languageJa: () => (host ? send({ cmd: 'setLanguage', lang: 'ja' }) : applyLanguage('ja')),
  languageEn: () => (host ? send({ cmd: 'setLanguage', lang: 'en' }) : applyLanguage('en')),
  textColorSharp: () => setTextColor('sharp'),
  textColorSoft: () => setTextColor('soft'),
  toggleSource: () => setSourceMode(!state.sourceMode),
  zoomIn: () => changeZoom(nextZoomLevel(1)),
  zoomOut: () => changeZoom(nextZoomLevel(-1)),
  zoomReset: () => changeZoom(1),
  about: () => send({ cmd: 'about' }), // バージョン情報のウィンドウ（ホスト側の dialog\AboutWindow）
  // Readme を開く（実行フォルダの README.md を新しいウィンドウで開く。ホスト側の OpenReadme）
  readme: () => send({ cmd: 'openReadme' }),
};
document.querySelectorAll('#menubar button[data-cmd]').forEach((b) =>
  b.addEventListener('click', () => commands[b.dataset.cmd]()));

// ---- アウトライン・ステータスバーの表示の切り替え（次回起動時も同じにする）---------
/** 表示しないペインを body に付けるクラス名の一覧（localStorage に保存するキー）。 */
const HIDDEN_PANES_KEY = 'hiddenPanes';
/** 表示を切り替えられるペイン（body に付けるクラス名。付いている時は表示しない）。 */
const PANE_CLASSES = ['no-outline', 'no-statusbar'];

/**
 * ペインの表示・非表示を切り替えて、次回起動時のために保存する（WebView2 の localStorage）。
 * @param {string} a_class body に付けるクラス名（no-outline：アウトライン、no-statusbar：ステータスバー）
 */
function togglePane(a_class) {
  document.body.classList.toggle(a_class);
  try {
    const hidden = PANE_CLASSES.filter((c) => document.body.classList.contains(c));
    localStorage.setItem(HIDDEN_PANES_KEY, JSON.stringify(hidden));
  } catch {
    // 保存できなくても動作には影響しない（次回はすべて表示になるだけ）
  }
}
/**
 * ペインが表示されているか（メニューの ✓ に使う）。
 * @param {string} a_class body に付けるクラス名
 * @returns {boolean}
 */
function isPaneVisible(a_class) {
  return !document.body.classList.contains(a_class);
}
/**
 * ステータスバーの「フォルダを隠す／表示」「アウトラインを隠す／表示」（mde と同じ）・「ソースモードに切替／Markdownモードに切替」
 * のボタンの文字を、今の表示に合わせる。
 * body のクラス（no-folderpane・no-outline・source-mode）が変わるたびに呼ばれる（下の MutationObserver）。
 */
function updatePaneButtons() {
  $('status-folder').textContent = isPaneVisible('no-folderpane') ? t('フォルダを隠す') : t('フォルダを表示');
  $('status-outline').textContent = isPaneVisible('no-outline') ? t('アウトラインを隠す') : t('アウトラインを表示');
  $('status-source').textContent = document.body.classList.contains('source-mode') ? t('Markdownを表示') : t('ソースを表示');
}
for (const [id, cmd] of [['status-folder', 'toggleFolder'], ['status-outline', 'toggleOutline'], ['status-source', 'toggleSource']]) {
  // mousedown で既定の動作を止めて、編集中のカーソル位置を保つ
  $(id).addEventListener('mousedown', (e) => e.preventDefault());
  $(id).addEventListener('click', () => commands[cmd]());
}
new MutationObserver(updatePaneButtons).observe(document.body, { attributes: true, attributeFilter: ['class'] });
// 前回の表示・非表示を復元する。初めて起動した時は、アウトライン・ステータスバーを表示しない（mde と同じ。FIRST_RUN）
try {
  if (FIRST_RUN) localStorage.setItem(HIDDEN_PANES_KEY, JSON.stringify(PANE_CLASSES));
  const hidden = JSON.parse(localStorage.getItem(HIDDEN_PANES_KEY) || '[]');
  for (const c of hidden) if (PANE_CLASSES.includes(c)) document.body.classList.add(c);
} catch {
  // 読み込めなければ、すべて表示のまま
}

// ---- 段落中の改行の表示（mde のメニュー「表示」→「段落中の改行」と同じ。次回起動時も同じにする）----
/** localStorage に保存するキー（値は 'join'：空行が入るまで改行しない、'source'：ソースの通りに改行する）。 */
const SOFT_BREAK_KEY = 'softBreakMode';
/** 段落中の改行を、空行が入るまで改行しない表示にしているか（true が既定。false：ソースの通りに改行する）。 */
let joinSoftBreaks = true;

/**
 * 段落中の改行（空行を挟まない、ソースの単純な改行）の表示を切り替える。
 * 表示中の文書は、いったん Markdown に書き出してから読み直して反映する（mde と同じ方法）。
 * 未保存の印はそのまま残し、表示の位置（スクロール）も保つ。元に戻す（Ctrl+Z）の履歴は消える。
 * 保存する内容は、どちらの表示でも変わらない（改行は改行のまま保存する）。
 * @param {boolean} a_join true：空行が入るまで改行しない、false：ソースの通りに改行する
 */
function setSoftBreakMode(a_join) {
  if (joinSoftBreaks === a_join) return;
  joinSoftBreaks = a_join;
  try {
    localStorage.setItem(SOFT_BREAK_KEY, a_join ? 'join' : 'source');
  } catch {
    // 保存できなくても動作には影響しない（次回は既定の表示になるだけ）
  }
  if (state.sourceMode) {
    // ソースモード中は設定だけを変え、Markdown モードに戻る時に反映する（mde と同じ）
    setJoinSoftBreaks(a_join);
    sourceNeedsReload = true;
    return;
  }
  const markdown = editor.serialize().text;
  const wasDirty = state.dirty;
  const wrap = $('editor-wrap');
  const scrollTop = wrap.scrollTop;
  setJoinSoftBreaks(a_join);
  loadDocument(markdown);
  if (wasDirty) setDirty(true);
  wrap.scrollTop = scrollTop;
}
// 前回の表示を復元する（最初の文書を読み込む前に設定する）
try {
  // 保存されていなければ既定（空行が入るまで改行しない）
  joinSoftBreaks = 'source' !== localStorage.getItem(SOFT_BREAK_KEY);
} catch {
  // 読み込めなければ既定（空行が入るまで改行しない）のまま
}
setJoinSoftBreaks(joinSoftBreaks);

// ---- 本文の幅（読みやすい幅（最大 884px）か、編集ペインの幅いっぱいか。次回起動時も同じにする）--------
/** localStorage に保存するキー（値は 'full'：編集ペインの幅に合わせる、'limited'：読みやすい幅にする）。 */
const DOC_WIDTH_KEY = 'docWidth';
/** 本文を編集ペインの幅いっぱいに広げているか（false が既定：最大 884px で中央に置く）。 */
let fullWidth = false;

/**
 * 本文の幅を切り替える（app.css の body.full-width）。広い表も、本文の幅に合わせて広く表示される。
 * 文書の中の今見ている位置は保つ。
 * @param {boolean} a_full true：編集ペインの幅に合わせる、false：読みやすい幅（最大 884px）にする
 */
function setFullWidth(a_full) {
  const wrap = $('editor-wrap');
  const ratio = wrap.scrollHeight > wrap.clientHeight ? wrap.scrollTop / (wrap.scrollHeight - wrap.clientHeight) : 0;
  fullWidth = a_full;
  document.body.classList.toggle('full-width', a_full);
  if (wrap.scrollHeight > wrap.clientHeight) wrap.scrollTop = ratio * (wrap.scrollHeight - wrap.clientHeight);
  try {
    localStorage.setItem(DOC_WIDTH_KEY, a_full ? 'full' : 'limited');
  } catch {
    // 保存できなくても動作には影響しない（次回は既定の幅になるだけ）
  }
}
// 前回の幅を復元する。初めて起動した時は、編集ペインの幅に合わせる（mde と同じ。FIRST_RUN）
try {
  if (FIRST_RUN || 'full' === localStorage.getItem(DOC_WIDTH_KEY)) setFullWidth(true);
} catch {
  // 読み込めなければ既定（読みやすい幅）のまま
}

// ---- 表示スタイル（GitHubスタイルか、VSCodeスタイルか。次回起動時も同じにする）-----------------------
/** localStorage に保存するキー（値は 'github' か 'vscode'）。 */
const DOC_STYLE_KEY = 'docStyle';
/** 今の表示スタイル（'github'（既定）か 'vscode'）。 */
let docStyle = 'github';

/**
 * 文書の見た目を切り替える（app.css の body.style-vscode）。GitHubスタイルは今までの見た目、VSCodeスタイルは
 * Visual Studio Code の Markdown のプレビューに似せた見た目。ソースモード・PDF への書き出しも同じ見た目になる。
 * 文字の大きさ・行の間隔が変わるので、文書の中の今見ている位置（割合）は保つ。
 * @param {string} a_style 'github' か 'vscode'
 */
function setDocStyle(a_style) {
  const wrap = $('editor-wrap');
  const ratio = wrap.scrollHeight > wrap.clientHeight ? wrap.scrollTop / (wrap.scrollHeight - wrap.clientHeight) : 0;
  docStyle = 'vscode' === a_style ? 'vscode' : 'github';
  document.body.classList.toggle('style-vscode', 'vscode' === docStyle);
  if (wrap.scrollHeight > wrap.clientHeight) wrap.scrollTop = ratio * (wrap.scrollHeight - wrap.clientHeight);
  try {
    localStorage.setItem(DOC_STYLE_KEY, docStyle);
  } catch {
    // 保存できなくても動作には影響しない（次回は既定の GitHubスタイルになるだけ）
  }
}
// 前回の表示スタイルを復元する
try {
  if ('vscode' === localStorage.getItem(DOC_STYLE_KEY)) setDocStyle('vscode');
} catch {
  // 読み込めなければ既定（GitHubスタイル）のまま
}

// ---- 文字の色（くっきりした色か、目にやさしい色か。次回起動時も同じにする）---------------------------
/** localStorage に保存するキー（値は 'sharp' か 'soft'）。 */
const TEXT_COLOR_KEY = 'textColor';
/** 今の文字の色（'sharp'（既定）：くっきりした色、'soft'：目にやさしい色）。 */
let textColor = 'sharp';

/**
 * 文字の色を切り替える（app.css の body.text-soft）。くっきりした色はほぼ黒（#1c1c1c）、目にやさしい色は少し薄い
 * 灰色（#333333）。本文・ソースモード・メニュー・ステータスバー等の文字の色がまとめて変わる。メニューバーの
 * メニュー（ホスト側）は、開く時に今の色を渡す（showBarMenu の textColor）。
 * @param {string} a_color 'sharp' か 'soft'
 */
function setTextColor(a_color) {
  textColor = 'soft' === a_color ? 'soft' : 'sharp';
  document.body.classList.toggle('text-soft', 'soft' === textColor);
  try {
    localStorage.setItem(TEXT_COLOR_KEY, textColor);
  } catch {
    // 保存できなくても動作には影響しない（次回は既定のくっきりした色になるだけ）
  }
}
// 前回の文字の色を復元する。初めて起動した時は、目にやさしい色にする（mde と同じ。FIRST_RUN）
try {
  if (FIRST_RUN || 'soft' === localStorage.getItem(TEXT_COLOR_KEY)) setTextColor('soft');
} catch {
  // 読み込めなければ既定（くっきりした色）のまま
}

// ---- 表示倍率（mde のステータスバーの「－」「100%」「＋」と同じ。次回起動時も同じにする）----------
/** localStorage に保存するキー（値は倍率。1 が 100%）。 */
const ZOOM_KEY = 'zoom';
/**
 * 選べる倍率（小さい順。mde と同じ。拡大・縮小はこの中の隣の倍率に移る）。倍率によっては（80%・60% 等）、
 * 入力位置のカーソル（縦線）が画面のピクセルの境目に来る位置（行の先頭等）で消えてしまうため、カーソルが
 * 消えないことを確かめた倍率だけにする。
 */
const ZOOM_LEVELS = [0.48, 0.57, 0.69, 0.83, 1, 1.2, 1.44, 1.72, 2.07, 2.48];
/** 倍率の範囲（ZOOM_LEVELS の最小・最大）。 */
const ZOOM_MIN = ZOOM_LEVELS[0];
const ZOOM_MAX = ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
/** 今の表示倍率（1 が 100%）。 */
let zoomLevel = 1;

/**
 * 倍率を ZOOM_LEVELS の中で一番近いものにそろえる（以前の版で保存した 80% 等の倍率も、選べる倍率にする）。
 * @param {number} a_level 倍率（1 が 100%）
 * @returns {number} ZOOM_LEVELS の中で一番近い倍率
 */
function snapZoomLevel(a_level) {
  return ZOOM_LEVELS.reduce((a, b) => (Math.abs(b - a_level) < Math.abs(a - a_level) ? b : a));
}

/**
 * 今の倍率の隣の倍率（ZOOM_LEVELS の中で、今より1つ大きい・小さいもの）を返す。端なら今の倍率のまま。
 * @param {number} a_dir 1 なら拡大、-1 なら縮小
 * @returns {number} 隣の倍率
 */
function nextZoomLevel(a_dir) {
  const i = ZOOM_LEVELS.indexOf(snapZoomLevel(zoomLevel)) + a_dir;
  return ZOOM_LEVELS[Math.max(0, Math.min(ZOOM_LEVELS.length - 1, i))];
}

/**
 * 文書の表示倍率を変える（文書の部分だけ。メニュー・アウトライン等は変えない）。Markdown の表示は文書全体
 * （文字・画像・余白）を拡大・縮小し（app.css の #doc の zoom）、ソースモードは文字の大きさを変える。
 * 編集ペインの一番上に見えている行は動かさない（captureZoomAnchor）。
 * @param {number} a_level 倍率（1 が 100%。ZOOM_LEVELS の中で一番近いものにそろえる）
 */
function setZoom(a_level) {
  const level = snapZoomLevel(a_level);
  if (level === zoomLevel) return;
  const anchor = captureZoomAnchor();
  const scale = level / zoomLevel;
  zoomLevel = level;
  document.documentElement.style.setProperty('--zoom', String(level));
  restoreZoomAnchor(anchor, scale);
  try {
    localStorage.setItem(ZOOM_KEY, String(level));
  } catch {
    // 保存できなくても動作には影響しない（次回は 100% になるだけ）
  }
}
/** 拡大・縮小した時に、今の表示倍率をウィンドウの中央に表示する要素（app.css の #zoom-toast。showZoomToast）。 */
const zoomToast = document.createElement('div');
zoomToast.id = 'zoom-toast';
zoomToast.setAttribute('aria-hidden', 'true');
document.body.appendChild(zoomToast);
/** zoomToast を消すタイマー。 */
let zoomToastTimer = 0;

/**
 * 今の表示倍率を、ウィンドウの中央に大きく表示する（1秒ほど表示したら消える。続けて拡大・縮小した時は、表示し直して
 * また1秒ほど表示する）。
 */
function showZoomToast() {
  zoomToast.textContent = `${Math.round(zoomLevel * 100)}%`;
  zoomToast.classList.add('show');
  clearTimeout(zoomToastTimer);
  zoomToastTimer = setTimeout(() => zoomToast.classList.remove('show'), 1000);
}

/**
 * 利用者の操作（メニュー・キー・Ctrl+マウスホイール）で表示倍率を変え、今の倍率をウィンドウの中央に表示する
 * （倍率が変わらない時、例えばもう一番大きい時も表示する）。
 * @param {number} a_level 倍率（1 が 100%）
 */
function changeZoom(a_level) {
  setZoom(a_level);
  showZoomToast();
}

/**
 * 表示倍率を変える直前に、編集ペインの一番上に見えている行を覚えておく（倍率を変えても、その行が動かないように
 * する。restoreZoomAnchor）。倍率を変えると折り返しの位置も変わるため、行の中の文字の位置で覚えておく。
 * @returns {object|null} 覚えておいた位置（restoreZoomAnchor に渡す）
 */
function captureZoomAnchor() {
  if (state.sourceMode) {
    // ソースモード：一番上に見えている行（後ろの要素の、1行に1つの span）と、そのどのくらいが上にスクロールされているか
    if (0 === sourceArea.scrollTop) return null;
    ensureSourceBackdrop();
    const top = sourceArea.scrollTop + (parseFloat(getComputedStyle(sourceArea).paddingTop) || 0);
    for (const span of sourceBackdrop.children) {
      if (span.offsetTop + span.offsetHeight > top) {
        return { span, fraction: span.offsetHeight > 0 ? Math.max(0, (top - span.offsetTop) / span.offsetHeight) : 0 };
      }
    }
    return null;
  }
  const wrap = $('editor-wrap');
  const wrapTop = wrap.getBoundingClientRect().top;
  // 上端にかかっている（か、上端のすぐ下にある）ブロック
  const block = [...$('doc').children].find((el) => el.getBoundingClientRect().bottom > wrapTop + 1);
  if (!block) return null;
  const br = block.getBoundingClientRect();
  // ブロックの上端が見えている時は、そのブロックの上端の位置（上端からの距離）を覚えておく
  if (br.top >= wrapTop) return { el: block, offset: br.top - wrapTop };
  // ブロックの途中が上端にある時は、上端の行の文字の位置を覚えておく（横はブロックの真ん中。短い行なら行の末尾になる）
  const range = document.caretRangeFromPoint(br.left + br.width / 2, wrapTop + 1);
  const rect = range && block.contains(range.startContainer) ? range.getBoundingClientRect() : null;
  if (rect && rect.height > 0 && Math.abs(rect.top - wrapTop) < rect.height * 2) {
    return { range, offset: rect.top - wrapTop };
  }
  // 行が分からない時（画像の途中等）は、ブロックのどのくらいが上にスクロールされているか
  return { el: block, fraction: br.height > 0 ? (wrapTop - br.top) / br.height : 0 };
}

/**
 * captureZoomAnchor で覚えておいた行が、表示倍率を変えた後も同じ位置に来るようスクロールする。
 * @param {object|null} a_anchor captureZoomAnchor の戻り値
 * @param {number} a_scale 倍率の変化（新しい倍率 ÷ 前の倍率。上端からの距離も同じ割合で変える）
 */
function restoreZoomAnchor(a_anchor, a_scale) {
  if (!a_anchor) return;
  if (a_anchor.span) {
    if (!a_anchor.span.isConnected) return;
    const pad = parseFloat(getComputedStyle(sourceArea).paddingTop) || 0;
    sourceArea.scrollTop = Math.max(0, a_anchor.span.offsetTop + a_anchor.fraction * a_anchor.span.offsetHeight - pad);
    sourceBackdrop.scrollTop = sourceArea.scrollTop;
    return;
  }
  const wrap = $('editor-wrap');
  const wrapTop = wrap.getBoundingClientRect().top;
  let delta;
  if (a_anchor.range) {
    if (!a_anchor.range.startContainer.isConnected) return;
    delta = a_anchor.range.getBoundingClientRect().top - wrapTop - a_anchor.offset * a_scale;
  } else {
    if (!a_anchor.el.isConnected) return;
    const br = a_anchor.el.getBoundingClientRect();
    delta = undefined !== a_anchor.offset
      ? br.top - wrapTop - a_anchor.offset * a_scale
      : br.top - wrapTop + a_anchor.fraction * br.height;
  }
  wrap.scrollTop += delta;
}

// 前回の倍率を復元する
try {
  const saved = Number(localStorage.getItem(ZOOM_KEY));
  if (saved > 0) setZoom(saved);
} catch {
  // 読み込めなければ 100% のまま
}
// Ctrl+マウスホイールで拡大・縮小する（編集ペインの上で。mde と同じ。タッチパッドの2本指の操作のように少しずつ
// 届く場合は、ホイール半目盛り分（50）たまるごとに隣の倍率に変える）
let zoomWheelDelta = 0;
$('editor-wrap').addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  zoomWheelDelta += e.deltaY;
  if (Math.abs(zoomWheelDelta) < 50) return;
  changeZoom(nextZoomLevel(zoomWheelDelta < 0 ? 1 : -1));
  zoomWheelDelta = 0;
}, { passive: false });

// ---- メニューバーのメニュー（ファイル・表示）----------------------------------
/**
 * メニューバーのメニュー。button はメニューを開くボタン、key は Alt と一緒に押して開くキー、
 * items は項目を返す関数（開くたびに作る。✓ の状態を、その時の表示に合わせるため）。
 * 項目の key はショートカットの表示、checked は ✓ を付けるか、cmd は選んだ時に実行するコマンド（commands）、
 * heading は選べない見出し（下の項目のまとまりの名前。mde のサブメニューの名前に当たる）。
 */
const MENUS = {
  file: {
    button: $('menu-file'),
    key: 'f',
    items: () => [
      { label: t('新規'), key: 'Ctrl+N', cmd: 'new' },
      { label: t('開く'), key: 'Ctrl+O', cmd: 'open' },
      { label: t('フォルダを開く...'), cmd: 'openFolder' },
        null,
      // 最近使ったファイル（mde と同じくサブメニュー。パスはフルパスで表示する）
      {
        label: t('最近使ったファイル'),
        submenu: state.recentFiles.length
          ? [...state.recentFiles.map((p) => ({ label: p, title: p, path: true, run: () => openRecent(p) })), null,
            { label: t('履歴をクリア'), cmd: 'clearRecent' }]
          : [{ label: t('（履歴なし）'), disabled: true }],
      },
      // 最近使ったフォルダ（「フォルダを開く...」で開いたフォルダ。パスはフルパスで表示する）
      {
        label: t('最近使ったフォルダ'),
        submenu: state.recentFolders.length
          ? [...state.recentFolders.map((p) => ({ label: p, title: p, path: true, run: () => openRecentFolder(p) })), null,
            { label: t('履歴をクリア'), cmd: 'clearRecentFolders' }]
          : [{ label: t('（履歴なし）'), disabled: true }],
      },
      null,
      { label: t('保存'), key: 'Ctrl+S', cmd: 'save' },
      { label: t('名前を付けて保存'), key: 'Ctrl+Shift+S', cmd: 'saveAs' },
      { label: t('すべて保存'), cmd: 'saveAll' },
      null,
      { label: t('PDFに書き出し…'), key: 'Ctrl+P', cmd: 'exportPdf' },
      { label: t('PDFの余白を設定…'), cmd: 'pdfMargin' },
      // PDF で表が次のページへ続く時、ページの先頭に表の見出しの行を表示するか（mde と同じ）
      { label: t('表のヘッダ行をページ毎に表示する'), checked: pdfRepeatHeader, cmd: 'pdfRepeatHeader' },
      null,
      { label: t('閉じる'), key: 'Ctrl+W', cmd: 'close' },
    ],
  },
  view: {
    button: $('menu-view'),
    key: 'v',
    items: () => [
      // フォルダビューは「フォルダを開く...」で開いた時だけ表示できる
      {
        label: t('フォルダを表示'),
        checked: folderView.isOpen && isPaneVisible('no-folderpane'),
        disabled: !folderView.isOpen,
        cmd: 'toggleFolder',
      },
      { label: t('アウトラインを表示'), checked: isPaneVisible('no-outline'), cmd: 'toggleOutline' },
      { label: t('ステータスバーを表示'), checked: isPaneVisible('no-statusbar'), cmd: 'toggleStatusbar' },
      null,
      { label: t('ソースモード'), checked: state.sourceMode, cmd: 'toggleSource' },
      null,
      // 表示倍率（mde のステータスバーの「－」「100%」「＋」と同じ）
      { label: t('表示倍率：{0}%', Math.round(zoomLevel * 100)), heading: true },
      { label: t('拡大'), key: 'Ctrl++', cmd: 'zoomIn', disabled: zoomLevel >= ZOOM_MAX },
      { label: t('縮小'), key: 'Ctrl+-', cmd: 'zoomOut', disabled: zoomLevel <= ZOOM_MIN },
      { label: t('100%に戻す'), key: 'Ctrl+0', cmd: 'zoomReset', disabled: 1 === zoomLevel },
      null,
      { label: t('段落中の改行'), heading: true },
      { label: t('ソースの通りに改行する'), checked: !joinSoftBreaks, cmd: 'softBreakSource' },
      { label: t('空行が入るまで改行しない'), checked: joinSoftBreaks, cmd: 'softBreakJoin' },
      null,
      { label: t('本文の幅'), heading: true },
      { label: t('読みやすい幅にする（最大 884px）'), checked: !fullWidth, cmd: 'docWidthLimited' },
      { label: t('編集ペインの幅に合わせる'), checked: fullWidth, cmd: 'docWidthFull' },
      null,
      // リンクの開き方（mde と同じ）
      { label: t('リンクの開き方'), heading: true },
      { label: t('Ctrl+クリックで開く'), checked: linkNeedsCtrl, cmd: 'linkModeCtrl' },
      { label: t('クリックのみで開く'), checked: !linkNeedsCtrl, cmd: 'linkModeClick' },
      null,
      { label: t('文字の色'), heading: true },
      { label: t('くっきりした色'), checked: 'sharp' === textColor, cmd: 'textColorSharp' },
      { label: t('目にやさしい色'), checked: 'soft' === textColor, cmd: 'textColorSoft' },
      null,
      { label: t('表示スタイル'), heading: true },
      { label: t('GitHubスタイル'), checked: 'github' === docStyle, cmd: 'docStyleGithub' },
      { label: t('VSCodeスタイル'), checked: 'vscode' === docStyle, cmd: 'docStyleVscode' },
      null,
      { label: t('テーマ'), heading: true },
      { label: t('Windows の設定に合わせる'), checked: 'system' === themeMode, cmd: 'themeSystem' },
      { label: t('ライト'), checked: 'light' === themeMode, cmd: 'themeLight' },
      { label: t('ダーク'), checked: 'dark' === themeMode, cmd: 'themeDark' },
      null,
      // 画面の文字の言語（mde と同じ。言語の名前は、どちらの言語で表示している時も、その言語の書き方のまま）。
      // 選んだ言語は、ホストが保存して、すべてのウィンドウ・ダイアログに反映する（language）
      { label: t('言語'), heading: true },
      { label: '日本語', checked: 'ja' === uiLanguage, cmd: 'languageJa' },
      { label: 'English', checked: 'en' === uiLanguage, cmd: 'languageEn' },
    ],
  },
  help: {
    button: $('menu-help'),
    key: 'h',
    items: () => [
      { label: t('Readmeを開く'), key: 'F1', cmd: 'readme' },
      null,
      { label: t('バージョン情報'), cmd: 'about' },
    ],
  },
};
/** 開いているメニューの名前（MENUS のキー。開いていなければ null）。 */
let openMenuName = null;
/** ボタンを押した時点で、そのボタンのメニューが開いていたか（メニューは、ボタンの mousedown で先に閉じられるため）。 */
let menuWasOpen = false;

/**
 * メニューを、ボタンの真下に開く（右クリックのメニューと同じ見た目・操作。editor.js の showMenu）。
 * 別のメニューが開いていれば、それは閉じる。
 * @param {string} a_name メニューの名前（MENUS のキー）
 * @param {boolean} [a_keyboard] キーボード（Alt+F 等・左右の矢印キー）で開いたか（最初の項目を選んだ状態で開く）
 */
function showBarMenu(a_name, a_keyboard = false) {
  barMenuMode = false;
  const def = MENUS[a_name];
  const rect = def.button.getBoundingClientRect();
  if (host) {
    // ホストの WPF のメニューで開く（ウィンドウの外まで広がって表示できるように。長いパスの「最近使ったファイル」等も
    // 省略せずに表示する。見た目は右クリックのメニューとそろえてある。Program.cs の ShowWebMenu・WebMenu.xaml）。
    // メニューバーのボタンの名前と位置（並んでいる順）も送る（ホスト側で、メニューを開いている間に別のボタンへ
    // マウスを移した時・左右の矢印キーを押した時に切り替えるため。「検索と置換」のようにメニューを持たないボタンも含める）
    hostMenuItems = new Map();
    const buttons = [...document.querySelectorAll('#menubar > button')].map((b) => {
      const r = b.getBoundingClientRect();
      const name = barButtonName(b);
      // menu：メニューを持つボタンか（ホスト側で、切り替え先がメニューの時は、キーボードの入力先を WebView2 に戻さない）
      return { name, left: r.left, top: r.top, right: r.right, bottom: r.bottom, menu: !!MENUS[name] };
    });
    // textColor：メニューの文字の色を、画面の文字の色（メニュー「表示」→「文字の色」）にそろえる
    const textColorValue = getComputedStyle(document.body).getPropertyValue('--text').trim();
    send({ cmd: 'showMenu', name: a_name, x: rect.left, y: rect.bottom + 2, items: menuItemsForHost(def.items()), buttons,
      keyboard: a_keyboard, textColor: textColorValue });
    openMenuName = a_name;
    def.button.classList.add('menu-open');
    return;
  }
  showMenu(rect.left, rect.bottom + 2, def.items(), (a_item) => (a_item.run ? a_item.run() : commands[a_item.cmd]()),
    { keyboard: a_keyboard, onNavigate: (a_dir) => navigateBar(def.button, a_dir) });
  openMenuName = a_name;
  def.button.classList.add('menu-open');
  // メニューが閉じた（項目を選んだ・外をクリックした・Esc）ことを、メニューの要素が無くなったことで知る
  const menu = document.querySelector('.md-menu');
  new MutationObserver((a_records, a_observer) => {
    if (!menu.isConnected) {
      def.button.classList.remove('menu-open');
      // 矢印キーで「検索と置換」を経由して開いた場合等、入力先がどこにも無ければ、編集領域に戻す
      if (document.activeElement === document.body && !document.querySelector('.md-menu')) editor.focus();
      if (openMenuName === a_name && !document.querySelector('.md-menu')) openMenuName = null;
      a_observer.disconnect();
    }
  }).observe(document.body, { childList: true });
}

/** ホストに開いてもらったメニューの項目（番号 → 項目。選ばれた時に menuSelected で番号が届く）。 */
let hostMenuItems = new Map();

/**
 * メニューの項目を、ホストに送る形にする（選べる項目には番号を付けて、hostMenuItems に覚えておく）。
 * @param {(object|null)[]} a_items 項目（editor.js の showMenu と同じ形。null は区切り線）
 * @returns {(object|null)[]}
 */
function menuItemsForHost(a_items) {
  return a_items.map((item) => {
    if (!item) return null;
    if (item.heading) return { label: item.label, heading: true };
    const out = { label: item.label, key: item.key || '', checked: !!item.checked, disabled: !!item.disabled };
    if (item.title && item.title !== item.label) out.title = item.title;
    if (item.submenu) {
      out.submenu = menuItemsForHost(item.submenu);
    } else {
      out.id = hostMenuItems.size + 1;
      hostMenuItems.set(out.id, item);
    }
    return out;
  });
}

/**
 * メニューバーのボタンの名前（メニューのボタンは MENUS のキー、「検索と置換」等は data-cmd）。
 * @param {HTMLElement} a_button メニューバーのボタン
 * @returns {string}
 */
function barButtonName(a_button) {
  return Object.keys(MENUS).find((n) => MENUS[n].button === a_button) || a_button.dataset.cmd;
}

/**
 * メニューバーで、左右の矢印キーで隣のボタンへ移る（Windows のメニューバーと同じ。端まで来たら反対の端へ）。
 * 移った先がメニューならキーボードで開き、「検索と置換」のようにメニューを持たないボタンなら、選んだ状態にする。
 * @param {HTMLElement} a_from 今のボタン
 * @param {number} a_dir 右が 1、左が -1
 */
function navigateBar(a_from, a_dir) {
  const all = [...document.querySelectorAll('#menubar > button')];
  const next = all[(all.indexOf(a_from) + a_dir + all.length) % all.length];
  const name = barButtonName(next);
  if (MENUS[name]) {
    showBarMenu(name, true);
  } else {
    next.classList.add('menu-open');
    next.focus();
  }
}
// メニューを持たないボタン（「検索と置換」）を矢印キーで選んでいる間：Enter・スペースで実行、左右の矢印キーで隣へ、
// Esc でやめて編集に戻る
document.querySelectorAll('#menubar > button[data-cmd]').forEach((button) => {
  button.addEventListener('blur', () => button.classList.remove('menu-open'));
  button.addEventListener('keydown', (e) => {
    if (!button.classList.contains('menu-open')) return;
    if ('ArrowLeft' === e.key || 'ArrowRight' === e.key) {
      e.preventDefault();
      e.stopPropagation();
      button.blur();
      navigateBar(button, 'ArrowRight' === e.key ? 1 : -1);
    } else if ('Escape' === e.key) {
      e.preventDefault();
      button.blur();
      editor.focus();
    } else if ('Enter' === e.key || ' ' === e.key) {
      e.preventDefault();
      button.blur();
      commands[button.dataset.cmd]();
    }
  });
});
for (const [name, def] of Object.entries(MENUS)) {
  // ボタンを押した時点で開いていたかを、メニューが閉じられる前（window の capture は document より先）に記録する
  window.addEventListener('mousedown', (e) => {
    if (def.button.contains(e.target)) menuWasOpen = openMenuName === name;
  }, true);
  // mousedown で既定の動作を止めて、編集中のカーソル位置を保つ（メニューを閉じた後、そのまま書き続けられるように）
  def.button.addEventListener('mousedown', (e) => e.preventDefault());
  def.button.addEventListener('click', () => {
    if (menuWasOpen) {
      menuWasOpen = false; // 開いていたメニューは mousedown で閉じたので、開き直さない
      return;
    }
    showBarMenu(name);
  });
  // 別のメニューが開いている時は、ボタンにマウスを乗せただけで、そのメニューに切り替える（Windows のメニューと同じ）。
  // ホストのメニュー（WPF）を開いている時の切り替えは、ホスト側が menuSwitch で知らせてくるので、ここでは開かない
  // （ここでも開くと、同じメニューを 2 回開くことになり、開いたメニューがすぐに閉じてしまうことがあるため）
  def.button.addEventListener('mouseenter', () => {
    if ((!host && openMenuName && openMenuName !== name) || barMenuMode) showBarMenu(name);
  });
}
/** メニューを開いている間に、マウスをメニューを持たないボタン（「検索と置換」）へ移したか（その間にマウスを
 * メニューのボタンへ戻したら、そのメニューを開く。Windows のメニューバーと同じ）。 */
let barMenuMode = false;
// メニューを開いている間に「検索と置換」へマウスを移したら、開いているメニューを閉じる
document.querySelectorAll('#menubar > button[data-cmd]').forEach((button) => {
  button.addEventListener('mouseenter', () => {
    if (!openMenuName) return;
    closeMenu();
    barMenuMode = true;
  });
});
// メニューバーの外へマウスを移したら、メニューを開いていない状態に戻る
$('menubar').addEventListener('mouseleave', () => { barMenuMode = false; });

// ショートカット：Ctrl+S 保存、Ctrl+Shift+S 名前を付けて保存、Ctrl+O 開く、Ctrl+N 新規、Ctrl+F 検索と置換、
// Ctrl+P PDFに書き出し、Ctrl+W 閉じる、F1 Readmeを開く、F12 開発者ツール、
// Alt+F「ファイル」・Alt+V「表示」・Alt+H「ヘルプ」のメニュー
window.addEventListener('keydown', (e) => {
  if (e.altKey && !e.ctrlKey && !e.shiftKey) {
    const name = Object.keys(MENUS).find((n) => MENUS[n].key === e.key.toLowerCase());
    if (name) {
      e.preventDefault();
      if (openMenuName !== name) showBarMenu(name, true);
      return;
    }
  }
  // F1：Readme を開く（mde と同じ。検索と置換等のダイアログでの F1 は、ホスト側の Program.Main で受ける）
  if ('F1' === e.key && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); commands.readme(); return; }
  // F12：開発者ツール（画面側の調査・デバッグ用）。ブラウザ用のショートカットは無効にしてあるため、ホストに開いてもらう
  if ('F12' === e.key && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); send({ cmd: 'devTools' }); return; }
  // 検証用：Ctrl+Shift+F12 で IME をオンにする（ホスト側の ForceImeOn 参照）
  if (e.ctrlKey && e.shiftKey && 'F12' === e.key) { e.preventDefault(); send({ cmd: 'imeOn' }); return; }
  // 検証用（Debug ビルドの時だけホストが受け付ける）：Ctrl+Shift+F11 で WebView2 の本体のプロセス、Ctrl+Shift+F10 で画面の
  // プロセスを止めて、画面を作り直して元に戻す処理（Program.cs の RecoverWebView）を確かめる
  if (e.ctrlKey && e.shiftKey && ('F11' === e.key || 'F10' === e.key)) {
    e.preventDefault();
    send({ cmd: 'crashTest', kind: 'F11' === e.key ? 'browser' : 'render' });
    return;
  }
  if (!e.ctrlKey || e.altKey) return;
  // Ctrl+← / Ctrl+→：1つ前・後に開いていたファイルを開く（mde と同じ。文字の上の単語単位の移動の代わり）
  if (('ArrowLeft' === e.key || 'ArrowRight' === e.key) && !e.shiftKey) {
    e.preventDefault();
    navigateFileHistory('ArrowLeft' === e.key ? -1 : 1);
    return;
  }
  // 表示倍率：Ctrl++（日本語キーボードの Ctrl+; も）・Ctrl+-・Ctrl+0（テンキーも）
  if ('+' === e.key || '=' === e.key || ';' === e.key) { e.preventDefault(); commands.zoomIn(); return; }
  if ('-' === e.key) { e.preventDefault(); commands.zoomOut(); return; }
  if ('0' === e.key && !e.shiftKey) { e.preventDefault(); commands.zoomReset(); return; }
  const k = e.key.toLowerCase();
  if ('s' === k) { e.preventDefault(); doSave(e.shiftKey); }
  else if ('o' === k) { e.preventDefault(); doOpen(); }
  else if ('n' === k) { e.preventDefault(); doNew(); }
  else if ('f' === k && !e.shiftKey) { e.preventDefault(); openFindWindow(); }
  else if ('p' === k && !e.shiftKey) { e.preventDefault(); doExportPdf(); }
  else if ('w' === k && !e.shiftKey) { e.preventDefault(); commands.close(); }
});

// ---- 右クリックのメニューの「フォルダを表示」「アウトラインを表示」（mde と同じ）----------------------------
/**
 * 右クリックのメニュー（Markdown モード・ソースモード）の下に加える、ペインの表示の切り替えの項目。
 * @returns {object[]} メニューの項目
 */
function paneMenuItems() {
  return [
    { label: t('フォルダを表示'), checked: folderView.isOpen && isPaneVisible('no-folderpane'), disabled: !folderView.isOpen,
      run: () => commands.toggleFolder() },
    { label: t('アウトラインを表示'), checked: isPaneVisible('no-outline'), run: () => commands.toggleOutline() },
  ];
}

// ---- リンクの開き方（メニュー「表示」→「リンクの開き方」。mde と同じ。次回起動時も同じにする）-----------------
/** localStorage に保存するキー（値は 'ctrl'：Ctrl+クリックで開く、'click'：クリックのみで開く）。 */
const LINK_MODE_KEY = 'linkMode';
/** リンクを開くのに Ctrl+クリックが要るか（既定はクリックのみで開く。mde と同じ）。 */
let linkNeedsCtrl = false;

/**
 * リンクの開き方を変えて、次回起動時のために保存する。
 * @param {boolean} a_ctrl Ctrl+クリックで開くか
 */
function setLinkNeedsCtrl(a_ctrl) {
  linkNeedsCtrl = a_ctrl;
  try {
    localStorage.setItem(LINK_MODE_KEY, a_ctrl ? 'ctrl' : 'click');
  } catch {
    // 保存できなくても動作には影響しない（次回は既定の開き方になるだけ）
  }
}
try {
  linkNeedsCtrl = 'ctrl' === localStorage.getItem(LINK_MODE_KEY);
} catch {
  // 読み込めなければ既定（クリックのみで開く）のまま
}

// ---- PDF の表の見出しの行（メニュー「ファイル」→「表のヘッダ行をページ毎に表示する」。mde と同じ）-------------
/** localStorage に保存するキー（値は 'on'・'off'）。 */
const PDF_REPEAT_HEADER_KEY = 'pdfRepeatHeader';
/** PDF で表が次のページへ続く時、ページの先頭に表の見出しの行を表示するか（既定は表示する。mde と同じ）。 */
let pdfRepeatHeader = true;

/**
 * PDF の表の見出しの行を、ページ毎に表示するかを変えて、次回起動時のために保存する（app.css の body.pdf-no-repeat-header）。
 * @param {boolean} a_on 表示するか
 */
function setPdfRepeatHeader(a_on) {
  pdfRepeatHeader = a_on;
  document.body.classList.toggle('pdf-no-repeat-header', !a_on);
  try {
    localStorage.setItem(PDF_REPEAT_HEADER_KEY, a_on ? 'on' : 'off');
  } catch {
    // 保存できなくても動作には影響しない
  }
}
try {
  if ('off' === localStorage.getItem(PDF_REPEAT_HEADER_KEY)) setPdfRepeatHeader(false);
} catch {
  // 読み込めなければ既定（表示する）のまま
}

// ---- 前・後に開いていたファイル（Ctrl+← / Ctrl+→。mde と同じ）-----------------------------------------------
/** このウィンドウで開いたファイル（開いた順）と、今のファイルの番号。 */
const fileHistory = [];
let fileHistoryIndex = -1;
/** Ctrl+← / Ctrl+→ でファイルを開いているところか（その時は履歴に加えない）。 */
let navigatingFileHistory = false;

/**
 * ファイルを開いた時に、履歴に加える（履歴の途中から別のファイルを開いた時は、それより後ろの履歴を捨てる。ブラウザと同じ）。
 * @param {string|null} a_path 開いたファイル（新規の文書は null）
 */
function recordFileHistory(a_path) {
  if (!a_path || navigatingFileHistory) return;
  if (fileHistoryIndex < fileHistory.length - 1) fileHistory.splice(fileHistoryIndex + 1);
  if (!fileHistory.length || pathKey(fileHistory[fileHistory.length - 1]) !== pathKey(a_path)) fileHistory.push(a_path);
  fileHistoryIndex = fileHistory.length - 1;
}

/**
 * 1つ前（a_step が -1）・後（1）に開いていたファイルを開く（保存していない変更があれば、開くと同じく確認する）。
 * @param {number} a_step -1 か 1
 */
async function navigateFileHistory(a_step) {
  const next = fileHistoryIndex + a_step;
  if (navigatingFileHistory || next < 0 || next >= fileHistory.length) return;
  navigatingFileHistory = true;
  try {
    if (await openFile(fileHistory[next])) fileHistoryIndex = next;
  } finally {
    navigatingFileHistory = false;
  }
}

// ---- 画面の文字の言語（メニュー「表示」→「言語」。mde と同じ。i18n.js）---------------------------------------
/** 今の言語（'ja'・'en'。ホストが init・language で知らせる。メニューの ✓ に使う）。 */
let uiLanguage = 'ja';

/**
 * 画面の文字の言語を変える（i18n.js の setLanguage。index.html に書いた文字も置き換える）。
 * @param {string} a_lang 'en'：英語、それ以外：日本語
 */
function applyLanguage(a_lang) {
  uiLanguage = 'en' === a_lang ? 'en' : 'ja';
  setLanguage(uiLanguage);
}

// 言語を変えた時：その時々に作る文字（ステータスバー・アウトライン・新規の文書の名前等）を、今の言語で作り直す
onLanguageChange(() => {
  if (!state.path) state.name = t('無題');
  $('status-dirty').textContent = state.dirty ? t('● 未保存') : '';
  if (!host) $('status-host').textContent = t('ブラウザ単体（保存・開くは無効）');
  updatePaneButtons();
  updateTitle();
  buildOutline();
});

// ---- テーマ（ライト・ダーク。ホストの Theme.cs が決めて、theme で知らせる）---------------------------------
/** ホストから届く配色の値と、それを入れる CSS の変数（app.css の body.theme-dark）。 */
const THEME_VARS = {
  bg: '--vs-bg', fg: '--vs-fg', border: '--vs-border',
  menuBg: '--vs-menu-bg', menuFg: '--vs-menu-fg', menuBorder: '--vs-menu-border',
  menuHover: '--vs-menu-hover', menuHoverFg: '--vs-menu-hover-fg', menuSep: '--vs-menu-sep',
};
/** 今のテーマの選び方（メニュー「表示」→「テーマ」の ✓。'system'：Windows の設定に合わせる、'light'、'dark'）。 */
let themeMode = 'system';

/**
 * 配色を合わせる。暗い配色の時は body に theme-dark を付け、背景・文字・メニューの色をホストから届いた色にする
 * （明るい配色の時は今までの見た目のまま）。
 * @param {{mode?: string, dark: boolean, bg?: string, fg?: string}} a_theme ホストからの theme のメッセージ（色は #rrggbb）
 */
function applyTheme(a_theme) {
  const style = document.documentElement.style;
  for (const [name, cssVar] of Object.entries(THEME_VARS)) {
    if (a_theme[name]) style.setProperty(cssVar, a_theme[name]);
    else style.removeProperty(cssVar);
  }
  if (a_theme.mode) themeMode = a_theme.mode;
  document.body.classList.toggle('theme-dark', !!a_theme.dark);
}
// 最初の配色：ホストが画面の URL の theme に入れておく（theme のメッセージの JSON。Program.cs の InitializeWebViewAsync）。
// 画面が一瞬白く表示されないよう、theme のメッセージを待たずに合わせる
try {
  const initialTheme = new URLSearchParams(location.search).get('theme');
  if (initialTheme) applyTheme(JSON.parse(initialTheme));
} catch {
  // 読めなくても、ホストから theme のメッセージが届いた時に合わせる
}

/**
 * ファイルを開くのを待っている要求があれば、結果を渡す。
 * @param {string|null} a_path 開いたファイルのパス
 * @param {boolean} a_ok 開けたか
 */
function resolveOpenWaiter(a_path, a_ok) {
  if (openWaiter && a_path && pathKey(a_path) === openWaiter.key) {
    openWaiter.resolve(a_ok);
    openWaiter = null;
  }
}

/**
 * 保存したファイルをフォルダビューで選択する。名前を付けて保存でフォルダの中に新しいファイルができた場合は、
 * そのフォルダの一覧を読み込み直す。
 * @param {string} a_path 保存したファイルのパス
 */
async function revealSavedFile(a_path) {
  if (folderView.isOpen && folderView.contains(a_path) && !folderView.has(a_path)) {
    await folderView.reload(a_path.replace(/[\\/][^\\/]*$/, ''));
  }
  folderView.setCurrent(a_path);
}

// ---- ホストからのメッセージ --------------------------------------------------
if (host) {
  host.addEventListener('message', (ev) => {
    const msg = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
    if ('load' === msg.cmd) {
      // ファイルを開いた（起動時の引数・開くダイアログ・相対パスのリンク・フォルダビュー・検索結果）
      const samePath = !!state.path && !!msg.path && pathKey(state.path) === pathKey(msg.path);
      if (samePath && state.dirty && !confirm(t('保存されていない変更を破棄して、ファイルを読み直しますか？'))) {
        resolveOpenWaiter(msg.path, true);
        return;
      }
      // フォルダを開いている時は、今のファイルの保存していない変更を置いておく（そのファイルを開き直すと戻る）
      if (!samePath && state.path && state.dirty && folderView.isOpen) {
        const text = currentMarkdown();
        pendingEdits.set(pathKey(state.path), {
          path: state.path, markdown: text, images: state.sourceMode ? imageSourcesIn(text) : editor.collectImageSources(),
        });
      }
      setDocumentBase(msg.docBase);
      state.path = msg.path;
      state.name = msg.name;
      const pending = msg.path ? pendingEdits.get(pathKey(msg.path)) : null;
      if (pending) {
        // 保存せずに置いてあった内容を表示する（未保存のまま。mde は未保存の印が消えるが、消さない）
        pendingEdits.delete(pathKey(msg.path));
        loadDocument(pending.markdown);
        setDirty(true);
      } else {
        loadDocument(msg.markdown);
      }
      updateTitle();
      syncDirtyToHost();
      folderView.setCurrent(msg.path);
      findEngine.onDocumentLoaded();
      recordFileHistory(msg.path);
      resolveOpenWaiter(msg.path, true);
    } else if ('restorePending' === msg.cmd) {
      // WebView2 が止まって画面を作り直した：止まる前に預けた、保存していない内容を戻す（この後、開いていたファイルの load が
      // 届き、そのファイルの分は load で表示する。Program.cs の RestoreAfterRecovery）
      for (const f of msg.files || []) {
        pendingEdits.set(pathKey(f.path), { path: f.path, markdown: f.markdown, images: imageSourcesIn(f.markdown) });
      }
      folderView.refresh();
      syncDirtyToHost();
    } else if ('restoreDirty' === msg.cmd) {
      // 画面を作り直した：新規の文書（ファイルが無い）の保存していない内容を戻した後、未保存の印を付ける
      setDirty(true);
    } else if ('folderOpened' === msg.cmd) {
      // フォルダを開いた（保存していない変更は、確認の上で破棄する。この後、開くファイルの load が届く）
      pendingEdits.clear();
      setDirty(false);
      syncDirtyToHost();
      document.body.classList.add('folder-open');
      document.body.classList.remove('no-folderpane');
      $('folder-title').title = msg.root;
      folderView.open(msg.root, msg.name);
    } else if ('findCommand' === msg.cmd) {
      // 検索と置換のウィンドウのボタンが押された（find.js の handle）
      findEngine.handle(msg);
    } else if ('dirList' === msg.cmd) {
      const waiters = dirListWaiters.get(pathKey(msg.path)) || [];
      dirListWaiters.delete(pathKey(msg.path));
      for (const resolve of waiters) resolve({ dirs: msg.dirs || [], files: msg.files || [] });
    } else if ('folderFiles' === msg.cmd) {
      const resolve = folderFilesWaiters.get(msg.reqId);
      folderFilesWaiters.delete(msg.reqId);
      if (resolve) resolve(msg.files || []);
    } else if ('confirmClose' === msg.cmd) {
      // ウィンドウを閉じる：保存していない内容をホストに渡す。ホストが「閉じる前に保存しますか？」を出し、
      // 「はい」ならこれを保存してから閉じる（Program.cs の ConfirmClose）
      send({ cmd: 'confirmClose', files: unsavedFiles() });
    } else if ('savedAll' === msg.cmd) {
      // すべて保存が終わった（開いているファイルの分は、先に saved が届いている）
      for (const p of msg.saved || []) pendingEdits.delete(pathKey(p));
      folderView.refresh();
      syncDirtyToHost();
      let text = t('{0} 個のファイルを保存しました。', (msg.saved || []).length);
      if (msg.failed && msg.failed.length) {
        text += t('\n\n保存に失敗したファイル:\n{0}', msg.failed.map((f) => `${f.path} (${f.message})`).join('\n'));
      }
      alert(text);
    } else if ('saved' === msg.cmd) {
      // 保存が終わった（名前を付けて保存の場合は、新しいパス・画像の基準の場所になる）
      if (msg.docBase) setDocumentBase(msg.docBase);
      state.path = msg.path;
      state.name = msg.name;
      if (state.sourceMode) {
        // ソースモード：保存した内容（貼り付けた画像の参照先を書き換えた後のもの）で、入力欄と編集部分をそろえる
        if (sourceArea.value !== msg.markdown) {
          const caret = Math.min(sourceArea.selectionStart, msg.markdown.length);
          sourceArea.value = msg.markdown;
          sourceArea.setSelectionRange(caret, caret);
        }
        editor.load(msg.markdown);
        sourceOriginal = msg.markdown;
        sourceNeedsReload = false;
        sourceBackdropStale = true;
        state.pendingSave = null;
        pendingEdits.delete(pathKey(msg.path));
        setDirty(false);
        updateTitle();
        revealSavedFile(msg.path);
        return;
      }
      let result = state.pendingSave;
      if (msg.replacements && Object.keys(msg.replacements).length) {
        // 貼り付けた画像を保存先へ移した等で画像の参照先が変わった場合は、画面の画像も書き換えて、
        // 書き換え後の内容を元テキストとして取り込み直す
        editor.applyImageSrcReplacements(msg.replacements);
        result = editor.serialize();
      }
      if (result) editor.markSaved(result);
      state.pendingSave = null;
      pendingEdits.delete(pathKey(msg.path));
      setDirty(false);
      updateTitle();
      revealSavedFile(msg.path);
    } else if ('imagePasted' === msg.cmd) {
      // 貼り付けた画像を、ホストが一時フォルダに保存し終えた
      editor.insertImage(msg.url, msg.alt);
    } else if ('error' === msg.cmd) {
      alert(msg.message);
      if (openWaiter) {
        openWaiter.resolve(false);
        openWaiter = null;
      }
    } else if ('focus' === msg.cmd) {
      // 起動直後：すぐに書き始められるよう編集領域にカーソルを置く。
      // 起動時のファイルの load の後に届くので、ここで画面を見せて（下の「起動」の app-ready 参照）、ホストに知らせる
      // （ホストは、これを受けてウィンドウを表示する。Program.cs の StartHidden）
      document.body.classList.add('app-ready');
      editor.focus();
      send({ cmd: 'revealed' });
    } else if ('theme' === msg.cmd) {
      // 配色（起動時と、メニュー「表示」→「テーマ」・Windows の設定で変わった時に届く）
      applyTheme(msg);
    } else if ('init' === msg.cmd) {
      // 起動直後：ホストの設定。Debug ビルドの時は、停止・入力遅延の回数を数えて表示する
      state.tempDir = msg.tempDir || null;
      // 画面の文字の言語（メニュー「表示」→「言語」。決まっていなければ Windows の表示言語。ホストが決める）
      if (msg.language) applyLanguage(msg.language);
      if (msg.debug) startStallMonitor();
    } else if ('openLinkedFile' === msg.cmd) {
      // リンク先の Markdown のファイル（ホストが場所を確かめた。openLink 参照）
      openLinkedFile(msg.path, msg.anchor || '');
    } else if ('jumpAnchor' === msg.cmd) {
      // リンクから新しいウィンドウで開いた時：リンクの「#見出し」の見出しへ移動する
      if (msg.anchor) jumpToHeading(msg.anchor);
    } else if ('language' === msg.cmd) {
      // メニュー「表示」→「言語」で言語を変えた（ほかのウィンドウで変えた時も届く）
      applyLanguage(msg.lang);
    } else if ('imagesImported' === msg.cmd) {
      // 他のアプリの画像を、一時フォルダへコピーし終えた（importImages）
      const resolve = importWaiters.get(msg.id);
      importWaiters.delete(msg.id);
      if (resolve) resolve(msg.urls || []);
    } else if ('recentFiles' === msg.cmd) {
      // 最近使ったファイル・フォルダの一覧（開いた・保存した時、ウィンドウが手前に来た時に届く）
      state.recentFiles = msg.files || [];
      state.recentFolders = msg.folders || [];
    } else if ('menuSelected' === msg.cmd) {
      // メニューバーのメニュー（ホストの WPF のメニュー）で項目が選ばれた
      const item = hostMenuItems.get(msg.id);
      if (item) {
        if (item.run) item.run();
        else commands[item.cmd]();
      }
    } else if ('menuClosed' === msg.cmd) {
      // メニューバーのメニューが閉じた（項目を選んだ・外をクリックした・Esc）
      MENUS[msg.name]?.button.classList.remove('menu-open');
      if (openMenuName === msg.name) openMenuName = null;
    } else if ('menuSwitch' === msg.cmd) {
      // メニューを開いている間に、別のボタンへマウスを移した・左右の矢印キーを押した
      const button = [...document.querySelectorAll('#menubar > button')].find((b) => barButtonName(b) === msg.name);
      if (MENUS[msg.name]) {
        showBarMenu(msg.name, !!msg.keyboard);
      } else if (button && msg.keyboard) {
        // 矢印キーで「検索と置換」へ移った：そのボタンを選んだ状態にする（Enter で実行）
        button.classList.add('menu-open');
        button.focus();
      } else {
        // マウスを「検索と置換」へ移した：メニューは閉じたまま、メニューのボタンへマウスを戻したら開く
        barMenuMode = true;
      }
    } else if ('tableSize' === msg.cmd) {
      // 右クリックの「表を挿入…」のダイアログを閉じた（行数・列数が 0 なら取りやめ）
      const anchor = tableAnchor;
      tableAnchor = null;
      if (msg.rows > 0 && msg.cols > 0 && !state.sourceMode) editor.insertTable(anchor, msg.rows, msg.cols);
    } else if ('linkUrl' === msg.cmd) {
      // 右クリックの「リンクにする…」「リンクを編集…」のダイアログを閉じた（url が空なら取りやめ）
      const range = linkRange;
      const target = linkEditTarget;
      linkRange = null;
      linkEditTarget = null;
      if (msg.url && !state.sourceMode) {
        if (target) editor.editLink(target, msg.url);
        else if (range) editor.makeLink(range, msg.url);
      }
    } else if ('pdfExported' === msg.cmd) {
      // PDF に書き出し終わった（キャンセルした場合も）。印刷用の要素を空にする
      exportingPdf = false;
      $('print-doc').replaceChildren();
    }
  });
} else {
  $('status-host').textContent = t('ブラウザ単体（保存・開くは無効）');
}

// ---- 停止・入力遅延の検出（IMEフリーズ検証用。Debug ビルドの時だけ）------------
/**
 * 停止・入力遅延の回数を数えて、ステータスバーに表示する（Debug ビルドの時だけ。ホストからの init で呼ぶ。
 * ブラウザ単体で開いた場合は、動作確認用として常に呼ぶ）。
 *  - 停止：画面のメインスレッドが200ms以上止まると、20ms ごとの間隔タイマーが遅れて動くことで検出する
 *  - 入力遅延：event.timeStamp（OSが入力を受け取った時刻）から、画面側で受け取るまでに200ms以上かかった回数
 * 起動直後の読み込みの停止は検証の対象外なので、2秒後に回数を数え直す。
 */
function startStallMonitor() {
  if (document.body.classList.contains('debug')) return; // 2回目以降は何もしない
  document.body.classList.add('debug');
  let stalls = 0;
  let maxStall = 0;
  let lastTick = performance.now();
  setInterval(() => {
    const now = performance.now();
    const gap = now - lastTick;
    if (gap > 200) {
      stalls++;
      maxStall = Math.max(maxStall, gap);
      $('status-stall').textContent = t('停止 {0}回（最長 {1}ms）', stalls, Math.round(maxStall));
    }
    lastTick = now;
  }, 20);
  let lags = 0;
  let maxLag = 0;
  for (const type of ['keydown', 'pointerdown', 'compositionupdate', 'compositionend', 'beforeinput']) {
    window.addEventListener(type, (e) => {
      const lag = performance.now() - e.timeStamp;
      if (lag > 200 && lag < 60000) {
        lags++;
        maxLag = Math.max(maxLag, lag);
        $('status-lag').textContent = t('入力遅延 {0}回（最長 {1}ms）', lags, Math.round(maxLag));
      }
    }, true);
  }
  setTimeout(() => {
    stalls = 0; maxStall = 0; lags = 0; maxLag = 0;
    $('status-stall').textContent = t('停止 0回');
    $('status-lag').textContent = t('入力遅延 0回');
  }, 2000);
}

// ---- 自動テスト用の窓口 -------------------------------------------------------
// ブラウザ単体で開いて自動テストする時に使う（load：文書を読み込む、get：保存する内容を得る）。
window.__mdeTest = {
  load: (a_md) => loadDocument(a_md),
  get: () => currentMarkdown(),
  find: (a_msg) => findEngine.handle(a_msg),
  findUpdates,
  editor,
};

/**
 * 画面の読み込みの各時点（ホストの起動時間の記録用。Program.cs の MarkWebTiming。記録するのは TRACE_LOG の時だけ）。
 * @returns {{origin: number, html: number, css: number, js: number, main: number, ready: number}} origin：読み込み開始の時刻
 *   （1970-01-01 からの ms）、ほか：そこからの時間（ms。html：index.html、css：app.css、js：js のファイルをすべて読み終えた、
 *   main：main.js の実行が始まった、ready：準備を終えて ready を送る）
 */
function startupTiming() {
  const nav = performance.getEntriesByType('navigation')[0];
  const resources = performance.getEntriesByType('resource');
  const lastEnd = (a_ext) => Math.max(0, ...resources.filter((r) => r.name.split('?')[0].endsWith(a_ext)).map((r) => r.responseEnd));
  return {
    origin: performance.timeOrigin, html: nav ? nav.responseEnd : 0, css: lastEnd('.css'), js: lastEnd('.js'), main: MAIN_START,
    ready: performance.now(),
  };
}

// ---- 起動 -----------------------------------------------------------------
// 空の文書を表示してから、ホストに準備ができたことを知らせる（ホストから init が届き、
// 起動時の引数のファイルがあれば load が届く）。ブラウザ単体の場合は、停止・入力遅延の回数も表示する。
loadDocument('');
updateTitle();
// 前回の表示を復元し終えたので、画面を見せる（それまでは app.css の body:not(.app-ready) で隠している。起動直後に、
// 既定の表示（アウトラインを表示等）が一瞬見えてから前回の表示に切り替わる、ちらつきを防ぐ）。
// ホストがある時は、起動時のファイルを表示し終えてから（ホストから focus が届いた時）見せる（メニューバーだけが先に
// 見えてから文書が出る、2 段階の表示にならないように）
if (!host) document.body.classList.add('app-ready');
send({ cmd: 'ready', timing: startupTiming() });
if (!host) startStallMonitor();
