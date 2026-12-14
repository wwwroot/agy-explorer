using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("Agy Explorer Helper")]
[assembly: AssemblyDescription("Native OS file drag-and-drop shell helper for the agy-explorer Antigravity plugin")]
[assembly: AssemblyProduct("agy-explorer")]
[assembly: AssemblyCompany("agy-explorer")]
[assembly: AssemblyCopyright("MIT")]
[assembly: AssemblyVersion("0.1.0.0")]
[assembly: AssemblyFileVersion("0.1.0.0")]
[assembly: ComVisible(false)]

namespace AgyExplorerHelper {
    internal static class NativeMethods {
        public const int S_OK = 0;
        public const int S_FALSE = 1;
        public const int DRAGDROP_S_DROP = 0x00040100;
        public const int DRAGDROP_S_CANCEL = 0x00040101;
        public const int DRAGDROP_S_USEDEFAULTCURSORS = 0x00040102;
        public const int DATA_S_SAMEFORMATETC = 0x00040130;
        public const int DV_E_FORMATETC = unchecked((int)0x80040064);
        public const int DV_E_TYMED = unchecked((int)0x80040069);
        public const int OLE_E_ADVISENOTSUPPORTED = unchecked((int)0x80040003);
        public const int E_NOTIMPL = unchecked((int)0x80004001);

        public const uint DROPEFFECT_COPY = 1;
        public const uint DROPEFFECT_LINK = 4;

        public const uint GMEM_MOVEABLE = 0x0002;
        public const uint GMEM_ZEROINIT = 0x0040;
        public const uint GHND = GMEM_MOVEABLE | GMEM_ZEROINIT;

