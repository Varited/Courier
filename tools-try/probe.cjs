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

const { spawn } = require('child_process');
const exe = process.env.LOCALAPPDATA + '/Courier/courier.exe';
let browser, pill;
async function start(label) {
  if (browser) { await sleep(7000); await browser.close().catch(() => {}); execFileSync('taskkill', ['/F', '/T', '/IM', 'courier.exe']); await sleep(2000); }
  spawn(exe, { detached: true, stdio: 'ignore' }).unref();
  browser = pill = undefined;
  for (let i = 0; i < 40 && !browser; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:9222'); } catch { await sleep(500); } }
  for (let i = 0; i < 20 && !pill; i++) { await sleep(500); for (const p of browser.contexts().flatMap((c) => c.pages())) if ((await p.evaluate(() => document.documentElement.dataset.shell).catch(() => '')) === 'pill') pill = p; }
  await sleep(1500);
  if (!(await pill.evaluate(() => !!document.querySelector('.pill')))) {
    console.log('(first run: skipping the welcome)');
    await pill.evaluate(() => localStorage.setItem('courier.prefs', JSON.stringify({ onboarded: true })));
    await pill.evaluate(() => window.__TAURI_INTERNALS__.invoke('close_welcome')).catch(() => {});
    await pill.reload();
  }
  await sleep(2500); console.log('--', label, 'rest', rect(), await look());
}
const look = () => pill.evaluate(() => { const p = document.querySelector('.pill'); return JSON.stringify({ ...p.dataset, w: p.offsetWidth, h: p.offsetHeight }); });
const frames = async (what) => { const f = await pill.evaluate(RECORD); const w = f.map((x) => x[1] + 'x' + x[2]).filter((x, i, a) => x !== a[i - 1]); console.log(what, w.length, 'distinct sizes:', w.slice(0, 8).join(' '), '...', w.at(-1)); await sleep(400); };
(async () => {
  fs.mkdirSync('shots', { recursive: true });
  await start('first');
  await frames('open'); await frames('close');
  if (process.argv[2] !== 'old') {
    let [x, y] = mid(rect());
    // Dropped in the open, then clicked at once.
    ps(`[W]::SetCursorPos(${x},${y})|Out-Null; Down; Glide ${x} ${y} 400 300; Start-Sleep -m 60; Up; "let go: $(Rect)"; Start-Sleep -m 350; Down; Start-Sleep -m 40; Up; Start-Sleep -m 900; "clicked: $(Rect)"; Shot '1-dragged-and-opened'`).split('\n').forEach((l) => console.log(l));
    console.log(await look());
    await frames('close'); await sleep(600); console.log('closed', rect(), await look()); ps(`Shot '2-closed-where-dropped'`);
    await start('restarted'); 
    await pill.evaluate(() => document.querySelector('.pill button').click()); await sleep(800);
    await pill.evaluate(() => document.querySelector('[aria-label="Stand the pill up"]').click()); await sleep(1200);
    console.log('upright', rect(), await look()); ps(`Shot '3-upright'`);
    await start('restarted upright');
    [x, y] = mid(rect());
    ps(`[W]::SetCursorPos(${x},${y})|Out-Null; Down; Glide ${x} ${y} 700 420; Start-Sleep -m 60; Up`); await sleep(900); console.log('upright, moved', rect(), await look());
    [x, y] = mid(rect());
    ps(`[W]::SetCursorPos(${x},${y})|Out-Null; Down; Glide ${x} ${y} 300 744; Start-Sleep -m 60; Up`); await sleep(1500); console.log('back on the taskbar', rect(), await look()); ps(`Shot '4-docked-again'`);
    await start('restarted docked');
    await pill.evaluate(() => document.querySelector('.pill button').click()); await sleep(800);
    await pill.evaluate(() => document.querySelector('[aria-label="Stand the pill up"]').click()); await sleep(1500);
    console.log('stood up from the taskbar', rect(), await look()); ps(`Shot '5-upright-from-taskbar'`);
  }
  // Settings > Accessibility > Visual effects > Animation effects: off.
  execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -Name S -Namespace N -MemberDefinition '[DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint a,uint b,IntPtr c,uint d);'; [N.S]::SystemParametersInfo(0x1043,0,[IntPtr]::Zero,3)`]);
  await start('animation effects off');
  console.log('reduced motion:', await pill.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
  await frames('open'); await frames('close');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
