param([string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class Con {
  [StructLayout(LayoutKind.Explicit, CharSet=CharSet.Unicode)] public struct INPUT_RECORD {
    [FieldOffset(0)] public ushort EventType; [FieldOffset(4)] public int bKeyDown; [FieldOffset(8)] public ushort wRepeatCount;
    [FieldOffset(10)] public ushort wVirtualKeyCode; [FieldOffset(12)] public ushort wVirtualScanCode; [FieldOffset(14)] public char UnicodeChar; [FieldOffset(16)] public uint dwControlKeyState; }
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool FreeConsole();
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool AttachConsole(uint pid);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateFile(string n, uint a, uint s, IntPtr sec, uint c, uint f, IntPtr t);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool WriteConsoleInput(IntPtr h, INPUT_RECORD[] b, uint n, out uint w);
  public static IntPtr H;
  public static void Open(uint pid) { FreeConsole(); if (!AttachConsole(pid)) throw new Exception("attach " + Marshal.GetLastWin32Error());
    H = CreateFile("CONIN$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero); }
  public static void Send(string s) { foreach (char ch in s) { var r = new INPUT_RECORD[2];
      for (int i = 0; i < 2; i++) { r[i].EventType = 1; r[i].bKeyDown = i == 0 ? 1 : 0; r[i].wRepeatCount = 1; r[i].UnicodeChar = ch; r[i].wVirtualKeyCode = (ushort)(ch == '\r' ? 0x0D : 0); }
      uint w; if (!WriteConsoleInput(H, r, 2, out w)) throw new Exception("write " + Marshal.GetLastWin32Error()); } }
}
"@
$probe = Join-Path $PSScriptRoot 'tty-probe.mjs'
if (Test-Path $Out) { Remove-Item $Out }
$p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "node `"$probe`" `"$Out`"" -WindowStyle Minimized -PassThru
Start-Sleep -Milliseconds 2500
[Con]::Open([uint32]$p.Id)
[Con]::Send("1`r");            Start-Sleep -Milliseconds 150
[Con]::Send("TYPEAHEAD`r");    Start-Sleep -Milliseconds 2000
[Con]::Send("12`r");           Start-Sleep -Milliseconds 1200
[Con]::Send("secret`r");       Start-Sleep -Milliseconds 1200
[Con]::Send("after`r");        Start-Sleep -Milliseconds 200
[Con]::Send("quick`r");        Start-Sleep -Milliseconds 1500
if (-not $p.HasExited) { try { $p.Kill() } catch {} ; 'KILLED (did not finish)' }
