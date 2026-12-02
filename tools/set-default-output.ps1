# Makes one render endpoint Windows' default output.
# Chrome reads the default device when the page opens and only that device's
# channels are offered to Web Audio, so the Mixtrack Go's headphone pair
# (channels 3-4) exists for the browser only while the Go is the default output.
param([Parameter(Mandatory=$true)][string]$EndpointId)
$ErrorActionPreference = 'Stop'

$code = @"
using System;
using System.Runtime.InteropServices;

namespace TdjDefault
{
    [ComImport, Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IPolicyConfig
    {
        void GetMixFormat([MarshalAs(UnmanagedType.LPWStr)] string name, out IntPtr fmt);
        void GetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string name, int bDefault, out IntPtr fmt);
        void ResetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string name);
        void SetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr endpoint, IntPtr mix);
        void GetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string name, int bDefault, out long def, out long min);
        void SetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string name, ref long period);
        void GetShareMode([MarshalAs(UnmanagedType.LPWStr)] string name, out IntPtr mode);
        void SetShareMode([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr mode);
        void GetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string name, ref Guid key, out IntPtr value);
        void SetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string name, ref Guid key, IntPtr value);
        int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string name, int role);
        int SetEndpointVisibility([MarshalAs(UnmanagedType.LPWStr)] string name, int visible);
    }

    [ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")]
    public class PolicyConfigClient { }

    public static class Switcher
    {
        // Built inside C# on purpose: PowerShell cannot cast the __ComObject that
        // Activator returns to a ComImport interface (measured), but C# can.
        public static int Set(string deviceId, int role)
        {
            var config = (IPolicyConfig)new PolicyConfigClient();
            return config.SetDefaultEndpoint(deviceId, role);
        }
    }
}
"@

Add-Type -TypeDefinition $code
# 0 console, 1 multimedia, 2 communications: keep all three on one device so no
# app silently keeps playing to the old card.
$r0 = [TdjDefault.Switcher]::Set($EndpointId, 0)
$r1 = [TdjDefault.Switcher]::Set($EndpointId, 1)
$r2 = [TdjDefault.Switcher]::Set($EndpointId, 2)
Write-Output ("roles 0/1/2 -> " + $r0 + "/" + $r1 + "/" + $r2)
