const { chromium } = require('playwright-core');
const { execFileSync } = require('child_process');
const fs = require('fs');
const ps = (code) => execFileSync('powershell', ['-NoProfile', '-Command', `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public class W { 
 [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint f,int x,int y,uint d,int e);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c,string t);
 [StructLayout(LayoutKind.Sequential)] public struct R { public int l,t,r,b; }
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out R r);
}
"@
[W]::SetProcessDPIAware() | Out-Null
function Rect { $h=[W]::FindWindow([NullString]::Value,'Courier Pill'); $r=New-Object W+R; [W]::GetWindowRect($h,[ref]$r)|Out-Null; "$($r.l),$($r.t),$($r.r),$($r.b)" }
function Down { [W]::mouse_event(2,0,0,0,0) }
function Up { [W]::mouse_event(4,0,0,0,0) }
function Glide($x1,$y1,$x2,$y2) { 1..25 | % { [W]::SetCursorPos([int]($x1+($x2-$x1)*$_/25),[int]($y1+($y2-$y1)*$_/25)) | Out-Null; Start-Sleep -Milliseconds 16 } }
function Shot($n) { $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $m=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($m); $g.CopyFromScreen(0,0,0,0,$m.Size); $m.Save("$PWD/shots/$n.png") }
${code}`], { encoding: 'utf8' }).trim();
const rect = () => ps('Rect').split(',').map(Number);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mid = (r) => [Math.round((r[0] + r[2]) / 2), Math.round((r[1] + r[3]) / 2)];
const RECORD = () => new Promise((done) => {
  const out = []; const t0 = performance.now();
  const step = () => { const p = document.querySelector('.pill'); const r = p.getBoundingClientRect();
    out.push([Math.round(performance.now() - t0), Math.round(r.width), Math.round(r.height), innerWidth, innerHeight]);
    performance.now() - t0 < 900 ? requestAnimationFrame(step) : done(out); };
  p0 = document.querySelector('.pill button'); p0.click(); requestAnimationFrame(step);
});
(async () => {
  fs.mkdirSync('shots', { recursive: true });
  let browser;
  for (let i = 0; i < 30 && !browser; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:9222'); } catch { await sleep(1000); } }
  const pages = () => browser.contexts().flatMap((c) => c.pages());
  await sleep(3000);
  let pill;
  for (const p of pages()) { const k = await p.evaluate(() => document.documentElement.dataset.shell); console.log('window', k); if (k === 'pill') pill = p; }
  await pill.evaluate(() => localStorage.setItem('courier.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('courier.prefs') || '{}'), onboarded: true })));
  for (const p of pages()) if (await p.evaluate(() => document.documentElement.dataset.shell) === 'welcome') ps(`Get-Process msedgewebview2 | Out-Null`), await p.evaluate(() => window.__TAURI_INTERNALS__.invoke('close_welcome')).catch(() => {});
  await pill.reload(); await sleep(2500);
  console.log('reduced motion:', await pill.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), 'dpr', await pill.evaluate(() => devicePixelRatio));
  console.log('rest', rect());
  for (const what of ['open', 'close']) {
    const f = await pill.evaluate(RECORD);
    console.log(what, f.length, 'frames [ms,w,h,winW,winH]:', JSON.stringify(f.filter((_, i) => i < 12 || i % 6 === 0)));
    await sleep(500);
  }
  console.log('rest', rect());
  // A real drag, then a real click.
  let r = rect(); let [x, y] = mid(r);
  ps(`[W]::SetCursorPos(${x},${y})|Out-Null; Down; Glide ${x} ${y} 400 300; Start-Sleep -m 100; Up; "just after: $(Rect)"; Shot 'dragged'`).split('\n').forEach((l) => console.log(l));
  await sleep(900); r = rect(); console.log('0.9s after drag', r); ps(`Shot 'dragged-later'`);
  [x, y] = mid(r);
  console.log(ps(`[W]::SetCursorPos(${x},${y})|Out-Null; Start-Sleep -m 200; Down; Start-Sleep -m 60; Up; 1..5 | % { Start-Sleep -m 60; Shot "opening-$_"; Rect }`));
  await sleep(800); console.log('open at', rect(), await pill.evaluate(() => document.querySelector('.pill').dataset.open)); ps(`Shot 'opened'`);
  await pill.evaluate(() => document.querySelector('.pill button').click()); await sleep(1000); console.log('closed at', rect()); ps(`Shot 'closed'`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
