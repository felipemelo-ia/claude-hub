# Claude Hub - sensor do Windows (Windows PowerShell 5.1).
# Imprime 1 linha JSON por segundo no stdout e aceita comandos no stdin:
#   media:toggle | media:next | media:prev | quit
# Contadores lidos pelo nome em inglês (PdhAddEnglishCounter), então funciona em Windows pt-BR.
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Windows.Forms
Add-Type -Language CSharp -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class HubNative {
  [StructLayout(LayoutKind.Sequential)]
  struct FMT_VALUE { public uint CStatus; public double Value; }
  [StructLayout(LayoutKind.Sequential)]
  struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }

  [DllImport("pdh.dll", CharSet = CharSet.Unicode, EntryPoint = "PdhOpenQueryW")]
  static extern uint PdhOpenQuery(string src, IntPtr user, out IntPtr query);
  [DllImport("pdh.dll", CharSet = CharSet.Unicode, EntryPoint = "PdhAddEnglishCounterW")]
  static extern uint PdhAddEnglishCounter(IntPtr query, string path, IntPtr user, out IntPtr counter);
  [DllImport("pdh.dll")]
  static extern uint PdhCollectQueryData(IntPtr query);
  [DllImport("pdh.dll")]
  static extern uint PdhGetFormattedCounterValue(IntPtr counter, uint fmt, IntPtr type, out FMT_VALUE val);
  [DllImport("pdh.dll", CharSet = CharSet.Unicode, EntryPoint = "PdhGetFormattedCounterArrayW")]
  static extern uint PdhGetFormattedCounterArray(IntPtr counter, uint fmt, ref uint size, out uint count, IntPtr buf);
  [DllImport("user32.dll")]
  static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
  [DllImport("shell32.dll")]
  static extern int SHQueryUserNotificationState(out int state);
  [DllImport("user32.dll")]
  static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")]
  static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);

  const uint DOUBLE_NOCAP = 0x00000200 | 0x00008000;
  static IntPtr q, cpu, disk, gpu;

  public static void Init() {
    PdhOpenQuery(null, IntPtr.Zero, out q);
    PdhAddEnglishCounter(q, "\\Processor Information(_Total)\\% Processor Utility", IntPtr.Zero, out cpu);
    PdhAddEnglishCounter(q, "\\PhysicalDisk(_Total)\\% Idle Time", IntPtr.Zero, out disk);
    PdhAddEnglishCounter(q, "\\GPU Engine(*)\\Utilization Percentage", IntPtr.Zero, out gpu);
    PdhCollectQueryData(q);
  }

  static double One(IntPtr c) {
    FMT_VALUE v;
    if (c == IntPtr.Zero || PdhGetFormattedCounterValue(c, DOUBLE_NOCAP, IntPtr.Zero, out v) != 0) return -1;
    return v.Value;
  }

  // GPU como o Gerenciador de Tarefas: soma os processos por motor, pega o motor mais ocupado de cada placa.
  static double Gpu() {
    if (gpu == IntPtr.Zero) return -1;
    uint size = 0, count = 0;
    PdhGetFormattedCounterArray(gpu, DOUBLE_NOCAP, ref size, out count, IntPtr.Zero);
    if (size == 0) return -1;
    IntPtr buf = Marshal.AllocHGlobal((int)size);
    try {
      if (PdhGetFormattedCounterArray(gpu, DOUBLE_NOCAP, ref size, out count, buf) != 0) return -1;
      int item = IntPtr.Size + 16;
      var engines = new Dictionary<string, double>();
      for (int i = 0; i < count; i++) {
        IntPtr p = new IntPtr(buf.ToInt64() + (long)i * item);
        string name = Marshal.PtrToStringUni(Marshal.ReadIntPtr(p));
        double val = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(new IntPtr(p.ToInt64() + IntPtr.Size + 8)));
        if (name == null) continue;
        int k = name.IndexOf("luid_");
        if (k < 0) continue;
        string key = name.Substring(k);
        double cur; engines.TryGetValue(key, out cur);
        engines[key] = cur + val;
      }
      var adapters = new Dictionary<string, double>();
      foreach (var e in engines) {
        string luid = e.Key.Substring(0, Math.Max(0, e.Key.IndexOf("_phys")));
        double cur; adapters.TryGetValue(luid, out cur);
        if (e.Value > cur) adapters[luid] = e.Value;
      }
      double best = 0;
      foreach (var a in adapters.Values) if (a > best) best = a;
      return Math.Min(100, best);
    } finally { Marshal.FreeHGlobal(buf); }
  }

  public static double[] Sample() {
    PdhCollectQueryData(q);
    double c = One(cpu), d = One(disk);
    return new double[] {
      c < 0 ? -1 : Math.Min(100, c),
      d < 0 ? -1 : Math.Max(0, Math.Min(100, 100 - d)),
      Gpu()
    };
  }

  public static double IdleSeconds() {
    var li = new LASTINPUTINFO(); li.cbSize = (uint)Marshal.SizeOf(li);
    if (!GetLastInputInfo(ref li)) return 0;
    return ((uint)Environment.TickCount - li.dwTime) / 1000.0;
  }

  // camada transparente que deixa o clique passar (placa de vídeo, controle do computador pelo Claude):
  // o Windows conta como "tela cheia", mas não é filme nem jogo, então a ilha não deve sumir por isso
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
  static extern IntPtr GetWindowLongPtr(IntPtr h, int index);

  public static int NotifyState() {
    int s; if (SHQueryUserNotificationState(out s) != 0) return 0;
    if (s == 2) {
      long ex = GetWindowLongPtr(GetForegroundWindow(), -20).ToInt64();
      if ((ex & 0x80000) != 0 && (ex & 0x20) != 0) return 5; // 0x80000 camada, 0x20 clique atravessa
    }
    return s;
  }

  // O que está na frente: "desktop" (área de trabalho), "shell" (barra de tarefas, menu Iniciar, Alt+Tab)
  // ou "app", seguido do processo dono da janela ("app:1234").
  public static string Foreground() {
    IntPtr h = GetForegroundWindow();
    if (h == IntPtr.Zero) return "shell:0";
    var sb = new StringBuilder(256);
    GetClassName(h, sb, 256);
    string c = sb.ToString();
    uint pid; GetWindowThreadProcessId(h, out pid);
    string kind = "app";
    if (c == "Progman" || c == "WorkerW") kind = "desktop";
    else if (c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd" || c == "NotifyIconOverflowWindow"
      || c == "TopLevelWindowForOverflowXamlIsland" || c == "Windows.UI.Core.CoreWindow"
      || c == "XamlExplorerHostIslandWindow" || c == "MultitaskingViewFrame" || c == "ForegroundStaging") kind = "shell";
    return kind + ":" + pid;
  }
}
"@
[HubNative]::Init()

