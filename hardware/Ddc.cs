using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.Win32;

public static class Ddc
{
    private const byte InputSource = 0x60;
    private const int DeviceInterfaceName = 1;
    private delegate bool MonitorCallback(IntPtr monitor, IntPtr dc, IntPtr rect, IntPtr data);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct MonitorInfo
    {
        public int Size;
        public int Left, Top, Right, Bottom, WorkLeft, WorkTop, WorkRight, WorkBottom;
        public uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Device;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DisplayDevice
    {
        public int Size;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Description;
        public uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Id;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Key;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct PhysicalMonitor
    {
        public IntPtr Handle;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Description;
    }

    private sealed class Monitor
    {
        public string Id;
        public string Name;
        public IntPtr Handle;
        public int X, Y, Right, Bottom;
    }

    [DllImport("user32.dll")] private static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonitorCallback callback, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool EnumDisplayDevices(string adapter, uint index, ref DisplayDevice device, uint flags);
    [DllImport("dxva2.dll")] private static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr monitor, out uint count);
    [DllImport("dxva2.dll")] private static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr monitor, uint count, [Out] PhysicalMonitor[] physical);
    [DllImport("dxva2.dll")] private static extern bool DestroyPhysicalMonitor(IntPtr monitor);
    [DllImport("dxva2.dll")] private static extern bool GetCapabilitiesStringLength(IntPtr monitor, out uint length);
    [DllImport("dxva2.dll", CharSet = CharSet.Ansi)] private static extern bool CapabilitiesRequestAndCapabilitiesReply(IntPtr monitor, StringBuilder value, uint length);
    [DllImport("dxva2.dll")] private static extern bool GetVCPFeatureAndVCPFeatureReply(IntPtr monitor, byte code, IntPtr type, out uint current, out uint maximum);
    [DllImport("dxva2.dll", SetLastError = true)] private static extern bool SetVCPFeature(IntPtr monitor, byte code, uint value);

