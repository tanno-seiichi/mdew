// TaskbarJumpList.cs
//
// mdew（mde の HTML 版）の一部（mde の common\TaskbarJumpList.cs を、mdew 用に直したもの）。
// タスクバーの mdew のアイコンを右クリックした時の一覧（ジャンプリスト）に、最近使ったファイル・フォルダを表示するための
// 処理と、mdew のアプリの ID（AppUserModelID）の設定。

using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace mdew
{
    /// <summary>
    /// タスクバーのアイコンの右クリックの一覧（ジャンプリスト）と、アプリの ID（AppUserModelID）を扱う。
    /// <para>
    /// ・アプリの ID：Windows は、同じ ID のウィンドウを1つのタスクバーのアイコンにまとめ、ジャンプリストも ID ごとに持つ。
    /// 　インストーラーが作るスタートメニューのショートカット（msi\File.wxs の System.AppUserModel.ID）と同じ ID を、
    /// 　起動した直後に自分で設定する（SetAppUserModelId）。設定しないと、ショートカットを通らずに起動した時
    /// 　（ジャンプリストのファイル・エクスプローラーの「mdewで開く」等）に、exe の場所から決まる別の ID になり、
    /// 　タスクバーのアイコンがもう1つ増え、ジャンプリストも別になってしまう。
    /// </para>
    /// <para>
    /// ・ジャンプリスト：サクラエディタと同じく、ファイルを開く・保存するたびに Windows の「最近使ったもの」へ登録し
    /// 　（AddToWindowsRecent。SHAddToRecentDocs）、表示は Windows に任せる（ジャンプリストの「最近使ったもの」の欄）。
    /// 　フォルダビュー・「最近使ったファイル」・リンク等から開いたファイルも出るよう、「開く」ダイアログ（ダイアログが
    /// 　登録する）に任せず、自分で登録する。
    /// </para>
    /// <para>
    /// ・最近使ったフォルダ：Windows の「最近使ったもの」の欄はファイルだけのため、mdew の「最近使ったフォルダ」（設定ファイルの
    /// 　RecentFolders。すべてのウィンドウで共通）を、別の欄（「最近使ったフォルダ」）に自前の項目として載せる（Update）。項目を
    /// 　選ぶと、そのフォルダを起動時引数に渡して mdew を起動する（エクスプローラーでフォルダの背景を右クリックして「mdewで開く」を
    /// 　選んだ時と同じ）。mdew はウィンドウごとに別のプロセスのため、一覧が変わった時・ウィンドウが手前に来た時に、設定ファイルの
    /// 　一覧で作り直す（MainWindow.PostRecentFiles）。
    /// </para>
    /// <para>
    /// ・欄の順番：ジャンプリストに表示できる項目の数には上限があり（Windows が決める。ふつうは 10）、上の欄から順に
    /// 　表示して、入りきらない欄は表示されない。WPF の JumpList では「最近使ったもの」の欄が必ず一番上になるため、
    /// 　Windows の「最近使ったもの」に上限以上のファイルがたまると、「最近使ったフォルダ」の欄がまったく表示されなく
    /// 　なる（mde で起きた）。そこで、Windows のジャンプリストの機能（ICustomDestinationList）を直接使い、
    /// 　「最近使ったフォルダ」の欄を上に、「最近使ったもの」の欄をその下に置く。フォルダは上限の半分まで
    /// 　（GetMaxJumpListFolders）にして、ファイルも必ず表示されるようにする。
    /// </para>
    /// </summary>
    public static class TaskbarJumpList
    {
        /// <summary>mdew のアプリの ID。msi\File.wxs のスタートメニューのショートカットの System.AppUserModel.ID と
        /// 同じにすること（違うと、タスクバーにピン留めしたアイコンと、起動したウィンドウのアイコン・ジャンプリストが分かれる）。</summary>
        public const string APP_USER_MODEL_ID = "tanno-seiichi.mdew";

        /// <summary>SHAddToRecentDocs の、パスを Unicode の文字列で渡す指定。</summary>
        private const uint SHARD_PATHW = 0x00000003;

        /// <summary>ジャンプリストに載せる「最近使ったフォルダ」の最大の件数（メニューの「最近使ったフォルダ」と同じ）。</summary>
        private const int MAX_RECENT_FOLDERS = 10;

        /// <summary>フォルダのアイコンを持つ Windows の DLL と、そのアイコンの番号。</summary>
        private const string FOLDER_ICON_DLL = "imageres.dll";
        private const int FOLDER_ICON_INDEX = 3;

        /// <summary>ジャンプリストに載せる「最近使ったフォルダ」（新しい順。Update）。</summary>
        private static readonly List<string> s_recentFolders = new List<string>();

        /// <summary>最後にジャンプリストを作った時の言語と一覧（同じなら作り直さない。Update）。</summary>
        private static string s_appliedKey;

        /// <summary>ジャンプリストで「一覧から削除」されたフォルダ（mdew を終了するまで、ジャンプリストに載せない）。</summary>
        private static readonly HashSet<string> s_removedFolders = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
        private static extern int SetCurrentProcessExplicitAppUserModelID(string a_appId);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern void SHAddToRecentDocs(uint a_flags, string a_path);

        /// <summary>このアプリ（プロセス）の ID を設定する。ウィンドウを作る前（Program.Main）に呼ぶこと。</summary>
        public static void SetAppUserModelId()
        {
            try
            {
                SetCurrentProcessExplicitAppUserModelID(APP_USER_MODEL_ID);
            }
            catch
            {
                // 設定できなくても、タスクバーのアイコンのまとまり方が変わるだけなので、そのまま起動する
            }
        }

        /// <summary>
        /// ジャンプリストを、設定ファイルの「最近使ったフォルダ」で作り直す（一覧・言語が前に作った時と同じなら何もしない）。
        /// 起動した時・一覧が変わった時・ウィンドウが手前に来た時に呼ぶ（MainWindow.PostRecentFiles）。
        /// </summary>
        /// <param name="a_folders">最近使ったフォルダ（新しい順）。</param>
        public static void Update(IEnumerable<string> a_folders)
        {
            var folders = new List<string>();
            if (null != a_folders)
            {
                foreach (string folder in a_folders)
                {
                    if (!string.IsNullOrEmpty(folder) && !folders.Exists(p => string.Equals(p, folder, StringComparison.OrdinalIgnoreCase)) &&
                        folders.Count < MAX_RECENT_FOLDERS)
                    {
                        folders.Add(folder);
                    }
                }
            }
            string key = (Loc.IsEnglish ? "en" : "ja") + "\n" + string.Join("\n", folders);
            if (key == s_appliedKey)
            {
                return;
            }
            s_appliedKey = key;
            s_recentFolders.Clear();
            s_recentFolders.AddRange(folders);
            ApplyJumpList();
        }

        /// <summary>
        /// ジャンプリストを作り直す。「最近使ったフォルダ」の欄を上に載せ、その下に Windows の「最近使ったもの」の欄
        /// （ファイル）を表示する（クラスの説明の「欄の順番」を参照）。見つからないフォルダ（移動・削除済み）は載せない
        /// （ネットワークのフォルダは、確かめると時間がかかることがあるため、確かめずに載せる）。ジャンプリストで
        /// 「一覧から削除」されたフォルダは、mdew を終了するまで載せない（s_removedFolders）。
        /// </summary>
        private static void ApplyJumpList()
        {
            ICustomDestinationList list = null;
            try
            {
                list = (ICustomDestinationList)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_DESTINATION_LIST));
                list.SetAppID(APP_USER_MODEL_ID);
                Guid objectArrayId = IID_IOBJECT_ARRAY;
                if (0 > list.BeginList(out uint maxSlots, ref objectArrayId, out object removed))
                {
                    return;
                }
                CollectRemovedFolders(removed as IObjectArray);

                string exePath = Environment.ProcessPath;
                if (!string.IsNullOrEmpty(exePath))
                {
                    var collection = (IObjectCollection)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_ENUMERABLE_OBJECT_COLLECTION));
                    string iconPath = Path.Combine(Environment.SystemDirectory, FOLDER_ICON_DLL);
                    int limit = GetMaxJumpListFolders(maxSlots);
                    int count = 0;
                    foreach (string folder in s_recentFolders)
                    {
                        if (limit <= count)
                        {
                            break;
                        }
                        if (s_removedFolders.Contains(folder) || (!IsNetworkPath(folder) && !Directory.Exists(folder)))
                        {
                            continue;
                        }
                        collection.AddObject(CreateFolderLink(exePath, folder, iconPath));
                        count++;
                    }
                    if (0 < count)
                    {
                        try
                        {
                            list.AppendCategory(Loc.T("最近使ったフォルダ", "Recent Folders"), (IObjectArray)collection);
                        }
                        catch
                        {
                            // 失敗しても（Windows の設定で「最近使ったもの」を表示しない時等）、そのまま登録する
                        }
                    }
                }
                try
                {
                    list.AppendKnownCategory(KDC_RECENT);
                }
                catch
                {
                    // Windows の設定で「最近使ったもの」を表示しない時は失敗する。そのまま登録する
                }
                list.CommitList();
                list = null;
            }
            catch
            {
                // ジャンプリストを設定できなくても、mdew の動作には関係ないため無視する
            }
            finally
            {
                if (null != list)
                {
                    try
                    {
                        list.AbortList();
                    }
                    catch
                    {
                    }
                }
            }
        }

        /// <summary>
        /// ジャンプリストに載せる「最近使ったフォルダ」の最大の件数。表示できる項目の数（a_maxSlots）の半分までにして、
        /// その下の「最近使ったもの」の欄（ファイル）も表示されるようにする（クラスの説明の「欄の順番」を参照）。
        /// </summary>
        /// <param name="a_maxSlots">ジャンプリストに表示できる項目の数（ICustomDestinationList.BeginList が返す値）。</param>
        /// <returns>件数（1 以上、MAX_RECENT_FOLDERS 以下）。</returns>
        private static int GetMaxJumpListFolders(uint a_maxSlots)
        {
            return Math.Clamp((int)Math.Min(a_maxSlots / 2, int.MaxValue), 1, MAX_RECENT_FOLDERS);
        }

        /// <summary>フォルダを開く項目（mdew を、フォルダを起動時引数にして起動するショートカット）を作る。</summary>
        /// <param name="a_exePath">mdew の exe のパス。</param>
        /// <param name="a_folder">フォルダの絶対パス。</param>
        /// <param name="a_iconPath">フォルダのアイコンを持つ DLL のパス。</param>
        /// <returns>ショートカット（IShellLinkW）。</returns>
        private static IShellLinkW CreateFolderLink(string a_exePath, string a_folder, string a_iconPath)
        {
            var link = (IShellLinkW)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_SHELL_LINK));
            link.SetPath(a_exePath);
            link.SetArguments(ToFolderArgument(a_folder));
            link.SetDescription(a_folder);
            link.SetIconLocation(a_iconPath, FOLDER_ICON_INDEX);
            // ジャンプリストに表示する名前（フォルダ名。ドライブのルート（「C:\」）は名前がないため、パスをそのまま表示する）
            string name = Path.GetFileName(a_folder);
            var store = (IPropertyStore)link;
            PropertyKey titleKey = PKEY_TITLE;
            var value = new PropVariant { m_vt = VT_LPWSTR, m_pointer = Marshal.StringToCoTaskMemUni(string.IsNullOrEmpty(name) ? a_folder : name) };
            try
            {
                store.SetValue(ref titleKey, ref value);
                store.Commit();
            }
            finally
            {
                Marshal.FreeCoTaskMem(value.m_pointer);
            }
            return link;
        }

        /// <summary>フォルダを、起動時引数の文字列にする（「"」で囲む）。</summary>
        /// <param name="a_folder">フォルダの絶対パス。</param>
        /// <returns>起動時引数。</returns>
        private static string ToFolderArgument(string a_folder)
        {
            // 末尾が「\」のパス（「C:\」）を「"」で囲むと、「\"」が「"」の文字と読まれてしまうため、「\」を重ねる
            return "\"" + (a_folder.EndsWith("\\", StringComparison.Ordinal) ? a_folder + "\\" : a_folder) + "\"";
        }

        /// <summary>ジャンプリストで「一覧から削除」されたフォルダを、s_removedFolders に加える（BeginList が返す一覧から）。</summary>
        /// <param name="a_removed">削除された項目の一覧。</param>
        private static void CollectRemovedFolders(IObjectArray a_removed)
        {
            if (null == a_removed)
            {
                return;
            }
            try
            {
                a_removed.GetCount(out uint count);
                Guid linkId = IID_ISHELL_LINK_W;
                for (uint i = 0; i < count; i++)
                {
                    try
                    {
                        a_removed.GetAt(i, ref linkId, out object item);
                        if (item is IShellLinkW link)
                        {
                            var arguments = new StringBuilder(1024);
                            link.GetArguments(arguments, arguments.Capacity);
                            foreach (string folder in s_recentFolders)
                            {
                                if (string.Equals(ToFolderArgument(folder), arguments.ToString(), StringComparison.OrdinalIgnoreCase))
                                {
                                    s_removedFolders.Add(folder);
                                }
                            }
                        }
                    }
                    catch
                    {
                        // ショートカットでない項目（ファイル）は対象外
                    }
                }
            }
            catch
            {
            }
        }

        /// <summary>ネットワークのフォルダ（「\\サーバー\共有」）か。</summary>
        private static bool IsNetworkPath(string a_path)
        {
            return a_path.StartsWith("\\\\", StringComparison.Ordinal);
        }

        /// <summary>
        /// 開いた・保存したファイルを、Windows の「最近使ったもの」に登録する（サクラエディタと同じ。mdew の
        /// 「最近使ったファイル」に加える時に呼ぶ。MainWindow.AddRecentFile）。タスクバーの mdew の
        /// アイコンの右クリックの一覧と、エクスプローラーの「最近使ったファイル」に表示される。
        /// </summary>
        /// <param name="a_path">ファイルの絶対パス。</param>
        public static void AddToWindowsRecent(string a_path)
        {
            if (string.IsNullOrEmpty(a_path))
            {
                return;
            }
            try
            {
                SHAddToRecentDocs(SHARD_PATHW, a_path);
            }
            catch
            {
                // 登録できなくても、mdew の動作には関係ないため無視する
            }
        }

        // ======================================================================
        //  Windows のジャンプリストの機能（ICustomDestinationList 等）
        // ======================================================================

        /// <summary>ジャンプリスト（DestinationList）・項目の一覧（EnumerableObjectCollection）・ショートカット（ShellLink）の CLSID。</summary>
        private static readonly Guid CLSID_DESTINATION_LIST = new Guid("77F10CF0-3DB5-4966-B520-B7C54FD35ED6");
        private static readonly Guid CLSID_ENUMERABLE_OBJECT_COLLECTION = new Guid("2D3468C1-36A7-43B6-AC24-D3F02FD9607A");
        private static readonly Guid CLSID_SHELL_LINK = new Guid("00021401-0000-0000-C000-000000000046");

        /// <summary>IObjectArray・IShellLinkW の IID。</summary>
        private static readonly Guid IID_IOBJECT_ARRAY = new Guid("92CA9DCD-5622-4BBA-A805-5E9F541BD8C9");
        private static readonly Guid IID_ISHELL_LINK_W = new Guid("000214F9-0000-0000-C000-000000000046");

        /// <summary>Windows の「最近使ったもの」の欄（KDC_RECENT）。</summary>
        private const int KDC_RECENT = 2;

        /// <summary>項目の名前のプロパティ（PKEY_Title）と、文字列の値の種類（VT_LPWSTR）。</summary>
        private static readonly PropertyKey PKEY_TITLE = new PropertyKey { m_formatId = new Guid("F29F85E0-4FF9-1068-AB91-08002B27B3D9"), m_propertyId = 2 };
        private const ushort VT_LPWSTR = 31;

        [ComImport, Guid("6332DEBF-87B5-4670-90C0-5E57B408A49E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface ICustomDestinationList
        {
            void SetAppID([MarshalAs(UnmanagedType.LPWStr)] string a_appId);
            [PreserveSig]
            int BeginList(out uint a_minSlots, ref Guid a_riid, [MarshalAs(UnmanagedType.Interface)] out object a_removed);
            void AppendCategory([MarshalAs(UnmanagedType.LPWStr)] string a_category, IObjectArray a_items);
            void AppendKnownCategory(int a_category);
            void AddUserTasks(IObjectArray a_items);
            void CommitList();
            void GetRemovedDestinations(ref Guid a_riid, [MarshalAs(UnmanagedType.Interface)] out object a_removed);
            void DeleteList([MarshalAs(UnmanagedType.LPWStr)] string a_appId);
            void AbortList();
        }

        [ComImport, Guid("92CA9DCD-5622-4BBA-A805-5E9F541BD8C9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IObjectArray
        {
            void GetCount(out uint a_count);
            void GetAt(uint a_index, ref Guid a_riid, [MarshalAs(UnmanagedType.Interface)] out object a_item);
        }

        [ComImport, Guid("5632B1A4-E38A-400A-928A-D4CD63230295"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IObjectCollection
        {
            // IObjectArray の関数（COM では、継承元の関数も同じ順で並べる必要がある）
            void GetCount(out uint a_count);
            void GetAt(uint a_index, ref Guid a_riid, [MarshalAs(UnmanagedType.Interface)] out object a_item);
            void AddObject([MarshalAs(UnmanagedType.Interface)] object a_item);
            void AddFromArray(IObjectArray a_source);
            void RemoveObjectAt(uint a_index);
            void Clear();
        }

        [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IShellLinkW
        {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder a_file, int a_size, IntPtr a_findData, uint a_flags);
            void GetIDList(out IntPtr a_idList);
            void SetIDList(IntPtr a_idList);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder a_name, int a_size);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string a_name);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder a_dir, int a_size);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string a_dir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder a_args, int a_size);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string a_args);
            void GetHotkey(out ushort a_hotkey);
            void SetHotkey(ushort a_hotkey);
            void GetShowCmd(out int a_showCmd);
            void SetShowCmd(int a_showCmd);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder a_iconPath, int a_size, out int a_iconIndex);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string a_iconPath, int a_iconIndex);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string a_relativePath, uint a_reserved);
            void Resolve(IntPtr a_hwnd, uint a_flags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string a_file);
        }

        [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IPropertyStore
        {
            void GetCount(out uint a_count);
            void GetAt(uint a_index, out PropertyKey a_key);
            void GetValue(ref PropertyKey a_key, out PropVariant a_value);
            void SetValue(ref PropertyKey a_key, ref PropVariant a_value);
            void Commit();
        }

        /// <summary>プロパティの種類（PROPERTYKEY）。</summary>
        [StructLayout(LayoutKind.Sequential, Pack = 4)]
        private struct PropertyKey
        {
            public Guid m_formatId;
            public uint m_propertyId;
        }

        /// <summary>プロパティの値（PROPVARIANT。文字列（VT_LPWSTR）だけを使う。大きさは Windows の PROPVARIANT と同じ
        /// （64 ビットで 24 バイト）にしておく）。</summary>
        [StructLayout(LayoutKind.Explicit)]
        private struct PropVariant
        {
            [FieldOffset(0)]
            public ushort m_vt;
            [FieldOffset(8)]
            public IntPtr m_pointer;
            [FieldOffset(16)]
            public IntPtr m_reserved;
        }
    }
}
