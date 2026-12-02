# Puts a four-channel render endpoint on the Quadraphonic layout (mask 0x33:
# front L/R + rear L/R). The Mixtrack Go's card is four channels: 1-2 the main
# jack, 3-4 the headphone jack. Chrome renders a four-channel AudioContext as
# quad, so only a quad endpoint passes channels 3-4 straight to the headphones.
# Any other layout (e.g. 0xf = L/R + centre + sub) makes Windows remix the rear
# pair into the front pair and the headphones stay silent.
# Same call the Sound control panel makes - no admin rights needed.
param([Parameter(Mandatory=$true)][string]$EndpointId, [int]$Mask = 0x33)
$ErrorActionPreference = 'Stop'

$code = @"
using System;
using System.Runtime.InteropServices;

namespace TdjLayout
{
    [ComImport, Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IPolicyConfig
    {
        [PreserveSig] int GetMixFormat([MarshalAs(UnmanagedType.LPWStr)] string name, out IntPtr fmt);
        [PreserveSig] int GetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string name, int bDefault, out IntPtr fmt);
        [PreserveSig] int ResetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string name);
        [PreserveSig] int SetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr endpoint, IntPtr mix);
    }

    [ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")]
    public class PolicyConfigClient { }

    public static class Layout
    {
        const short EXTENSIBLE = unchecked((short)0xFFFE);

        static bool IsExt4(IntPtr f)
        {
            return f != IntPtr.Zero
                && Marshal.ReadInt16(f, 0) == EXTENSIBLE
                && Marshal.ReadInt16(f, 2) == 4
                && Marshal.ReadInt16(f, 16) >= 22;
        }

        static IntPtr CopyWithMask(IntPtr f, int mask)
        {
            int size = 18 + Marshal.ReadInt16(f, 16);
            byte[] buf = new byte[size];
            Marshal.Copy(f, buf, 0, size);
            BitConverter.GetBytes(mask).CopyTo(buf, 20);
            IntPtr p = Marshal.AllocHGlobal(size);
            Marshal.Copy(buf, 0, p, size);
            return p;
        }

        public static string Apply(string id, int mask)
        {
            var cfg = (IPolicyConfig)new PolicyConfigClient();
            IntPtr dev, mix;
            int hr = cfg.GetDeviceFormat(id, 0, out dev);
            if (hr != 0 || dev == IntPtr.Zero) return "FAIL read device format hr=0x" + hr.ToString("x");
            if (cfg.GetMixFormat(id, out mix) != 0) mix = IntPtr.Zero;
            try
            {
                if (!IsExt4(dev)) return "SKIP not a four-channel extensible format (" + Marshal.ReadInt16(dev, 2) + " ch)";
                int cur = Marshal.ReadInt32(dev, 20);
                if (cur == mask) return "OK already 0x" + cur.ToString("x");
                IntPtr nd = CopyWithMask(dev, mask);
                IntPtr nm = IsExt4(mix) ? CopyWithMask(mix, mask) : nd;
                try
                {
                    hr = cfg.SetDeviceFormat(id, nd, nm);
                }
                finally
                {
                    if (nm != nd) Marshal.FreeHGlobal(nm);
                    Marshal.FreeHGlobal(nd);
                }
                if (hr != 0) return "FAIL set 0x" + cur.ToString("x") + " -> 0x" + mask.ToString("x") + " hr=0x" + hr.ToString("x");
                IntPtr after;
                int now = -1;
                if (cfg.GetDeviceFormat(id, 0, out after) == 0 && after != IntPtr.Zero)
                {
                    now = Marshal.ReadInt32(after, 20);
                    Marshal.FreeCoTaskMem(after);
                }
                return (now == mask ? "OK changed 0x" : "FAIL still 0x") + (now == mask ? cur.ToString("x") + " -> 0x" + now.ToString("x") : now.ToString("x"));
            }
            finally
            {
                Marshal.FreeCoTaskMem(dev);
                if (mix != IntPtr.Zero) Marshal.FreeCoTaskMem(mix);
            }
        }
    }
}
"@

Add-Type -TypeDefinition $code
$r = [TdjLayout.Layout]::Apply($EndpointId, $Mask)
Write-Output $r
if ($r -like 'FAIL*') { exit 1 }
