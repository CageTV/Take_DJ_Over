# Cue bridge: plays the headphone (PFL) audio straight into channels 3-4 of the
# Mixtrack Go, bypassing Chrome's channel mixer.
#
# Why: Windows exposes the Go as one 4-channel endpoint laid out 0xF (L, R,
# centre, sub) and its driver refuses any other layout. Chrome renders a
# 4-channel AudioContext as quad and remixes the rear pair into L/R for a 3.1
# endpoint, so nothing the page does can reach channels 3-4. This helper opens
# the endpoint in shared mode with the endpoint's OWN mix format, so Windows
# does no remixing at all: what is written to channels 3-4 comes out of the
# headphone jack.
#
# Input: raw little-endian float32 interleaved stereo on stdin (from launch.mjs,
# which receives it from the page over a WebSocket).
# Output: one status line on stdout: "READY ..." or "FAIL ...".
param(
  [Parameter(Mandatory=$true)][string]$EndpointId,
  [int]$InRate = 48000,
  [int]$Pair = 2,
  [int]$BufferMs = 30
)
$ErrorActionPreference = 'Stop'

$code = @"
using System;
using System.IO;
using System.Threading;
using System.Runtime.InteropServices;

namespace TdjCue
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    public class MMDeviceEnumeratorCo { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioClient
    {
        [PreserveSig] int Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
        [PreserveSig] int GetBufferSize(out uint frames);
        [PreserveSig] int GetStreamLatency(out long latency);
        [PreserveSig] int GetCurrentPadding(out uint padding);
        [PreserveSig] int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
        [PreserveSig] int GetMixFormat(out IntPtr format);
        [PreserveSig] int GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr handle);
        [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }

    [ComImport, Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioRenderClient
    {
        [PreserveSig] int GetBuffer(uint frames, out IntPtr data);
        [PreserveSig] int ReleaseBuffer(uint frames, int flags);
    }

    public static class Bridge
    {
        [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);

        static readonly Guid FLOAT_SUB = new Guid("00000003-0000-0010-8000-00aa00389b71");

        // Ring of interleaved stereo frames from the page.
        static float[] ring;
        static int ringFrames, head, count;
        static readonly object gate = new object();
        static volatile bool running = true;

        static void Fail(string msg) { Console.Out.WriteLine("FAIL " + msg); Console.Out.Flush(); }

        public static int Run(string endpointId, int inRate, int pair, int bufferMs)
        {
            timeBeginPeriod(1);
            IMMDeviceEnumerator en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCo();
            IMMDevice dev;
            int hr = en.GetDevice(endpointId, out dev);
            if (hr != 0 || dev == null) { Fail("device not found hr=0x" + hr.ToString("x")); return 1; }

            Guid iidClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
            object o;
            hr = dev.Activate(ref iidClient, 23 /* CLSCTX_ALL */, IntPtr.Zero, out o);
            if (hr != 0) { Fail("activate hr=0x" + hr.ToString("x")); return 1; }
            IAudioClient client = (IAudioClient)o;

            IntPtr fmt;
            hr = client.GetMixFormat(out fmt);
            if (hr != 0) { Fail("mix format hr=0x" + hr.ToString("x")); return 1; }
            int tag = (ushort)Marshal.ReadInt16(fmt, 0);
            int ch = Marshal.ReadInt16(fmt, 2);
            int rate = Marshal.ReadInt32(fmt, 4);
            int bits = Marshal.ReadInt16(fmt, 14);
            bool isFloat = tag == 3;
            if (tag == 0xFFFE)
            {
                byte[] g = new byte[16];
                Marshal.Copy(new IntPtr(fmt.ToInt64() + 24), g, 0, 16);
                isFloat = new Guid(g) == FLOAT_SUB;
            }
            if (!isFloat || bits != 32) { Fail("mix format is not float32 (tag=0x" + tag.ToString("x") + " bits=" + bits + ")"); return 1; }
            if (ch < pair + 2) { Fail("endpoint has " + ch + " channels, need " + (pair + 2)); return 1; }

            hr = client.Initialize(0 /* shared */, 0, (long)bufferMs * 10000, 0, fmt, IntPtr.Zero);
            if (hr != 0) { Fail("initialize hr=0x" + hr.ToString("x")); return 1; }
            uint bufFrames;
            client.GetBufferSize(out bufFrames);

            Guid iidRender = new Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2");
            hr = client.GetService(ref iidRender, out o);
            if (hr != 0) { Fail("render client hr=0x" + hr.ToString("x")); return 1; }
            IAudioRenderClient render = (IAudioRenderClient)o;

            ringFrames = inRate * 2;
            ring = new float[ringFrames * 2];
            Thread reader = new Thread(ReadLoop);
            reader.IsBackground = true;
            reader.Start();

            // Keep the page's audio no more than ~2 buffers behind; anything older
            // is dropped so the headphones never drift late against the master.
            int maxBacklog = Math.Max(1024, (int)((long)inRate * bufferMs * 2 / 1000));
            double step = (double)inRate / rate;
            double frac = 0;
            float[] block = new float[bufFrames * ch];

            hr = client.Start();
            if (hr != 0) { Fail("start hr=0x" + hr.ToString("x")); return 1; }
            Console.Out.WriteLine("READY rate=" + rate + " in=" + inRate + " ch=" + ch + " pair=" + (pair + 1) + "-" + (pair + 2) + " buffer=" + bufFrames);
            Console.Out.Flush();

            while (running)
            {
                uint pad;
                if (client.GetCurrentPadding(out pad) != 0) { Fail("device lost"); return 1; }
                int frames = (int)(bufFrames - pad);
                if (frames > 0)
                {
                    Array.Clear(block, 0, frames * ch);
                    lock (gate)
                    {
                        if (count > maxBacklog)
                        {
                            int drop = count - maxBacklog / 2;
                            head = (head + drop) % ringFrames;
                            count -= drop;
                        }
                        for (int f = 0; f < frames; f++)
                        {
                            if (count < 2) break;
                            int a = head * 2, b = ((head + 1) % ringFrames) * 2;
                            float t = (float)frac;
                            block[f * ch + pair] = ring[a] + (ring[b] - ring[a]) * t;
                            block[f * ch + pair + 1] = ring[a + 1] + (ring[b + 1] - ring[a + 1]) * t;
                            frac += step;
                            while (frac >= 1.0) { frac -= 1.0; head = (head + 1) % ringFrames; count--; }
                        }
                    }
                    IntPtr data;
                    if (render.GetBuffer((uint)frames, out data) == 0)
                    {
                        Marshal.Copy(block, 0, data, frames * ch);
                        render.ReleaseBuffer((uint)frames, 0);
                    }
                }
                Thread.Sleep(2);
            }
            client.Stop();
            return 0;
        }

        static void ReadLoop()
        {
            Stream input = Console.OpenStandardInput();
            byte[] buf = new byte[65536];
            byte[] carry = new byte[8];
            int carried = 0;
            try
            {
                while (true)
                {
                    int n = input.Read(buf, carried, buf.Length - carried);
                    if (n <= 0) break;
                    if (carried > 0) { Buffer.BlockCopy(carry, 0, buf, 0, carried); }
                    int total = n + carried;
                    int frames = total / 8;
                    lock (gate)
                    {
                        for (int i = 0; i < frames; i++)
                        {
                            int tail = (head + count) % ringFrames;
                            ring[tail * 2] = BitConverter.ToSingle(buf, i * 8);
                            ring[tail * 2 + 1] = BitConverter.ToSingle(buf, i * 8 + 4);
                            if (count < ringFrames) count++; else head = (head + 1) % ringFrames;
                        }
                    }
                    carried = total - frames * 8;
                    if (carried > 0) Buffer.BlockCopy(buf, frames * 8, carry, 0, carried);
                }
            }
            catch (Exception) { }
            running = false;
        }
    }
}
"@

try {
  Add-Type -TypeDefinition $code
  exit [TdjCue.Bridge]::Run($EndpointId, $InRate, $Pair, $BufferMs)
} catch {
  Write-Output ("FAIL " + $_.Exception.Message)
  exit 1
}