# --- Música: controle de mídia do Windows (Spotify, YouTube no navegador, etc.) ---
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($op, $type) {
  $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
  if ($t.Wait(1500)) { return $t.Result } else { return $null }
}
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

$lastKey = ''; $art = $null; $title = ''; $artist = ''
function Read-Media {
  if (-not $mgr) { return $null }
  $s = $mgr.GetCurrentSession()
  if (-not $s) { return $null }
  $script:session = $s
  $props = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  if ($props) {
    $key = "$($props.Title)|$($props.Artist)"
    if ($key -ne $script:lastKey) {
      $script:lastKey = $key; $script:title = $props.Title; $script:artist = $props.Artist; $script:art = $null
      if ($props.Thumbnail) {
        try {
          $st = Await ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
          if ($st -and $st.Size -lt 1500000) {
            $net = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($st)
            $ms = New-Object System.IO.MemoryStream
            $net.CopyTo($ms)
            $script:art = 'data:' + $st.ContentType + ';base64,' + [Convert]::ToBase64String($ms.ToArray())
          }
        } catch {}
      }
    }
  }
  $pb = $s.GetPlaybackInfo()
  $tl = $s.GetTimelineProperties()
  $pos = $tl.Position.TotalSeconds; $end = $tl.EndTime.TotalSeconds
  $status = "$($pb.PlaybackStatus)"
  if ($status -eq 'Playing' -and $tl.LastUpdatedTime.Year -gt 2000) {
    $pos += ([DateTimeOffset]::Now - $tl.LastUpdatedTime).TotalSeconds
  }
  if ($end -gt 0) { $pos = [Math]::Min($pos, $end) }
  return @{
    title = $script:title; artist = $script:artist; status = $status
    app = $s.SourceAppUserModelId; pos = [Math]::Round($pos, 1); dur = [Math]::Round($end, 1)
    artKey = $script:lastKey; art = $script:art
  }
}