        public const ushort CF_HDROP = 15;
        public const uint MK_LBUTTON = 0x0001;
        public const uint MK_RBUTTON = 0x0002;

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct SIZE {
            public int cx;
            public int cy;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct SHDRAGIMAGE {
            public SIZE sizeDragImage;
            public POINT ptOffset;
            public IntPtr hbmpDragImage;
            public uint crColorKey;
        }

        [ComImport]
        [Guid("00000121-0000-0000-C000-000000000046")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        public interface IDropSource {
            [PreserveSig]
            int QueryContinueDrag([MarshalAs(UnmanagedType.Bool)] bool fEscapePressed, uint grfKeyState);
            [PreserveSig]
            int GiveFeedback(uint dwEffect);
        }

        [ComImport]
        [Guid("DE5BF786-477A-11D2-839D-00C04FD918D0")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        public interface IDragSourceHelper {
            [PreserveSig]
            int InitializeFromBitmap(ref SHDRAGIMAGE pshdi, System.Runtime.InteropServices.ComTypes.IDataObject pDataObject);
            [PreserveSig]
            int InitializeFromWindow(IntPtr hwnd, ref POINT ppt, System.Runtime.InteropServices.ComTypes.IDataObject pDataObject);
        }

        [DllImport("ole32.dll")]
        public static extern int OleInitialize(IntPtr pvReserved);

        [DllImport("ole32.dll")]
        public static extern void OleUninitialize();

        [DllImport("ole32.dll")]
        public static extern int DoDragDrop(
            System.Runtime.InteropServices.ComTypes.IDataObject pDataObj,
            IDropSource pDropSource,
            uint dwOKEffects,
            out uint pdwEffect);

        [DllImport("ole32.dll")]
        public static extern void ReleaseStgMedium(ref STGMEDIUM pmedium);

        [DllImport("ole32.dll")]
        public static extern int CreateStreamOnHGlobal(
            IntPtr hGlobal,
            [MarshalAs(UnmanagedType.Bool)] bool fDeleteOnRelease,
            out IntPtr ppstm);

        [DllImport("kernel32.dll")]
        public static extern IntPtr GlobalAlloc(uint uFlags, UIntPtr dwBytes);

        [DllImport("kernel32.dll")]
        public static extern IntPtr GlobalFree(IntPtr hMem);

        [DllImport("kernel32.dll")]
        public static extern IntPtr GlobalLock(IntPtr hMem);

        [DllImport("kernel32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool GlobalUnlock(IntPtr hMem);

        [DllImport("kernel32.dll")]
        public static extern UIntPtr GlobalSize(IntPtr hMem);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern uint RegisterClipboardFormatW(string lpszFormat);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr lpdwProcessId);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, [MarshalAs(UnmanagedType.Bool)] bool fAttach);

        [DllImport("user32.dll")]
        public static extern IntPtr GetCapture();

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool ReleaseCapture();

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        public static extern uint DragQueryFileW(IntPtr hDrop, uint iFile, StringBuilder lpszFile, uint cch);

        [DllImport("gdi32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool DeleteObject(IntPtr hObject);
    }

    internal sealed class FormatEntry {
        public FORMATETC Format;
        public byte[] Data;
    }

    internal sealed class FormatEnumerator : IEnumFORMATETC {
        private readonly FORMATETC[] _formats;
        private int _index;

        public FormatEnumerator(FORMATETC[] formats, int index) {
            _formats = formats;
            _index = index;
        }

        public int Next(int celt, FORMATETC[] rgelt, int[] pceltFetched) {
            if (rgelt == null) return NativeMethods.E_NOTIMPL;
            int fetched = 0;
            while (_index < _formats.Length && fetched < celt) {
                rgelt[fetched++] = _formats[_index++];
            }
            if (pceltFetched != null && pceltFetched.Length > 0) {
                pceltFetched[0] = fetched;
            }
            return fetched == celt ? NativeMethods.S_OK : NativeMethods.S_FALSE;
        }

        public int Skip(int celt) {
            _index += celt;
            if (_index > _formats.Length) {
                _index = _formats.Length;
                return NativeMethods.S_FALSE;
            }
            return NativeMethods.S_OK;
        }

        public int Reset() {
            _index = 0;
            return NativeMethods.S_OK;
        }

        public void Clone(out IEnumFORMATETC newEnum) {
            newEnum = new FormatEnumerator(_formats, _index);
        }
    }

    internal sealed class FileDropDataObject : System.Runtime.InteropServices.ComTypes.IDataObject {
        private static readonly ushort CfPreferredDropEffect =
            unchecked((ushort)NativeMethods.RegisterClipboardFormatW("Preferred DropEffect"));

        private readonly List<FormatEntry> _entries = new List<FormatEntry>();
        private readonly object _sync = new object();

        public FileDropDataObject(string[] paths) {
            _entries.Add(new FormatEntry {
                Format = new FORMATETC {
                    cfFormat = unchecked((short)NativeMethods.CF_HDROP),
                    ptd = IntPtr.Zero,
                    dwAspect = DVASPECT.DVASPECT_CONTENT,
                    lindex = -1,
                    tymed = TYMED.TYMED_HGLOBAL
                },
                Data = BuildDropFilesPayload(paths)
            });

            _entries.Add(new FormatEntry {
                Format = new FORMATETC {
                    cfFormat = unchecked((short)CfPreferredDropEffect),
                    ptd = IntPtr.Zero,
                    dwAspect = DVASPECT.DVASPECT_CONTENT,
                    lindex = -1,
                    tymed = TYMED.TYMED_HGLOBAL
                },
                Data = BitConverter.GetBytes(NativeMethods.DROPEFFECT_COPY)
            });
        }

        private static byte[] BuildDropFilesPayload(string[] paths) {
            using (var ms = new MemoryStream()) {
                byte[] header = new byte[20];
                BitConverter.GetBytes(20).CopyTo(header, 0);
                BitConverter.GetBytes(1).CopyTo(header, 16);
                ms.Write(header, 0, header.Length);

                foreach (string rawPath in paths) {
                    byte[] pathBytes = Encoding.Unicode.GetBytes(rawPath + "\0");
                    ms.Write(pathBytes, 0, pathBytes.Length);
                }
                byte[] terminator = new byte[2];
                ms.Write(terminator, 0, terminator.Length);
                return ms.ToArray();
            }
        }

        private static bool Matches(FORMATETC a, FORMATETC b) {
            return unchecked((ushort)a.cfFormat) == unchecked((ushort)b.cfFormat)
                && a.dwAspect == b.dwAspect
                && (a.lindex == b.lindex || a.lindex == -1 || b.lindex == -1)
                && (a.tymed & b.tymed) != 0;
        }

        private static IntPtr AllocHGlobalCopy(byte[] bytes) {
            IntPtr hMem = NativeMethods.GlobalAlloc(NativeMethods.GHND, (UIntPtr)bytes.Length);
            if (hMem == IntPtr.Zero) {
                throw new OutOfMemoryException("GlobalAlloc failed for CF_HDROP");
            }
            IntPtr ptr = NativeMethods.GlobalLock(hMem);
            if (ptr == IntPtr.Zero) {
                NativeMethods.GlobalFree(hMem);
                throw new OutOfMemoryException("GlobalLock failed for CF_HDROP");
            }
            try {
                Marshal.Copy(bytes, 0, ptr, bytes.Length);
            } finally {
                NativeMethods.GlobalUnlock(hMem);
            }
            return hMem;
        }

        private static byte[] ReadStreamBytes(IntPtr pStream) {
            object raw = Marshal.GetObjectForIUnknown(pStream);
            IStream stream = raw as IStream;
            if (stream == null) return null;
            stream.Seek(0, 0, IntPtr.Zero);
            using (var ms = new MemoryStream()) {
                byte[] chunk = new byte[16384];
                IntPtr pcbRead = Marshal.AllocCoTaskMem(sizeof(int));
                try {
                    while (true) {
                        stream.Read(chunk, chunk.Length, pcbRead);
                        int read = Marshal.ReadInt32(pcbRead);
                        if (read <= 0) break;
                        ms.Write(chunk, 0, read);
                    }
                } finally {
                    Marshal.FreeCoTaskMem(pcbRead);
                }
                return ms.ToArray();
            }
        }

        private FormatEntry FindLocked(FORMATETC fmt) {
            for (int i = 0; i < _entries.Count; i++) {
                if (Matches(_entries[i].Format, fmt)) {
                    return _entries[i];
                }
            }
            return null;
        }

        public void GetData(ref FORMATETC format, out STGMEDIUM medium) {
            FormatEntry match;
            lock (_sync) {
                match = FindLocked(format);
            }
            if (match == null) {
                medium = new STGMEDIUM();
                Marshal.ThrowExceptionForHR(NativeMethods.DV_E_FORMATETC);
                return;
            }
            if ((format.tymed & match.Format.tymed & TYMED.TYMED_HGLOBAL) != 0) {
                medium = new STGMEDIUM {
                    tymed = TYMED.TYMED_HGLOBAL,
                    unionmember = AllocHGlobalCopy(match.Data),
                    pUnkForRelease = null
                };
                return;
            }
            if ((format.tymed & match.Format.tymed & TYMED.TYMED_ISTREAM) != 0) {
                IntPtr hMem = AllocHGlobalCopy(match.Data);
                IntPtr pStream;
                int hr = NativeMethods.CreateStreamOnHGlobal(hMem, true, out pStream);
                if (hr < 0 || pStream == IntPtr.Zero) {
                    NativeMethods.GlobalFree(hMem);
                    Marshal.ThrowExceptionForHR(hr < 0 ? hr : NativeMethods.E_NOTIMPL);
                    medium = new STGMEDIUM();
                    return;
                }
                medium = new STGMEDIUM {
                    tymed = TYMED.TYMED_ISTREAM,
                    unionmember = pStream,
                    pUnkForRelease = null
                };
                return;
            }
            medium = new STGMEDIUM();
            Marshal.ThrowExceptionForHR(NativeMethods.DV_E_TYMED);
        }

        public void GetDataHere(ref FORMATETC format, ref STGMEDIUM medium) {
            Marshal.ThrowExceptionForHR(NativeMethods.E_NOTIMPL);
        }

        public int QueryGetData(ref FORMATETC format) {
            if ((format.tymed & (TYMED.TYMED_HGLOBAL | TYMED.TYMED_ISTREAM)) == 0) {
                return NativeMethods.DV_E_TYMED;
            }
            lock (_sync) {
                return FindLocked(format) != null ? NativeMethods.S_OK : NativeMethods.DV_E_FORMATETC;
            }
        }

        public int GetCanonicalFormatEtc(ref FORMATETC formatIn, out FORMATETC formatOut) {
            formatOut = formatIn;
            formatOut.ptd = IntPtr.Zero;
            return NativeMethods.DATA_S_SAMEFORMATETC;
        }

        public void SetData(ref FORMATETC formatIn, ref STGMEDIUM medium, bool release) {
            try {
                if (medium.unionmember == IntPtr.Zero) {
                    Marshal.ThrowExceptionForHR(NativeMethods.E_NOTIMPL);
                    return;
                }

                byte[] copy;
                TYMED targetTymed;

                if ((medium.tymed & TYMED.TYMED_HGLOBAL) != 0 || (formatIn.tymed & TYMED.TYMED_HGLOBAL) != 0) {
                    ulong size = NativeMethods.GlobalSize(medium.unionmember).ToUInt64();
                    if (size > int.MaxValue) {
                        Marshal.ThrowExceptionForHR(NativeMethods.E_NOTIMPL);
                        return;
                    }
                    int len = (int)size;
                    copy = new byte[len];
                    if (len > 0) {
                        IntPtr ptr = NativeMethods.GlobalLock(medium.unionmember);
                        if (ptr == IntPtr.Zero) {
                            Marshal.ThrowExceptionForHR(NativeMethods.E_NOTIMPL);
                            return;
                        }
                        try {
                            Marshal.Copy(ptr, copy, 0, len);
                        } finally {
                            NativeMethods.GlobalUnlock(medium.unionmember);
                        }
                    }
                    targetTymed = TYMED.TYMED_HGLOBAL;
                } else if ((medium.tymed & TYMED.TYMED_ISTREAM) != 0 || (formatIn.tymed & TYMED.TYMED_ISTREAM) != 0) {
                    copy = ReadStreamBytes(medium.unionmember);
                    if (copy == null) {
                        Marshal.ThrowExceptionForHR(NativeMethods.E_NOTIMPL);
                        return;
                    }
                    targetTymed = TYMED.TYMED_ISTREAM;
                } else {
                    Marshal.ThrowExceptionForHR(NativeMethods.E_NOTIMPL);
                    return;
                }

                lock (_sync) {
                    FormatEntry existing = FindLocked(formatIn);
                    if (existing != null) {
                        existing.Data = copy;
                        existing.Format = formatIn;
                        existing.Format.ptd = IntPtr.Zero;
                        existing.Format.tymed = targetTymed;
                    } else {
                        FORMATETC stored = formatIn;
                        stored.ptd = IntPtr.Zero;
                        stored.tymed = targetTymed;
                        _entries.Add(new FormatEntry { Format = stored, Data = copy });
                    }
                }
            } finally {
                if (release) {
                    NativeMethods.ReleaseStgMedium(ref medium);
                }
            }
        }

        public IEnumFORMATETC EnumFormatEtc(DATADIR direction) {
            if (direction != DATADIR.DATADIR_GET) {
                Marshal.ThrowExceptionForHR(NativeMethods.E_NOTIMPL);
                return null;
            }
            lock (_sync) {
                FORMATETC[] snapshot = new FORMATETC[_entries.Count];
                for (int i = 0; i < _entries.Count; i++) {
                    snapshot[i] = _entries[i].Format;
                }
                return new FormatEnumerator(snapshot, 0);
            }
        }

        public int DAdvise(ref FORMATETC pFormatetc, ADVF advf, IAdviseSink adviseSink, out int connection) {
            connection = 0;
            return NativeMethods.OLE_E_ADVISENOTSUPPORTED;
        }

        public void DUnadvise(int connection) {
            Marshal.ThrowExceptionForHR(NativeMethods.OLE_E_ADVISENOTSUPPORTED);
        }

        public int EnumDAdvise(out IEnumSTATDATA enumAdvise) {
            enumAdvise = null;
            return NativeMethods.OLE_E_ADVISENOTSUPPORTED;
        }
    }

    internal sealed class DragDropSource : NativeMethods.IDropSource {
        private readonly bool _swapped;
        public volatile bool CancelRequested;

        public DragDropSource(bool swapped) {
            _swapped = swapped;
        }

        public int QueryContinueDrag(bool fEscapePressed, uint grfKeyState) {
            if (fEscapePressed || CancelRequested) {
                return NativeMethods.DRAGDROP_S_CANCEL;
            }
            uint expectedMask = _swapped ? NativeMethods.MK_RBUTTON : NativeMethods.MK_LBUTTON;
            if ((grfKeyState & expectedMask) == 0) {
                return NativeMethods.DRAGDROP_S_DROP;
            }
            return NativeMethods.S_OK;
        }

        public int GiveFeedback(uint dwEffect) {
            return NativeMethods.DRAGDROP_S_USEDEFAULTCURSORS;
        }
    }

    internal sealed class DragRequest {
        public string type { get; set; }
        public int id { get; set; }
        public string[] paths { get; set; }
        public string label { get; set; }
    }

    internal static class Program {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
        private static readonly object JsonLock = new object();
        private static readonly object OutputLock = new object();
        private static readonly object QueueLock = new object();
        private static readonly StreamWriter OutWriter = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        private static readonly StreamReader InReader = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        private static DragRequest _pendingRequest;
        private static volatile DragDropSource _activeSource;
        private static bool _shouldQuit;
        private static readonly AutoResetEvent WorkSignal = new AutoResetEvent(false);

        private static void Emit(Dictionary<string, object> payload) {
            string line;
            lock (JsonLock) {
                line = Json.Serialize(payload);
            }
            lock (OutputLock) {
                OutWriter.WriteLine(line);
                OutWriter.Flush();
            }
        }

        private static DragRequest ParseRequest(string line) {
            lock (JsonLock) {
                return Json.Deserialize<DragRequest>(line);
            }
        }

        private static bool AttachDragBadge(
            System.Runtime.InteropServices.ComTypes.IDataObject dataObject,
            string[] paths,
            string explicitLabel
        ) {
            try {
                Type helperType = Type.GetTypeFromCLSID(new Guid("4657278A-411B-11d2-839A-00C04FD918D0"));
                if (helperType == null) return false;
                NativeMethods.IDragSourceHelper helper = Activator.CreateInstance(helperType) as NativeMethods.IDragSourceHelper;
                if (helper == null) return false;

                string text = explicitLabel;
                if (string.IsNullOrEmpty(text)) {
                    if (paths.Length == 1) {
                        text = Path.GetFileName(paths[0].TrimEnd('\\', '/'));
                        if (string.IsNullOrEmpty(text)) text = paths[0];
                    } else {
                        text = paths.Length + " items";
                    }
                }

                bool singleDir = paths.Length == 1 && Directory.Exists(paths[0]);
                const int maxWidth = 240;
                const int height = 28;
                int width;
                using (var measureBmp = new Bitmap(1, 1))
                using (var mg = Graphics.FromImage(measureBmp))
                using (var font = new Font("Segoe UI", 9.0f, FontStyle.Regular, GraphicsUnit.Pixel)) {
                    SizeF sz = mg.MeasureString(text, font);
                    width = Math.Max(72, Math.Min(maxWidth, (int)Math.Ceiling(sz.Width) + 34));
                }

                using (var bmp = new Bitmap(width, height, System.Drawing.Imaging.PixelFormat.Format32bppArgb))
                using (var g = Graphics.FromImage(bmp))
                using (var font = new Font("Segoe UI", 9.0f, FontStyle.Regular, GraphicsUnit.Pixel)) {
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
                    g.Clear(Color.FromArgb(0, 0, 0, 0));

                    var rect = new Rectangle(1, 1, width - 2, height - 2);
                    using (var path = CreateRoundedRect(rect, 7))
                    using (var bg = new SolidBrush(Color.FromArgb(232, 30, 34, 42)))
                    using (var border = new Pen(Color.FromArgb(220, 96, 165, 250), 1f)) {
                        g.FillPath(bg, path);
                        g.DrawPath(border, path);
                    }

                    using (var iconBrush = new SolidBrush(singleDir ? Color.FromArgb(255, 245, 196, 81) : Color.FromArgb(255, 96, 165, 250))) {
                        g.FillEllipse(iconBrush, 10, 10, 8, 8);
                    }

                    using (var textBrush = new SolidBrush(Color.FromArgb(255, 243, 244, 246))) {
                        var fmt = new StringFormat {
                            Alignment = StringAlignment.Near,
                            LineAlignment = StringAlignment.Center,
                            Trimming = StringTrimming.EllipsisCharacter,
                            FormatFlags = StringFormatFlags.NoWrap
                        };
                        g.DrawString(text, font, textBrush, new RectangleF(24, 1, width - 30, height - 2), fmt);
                    }

                    IntPtr hbmp = bmp.GetHbitmap(Color.FromArgb(0));
                    var sdi = new NativeMethods.SHDRAGIMAGE {
                        sizeDragImage = new NativeMethods.SIZE { cx = width, cy = height },
                        ptOffset = new NativeMethods.POINT { X = 12, Y = height },
                        hbmpDragImage = hbmp,
                        crColorKey = 0xFFFFFFFFu
                    };
                    int hr = helper.InitializeFromBitmap(ref sdi, dataObject);
                    if (hr < 0) {
                        NativeMethods.DeleteObject(hbmp);
                        return false;
                    }
                    // Ownership transfers to IDragSourceHelper on S_OK.
                    return true;
                }
            } catch {
                return false;
            }
        }

        private static GraphicsPath CreateRoundedRect(Rectangle bounds, int radius) {
            int d = radius * 2;
            var path = new GraphicsPath();
            path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
            path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
            path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
            path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        private static List<string> NormalizeExistingPaths(IEnumerable<string> rawPaths) {
            var valid = new List<string>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (rawPaths == null) return valid;
            foreach (string raw in rawPaths) {
                if (string.IsNullOrWhiteSpace(raw)) continue;
                try {
                    string full = Path.GetFullPath(raw.Trim());
                    if ((File.Exists(full) || Directory.Exists(full)) && seen.Add(full)) {
                        valid.Add(full);
                    }
                } catch {
                    // Ignore malformed path
                }
            }
            return valid;
        }

        private static int RunSelfTest(string[] rawPaths) {
            int oleHr = NativeMethods.OleInitialize(IntPtr.Zero);
            try {
                var valid = NormalizeExistingPaths(rawPaths);
                if (valid.Count == 0) {
                    valid.Add(Assembly.GetExecutingAssembly().Location);
                }
                var dataObj = new FileDropDataObject(valid.ToArray());

                var enumerated = new List<int>();
                IEnumFORMATETC en = dataObj.EnumFormatEtc(DATADIR.DATADIR_GET);
                FORMATETC[] buf = new FORMATETC[1];
                int[] fetched = new int[1];
                while (en.Next(1, buf, fetched) == NativeMethods.S_OK && fetched[0] == 1) {
                    enumerated.Add(unchecked((ushort)buf[0].cfFormat));
                }

                var fmt = new FORMATETC {
                    cfFormat = unchecked((short)NativeMethods.CF_HDROP),
                    ptd = IntPtr.Zero,
                    dwAspect = DVASPECT.DVASPECT_CONTENT,
                    lindex = -1,
                    tymed = TYMED.TYMED_HGLOBAL
                };
                STGMEDIUM med;
                dataObj.GetData(ref fmt, out med);
                var decoded = new List<string>();
                try {
                    uint count = NativeMethods.DragQueryFileW(med.unionmember, 0xFFFFFFFFu, null, 0);
                    for (uint i = 0; i < count; i++) {
                        uint chars = NativeMethods.DragQueryFileW(med.unionmember, i, null, 0);
                        var sb = new StringBuilder((int)chars + 2);
                        NativeMethods.DragQueryFileW(med.unionmember, i, sb, (uint)sb.Capacity);
                        decoded.Add(sb.ToString());
                    }
                } finally {
                    NativeMethods.ReleaseStgMedium(ref med);
                }

                bool badgeSupported = AttachDragBadge(dataObj, valid.ToArray(), null);
                Emit(new Dictionary<string, object> {
                    { "type", "self-test" },
                    { "ok", decoded.Count == valid.Count },
                    { "oleHr", oleHr },
                    { "formats", enumerated },
                    { "inputPaths", valid },
                    { "decodedPaths", decoded },
                    { "badgeSupported", badgeSupported }
                });
                return decoded.Count == valid.Count ? 0 : 1;
            } finally {
                if (oleHr == 0 || oleHr == 1) {
                    NativeMethods.OleUninitialize();
                }
            }
        }

        private static void ExecuteDrag(DragRequest req) {
            var valid = NormalizeExistingPaths(req.paths);
            if (valid.Count == 0) {
                Emit(new Dictionary<string, object> {
                    { "type", "drag-result" },
                    { "id", req.id },
                    { "ok", false },
                    { "reason", "no-valid-paths" }
                });
                return;
            }

            IntPtr fgHwnd = NativeMethods.GetForegroundWindow();
            if (fgHwnd == IntPtr.Zero) {
                Emit(new Dictionary<string, object> {
                    { "type", "drag-result" },
                    { "id", req.id },
                    { "ok", false },
                    { "reason", "button-up" }
                });
                return;
            }

            bool swapped = SystemInformation.MouseButtonsSwapped;
            MouseButtons expectedBtn = swapped ? MouseButtons.Right : MouseButtons.Left;
            uint curTid = NativeMethods.GetCurrentThreadId();
            uint fgTid = NativeMethods.GetWindowThreadProcessId(fgHwnd, IntPtr.Zero);
            bool attached = false;

            try {
                if (fgTid != 0 && fgTid != curTid) {
                    attached = NativeMethods.AttachThreadInput(curTid, fgTid, true);
                }

                if ((Control.MouseButtons & expectedBtn) == MouseButtons.None) {
                    Emit(new Dictionary<string, object> {
                        { "type", "drag-result" },
                        { "id", req.id },
                        { "ok", false },
                        { "reason", "button-up" }
                    });
                    return;
                }

                if (attached && NativeMethods.GetCapture() != IntPtr.Zero) {
                    NativeMethods.ReleaseCapture();
                }

                var source = new DragDropSource(swapped);
                _activeSource = source;

                var dataObj = new FileDropDataObject(valid.ToArray());
                AttachDragBadge(dataObj, valid.ToArray(), req.label);

                uint effect;
                int hr = NativeMethods.DoDragDrop(
                    dataObj,
                    source,
                    NativeMethods.DROPEFFECT_COPY | NativeMethods.DROPEFFECT_LINK,
                    out effect);

                string outcome = hr == NativeMethods.DRAGDROP_S_DROP
                    ? "dropped"
                    : (hr == NativeMethods.DRAGDROP_S_CANCEL ? "canceled" : "error");

                Emit(new Dictionary<string, object> {
                    { "type", "drag-result" },
                    { "id", req.id },
                    { "ok", hr == NativeMethods.DRAGDROP_S_DROP || hr == NativeMethods.DRAGDROP_S_CANCEL },
                    { "outcome", outcome },
                    { "effect", effect },
                    { "hresult", hr },
                    { "attached", attached },
                    { "count", valid.Count }
                });
            } catch (Exception ex) {
                Emit(new Dictionary<string, object> {
                    { "type", "drag-result" },
                    { "id", req.id },
                    { "ok", false },
                    { "outcome", "error" },
                    { "reason", ex.Message }
                });
            } finally {
                _activeSource = null;
                if (attached) {
                    NativeMethods.AttachThreadInput(curTid, fgTid, false);
                }
            }
        }

        private static void StdinReaderLoop() {
            try {
                string line;
                while ((line = InReader.ReadLine()) != null) {
                    line = line.Trim();
                    if (line.Length == 0) continue;
                    DragRequest req;
                    try {
                        req = ParseRequest(line);
                    } catch {
                        continue;
                    }
                    if (req == null || string.IsNullOrEmpty(req.type)) continue;

                    if (req.type == "quit") {
                        DragDropSource src = _activeSource;
                        if (src != null) src.CancelRequested = true;
                        lock (QueueLock) {
                            _shouldQuit = true;
                        }
                        WorkSignal.Set();
                        return;
                    }
                    if (req.type == "cancel") {
                        DragDropSource src = _activeSource;
                        if (src != null) src.CancelRequested = true;
                        continue;
                    }
                    if (req.type == "ping") {
                        Emit(new Dictionary<string, object> {
                            { "type", "pong" },
                            { "id", req.id }
                        });
                        continue;
                    }
                    if (req.type == "drag") {
                        bool rejectedBusy = false;
                        lock (QueueLock) {
                            if (_pendingRequest != null || _activeSource != null) {
                                rejectedBusy = true;
                            } else {
                                _pendingRequest = req;
                            }
                        }
                        if (rejectedBusy) {
                            Emit(new Dictionary<string, object> {
                                { "type", "drag-result" },
                                { "id", req.id },
                                { "ok", false },
                                { "reason", "busy" }
                            });
                        } else {
                            WorkSignal.Set();
                        }
                    }
                }
            } catch {
                // Exit cleanly on broken pipe
            } finally {
                DragDropSource src = _activeSource;
                if (src != null) src.CancelRequested = true;
                lock (QueueLock) {
                    _shouldQuit = true;
                }
                WorkSignal.Set();
            }
        }

        [STAThread]
        public static int Main(string[] args) {
            if (args != null && args.Length > 0 && args[0] == "--self-test") {
                var testPaths = new string[Math.Max(0, args.Length - 1)];
                for (int i = 1; i < args.Length; i++) {
                    testPaths[i - 1] = args[i];
                }
                return RunSelfTest(testPaths);
            }

            int oleHr = NativeMethods.OleInitialize(IntPtr.Zero);
            if (oleHr < 0) {
                Emit(new Dictionary<string, object> {
                    { "type", "fatal" },
                    { "reason", "OleInitialize failed: 0x" + oleHr.ToString("X8") }
                });
                return 2;
            }

            var reader = new Thread(StdinReaderLoop);
            reader.IsBackground = true;
            reader.Start();

            Emit(new Dictionary<string, object> {
                { "type", "ready" },
                { "oleHr", oleHr }
            });

            try {
                while (true) {
                    WorkSignal.WaitOne();
                    DragRequest next;
                    bool quit;
                    lock (QueueLock) {
                        quit = _shouldQuit;
                        next = _pendingRequest;
                        _pendingRequest = null;
                    }
                    if (quit) break;
                    if (next != null) {
                        ExecuteDrag(next);
                    }
                }
            } finally {
                NativeMethods.OleUninitialize();
            }
            return 0;
        }
    }
}