    private static void WithMonitors(Action<List<Monitor>> operation)
    {
        var monitors = new List<Monitor>();
        try
        {
            bool enumerated = EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (handle, dc, rect, data) =>
            {
                var info = new MonitorInfo { Size = Marshal.SizeOf(typeof(MonitorInfo)) };
                if (!GetMonitorInfo(handle, ref info)) return true;

                var devices = new List<DisplayDevice>();
                for (uint index = 0; ; index++)
                {
                    var item = new DisplayDevice { Size = Marshal.SizeOf(typeof(DisplayDevice)) };
                    if (!EnumDisplayDevices(info.Device, index, ref item, DeviceInterfaceName)) break;
                    if ((item.Flags & 1) != 0) devices.Add(item);
                }

                // A cloned display may map to multiple devices with no guaranteed handle order.
                uint count;
                if (devices.Count != 1 || string.IsNullOrEmpty(devices[0].Id)
                    || !GetNumberOfPhysicalMonitorsFromHMONITOR(handle, out count) || count != 1) return true;
                var physical = new PhysicalMonitor[1];
                if (!GetPhysicalMonitorsFromHMONITOR(handle, count, physical)) return true;

                var device = devices[0];
                string description = physical[0].Description;
                var model = Regex.Match(device.Id, @"DISPLAY#([^#]+)#", RegexOptions.IgnoreCase);
                string fallback = string.IsNullOrWhiteSpace(description)
                    || description.StartsWith("Generic", StringComparison.OrdinalIgnoreCase)
                    ? (model.Success ? "Monitor " + model.Groups[1].Value : "Monitor Windows")
                    : description;
                monitors.Add(new Monitor {
                    Id = device.Id.ToUpperInvariant(),
                    Name = ReadName(device.Id) ?? fallback,
                    Handle = physical[0].Handle, X = info.Left, Y = info.Top,
                    Right = info.Right, Bottom = info.Bottom
                });
                return true;
            }, IntPtr.Zero);
            if (!enumerated) throw new InvalidOperationException("Nie udało się odczytać ekranów Windows.");
            operation(monitors);
        }
        finally
        {
            foreach (var monitor in monitors) DestroyPhysicalMonitor(monitor.Handle);
        }
    }

    private static string ReadName(string deviceId)
    {
        string[] parts = deviceId.Split('#');
        if (parts.Length < 4) return null;
        try
        {
            string key = @"SYSTEM\CurrentControlSet\Enum\DISPLAY\" + parts[1] + "\\" + parts[2] + @"\Device Parameters";
            using (var registry = Registry.LocalMachine.OpenSubKey(key))
            {
                var edid = registry == null ? null : registry.GetValue("EDID") as byte[];
                if (edid == null || edid.Length < 128) return null;
                string name = null;
                string serial = null;
                for (int i = 54; i < 126; i += 18)
                {
                    if (edid[i] != 0 || edid[i + 1] != 0 || edid[i + 2] != 0) continue;
                    string value = Encoding.ASCII.GetString(edid, i + 5, 13).Trim('\0', '\n', '\r', ' ');
                    if (edid[i + 3] == 0xFC) name = value;
                    if (edid[i + 3] == 0xFF) serial = value;
                }
                if (string.IsNullOrEmpty(name)) return null;
                return string.IsNullOrEmpty(serial) ? name : name + " · " + serial;
            }
        }
        catch (System.Security.SecurityException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
        catch (System.IO.IOException) { return null; }
    }

    private static uint? CurrentInput(IntPtr handle)
    {
        uint current, maximum;
        // MCCS input is a one-byte selector. Some Dell displays duplicate it in the high byte.
        if (!GetVCPFeatureAndVCPFeatureReply(handle, InputSource, IntPtr.Zero, out current, out maximum)) return null;
        current &= 0xff;
        return current == 0 ? (uint?)null : current;
    }

    private static IEnumerable<int> Inputs(IntPtr handle)
    {
        uint length;
        if (!GetCapabilitiesStringLength(handle, out length) || length == 0 || length > 65536) yield break;
        var buffer = new StringBuilder((int)length);
        if (!CapabilitiesRequestAndCapabilitiesReply(handle, buffer, length)) yield break;
        var vcp = Regex.Match(buffer.ToString(), @"\bvcp\s*\(((?>[^()]+|\((?<depth>)|\)(?<-depth>))*)(?(depth)(?!))\)", RegexOptions.IgnoreCase);
        var input = Regex.Match(vcp.Groups[1].Value, @"(?:^|\s|\))60\s*\(([^()]*)\)", RegexOptions.IgnoreCase);
        foreach (var token in input.Groups[1].Value.Split((char[])null, StringSplitOptions.RemoveEmptyEntries))
        {
            int value;
            if (int.TryParse(token, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out value)
                && value > 0 && value <= 255) yield return value;
        }
    }

    public static object[] Scan(bool includeCapabilities, string[] monitorIds)
    {
        object[] results = new object[0];
        var targets = monitorIds == null ? null : new HashSet<string>(monitorIds, StringComparer.OrdinalIgnoreCase);
        WithMonitors(monitors =>
        {
            var selected = monitors.Where(monitor => targets == null || targets.Contains(monitor.Id))
                .OrderBy(monitor => monitor.X).ThenBy(monitor => monitor.Y).ToArray();
            results = new object[selected.Length];
            Parallel.For(0, selected.Length, index =>
            {
                var monitor = selected[index];
                uint? current = CurrentInput(monitor.Handle);
                var reportedInputs = includeCapabilities ? Inputs(monitor.Handle).Distinct().OrderBy(input => input).ToArray() : new int[0];
                var inputs = new SortedSet<int>(reportedInputs);
                if (current.HasValue) inputs.Add((int)current.Value);
                results[index] = new {
                    id = monitor.Id, name = monitor.Name, current = current, inputs = inputs.ToArray(), reportedInputs = reportedInputs,
                    center = new { x = monitor.X + (monitor.Right - monitor.X) / 2, y = monitor.Y + (monitor.Bottom - monitor.Y) / 2 }
                };
            });
        });
        return results;
    }

    public static object[] Apply(string[] ids, uint[] sources)
    {
        var results = new List<object>();
        WithMonitors(monitors =>
        {
            for (int i = 0; i < ids.Length; i++)
            {
                var monitor = monitors.SingleOrDefault(item => item.Id == ids[i]);
                if (monitor == null)
                {
                    results.Add(new { id = ids[i], status = "missing" });
                    continue;
                }
                if (CurrentInput(monitor.Handle) == sources[i])
                {
                    results.Add(new { id = ids[i], status = "unchanged" });
                    continue;
                }
                bool sent = SetVCPFeature(monitor.Handle, InputSource, sources[i]);
                int error = sent ? 0 : Marshal.GetLastWin32Error();
                results.Add(new { id = ids[i], status = sent ? "sent" : "failed", error = "0x" + error.ToString("X8") });
            }
        });
        return results.ToArray();
    }
}