function Media-Command($cmd) {
  $s = $script:session
  if (-not $s) { return }
  switch ($cmd) {
    'media:toggle' { $null = $s.TryTogglePlayPauseAsync() }
    'media:next' { $null = $s.TrySkipNextAsync() }
    'media:prev' { $null = $s.TrySkipPreviousAsync() }
  }
}

# --- Rede: soma dos adaptadores ativos ---
function Net-Bytes {
  $rx = 0; $tx = 0
  foreach ($n in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
    if ($n.OperationalStatus -ne 'Up' -or $n.NetworkInterfaceType -eq 'Loopback' -or $n.NetworkInterfaceType -eq 'Tunnel') { continue }
    $st = $n.GetIPStatistics(); $rx += $st.BytesReceived; $tx += $st.BytesSent
  }
  return @($rx, $tx)
}

$prevNet = Net-Bytes; $prevT = [DateTime]::UtcNow
$sentArtKey = ''; $tick = 0; $claude = @{ desktop = $false; cli = 0 }
# [Console]::In.ReadLineAsync é síncrono no .NET Framework (trava o loop); StreamReader no stream cru é assíncrono de verdade.
$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
$pending = $reader.ReadLineAsync()
$lastFg = [HubNative]::Foreground()

while ($true) {
  # comandos vindos do hub
  while ($pending.IsCompleted) {
    $line = $pending.Result
    if ($null -eq $line -or $line -eq 'quit') { exit 0 }
    Media-Command $line.Trim()
    $pending = $reader.ReadLineAsync()
  }

  $v = [HubNative]::Sample()
  $now = [DateTime]::UtcNow; $dt = ($now - $prevT).TotalSeconds; if ($dt -le 0) { $dt = 1 }
  $nb = Net-Bytes
  $down = [Math]::Max(0, ($nb[0] - $prevNet[0]) / $dt); $up = [Math]::Max(0, ($nb[1] - $prevNet[1]) / $dt)
  $prevNet = $nb; $prevT = $now

  if ($tick % 2 -eq 0) {
    $procs = @(Get-Process -Name claude -ErrorAction SilentlyContinue)
    $desk = $false; $cli = 0
    foreach ($p in $procs) {
      $path = "$($p.Path)"
      if ($path -match 'WindowsApps|AnthropicClaude|\\Programs\\Claude') { $desk = $true } else { $cli++ }
    }
    $claude = @{ desktop = $desk; cli = $cli }
  }

  $ps = [System.Windows.Forms.SystemInformation]::PowerStatus
  $media = Read-Media
  if ($media) {
    if ($media.artKey -eq $sentArtKey) { $media.Remove('art') } else { $sentArtKey = $media.artKey }
  }

  $out = @{
    t = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
    cpu = [Math]::Round($v[0], 1); disk = [Math]::Round($v[1], 1); gpu = [Math]::Round($v[2], 1)
    down = [Math]::Round($down); up = [Math]::Round($up)
    battery = @{
      percent = [Math]::Round($ps.BatteryLifePercent * 100)
      plugged = ("$($ps.PowerLineStatus)" -eq 'Online')
      present = ("$($ps.BatteryChargeStatus)" -notmatch 'NoSystemBattery')
      remaining = $ps.BatteryLifeRemaining
    }
    idle = [Math]::Round([HubNative]::IdleSeconds())
    notify = [HubNative]::NotifyState()
    fg = $lastFg
    claude = $claude
    media = $media
  }
  [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
  $tick++
  # janela da frente a cada 250 ms (o modo "só na área de trabalho" esconde a ilha logo que um programa vem para a frente)
  for ($k = 0; $k -lt 4; $k++) {
    Start-Sleep -Milliseconds 250
    $f = [HubNative]::Foreground()
    if ($f -ne $lastFg) {
      $lastFg = $f
      [Console]::Out.WriteLine('{"fgOnly":true,"fg":"' + $f + '"}')
      [Console]::Out.Flush()
    }
  }
}
