---
description: What the Courier file firewall checks, and what Strict, Balanced, and Off do.
---

# File safety

Courier checks files for known tricks before they reach you. Try a name and see what it decides.

<div class="demo-box">
<FileCheck />
</div>

## Choose a level

Set this in **Settings → File firewall**.

| Level | What happens |
|---|---|
| **Strict** | Blocks anything flagged, including ordinary installers and scripts. |
| **Balanced** | Blocks disguised files and warns about risky ones. This is the default. |
| **Off** | Blocks nothing. Warnings still show. |

## What it looks for

**Blocked in Balanced and Strict**

- Double extensions, such as `invoice.pdf.exe`
- Hidden characters that reverse part of a name to fake its extension
- `.lnk`, `.scr`, `.pif`, and `.hta` files

**Flagged with a warning in Balanced, blocked in Strict**

- Programs and installers, such as `.exe`, `.msi`, `.dmg`, and `.apk`
- Scripts, such as `.bat`, `.ps1`, `.sh`, and `.py`
- Office files with macros, such as `.docm` and `.xlsm`

::: warning It is not antivirus
Before you accept, Courier only has the name, type, and size to go on. A **Safe** result means nothing looked wrong there. It is not a scan of the contents.
:::

<style>
.demo-box { margin: 28px 0; padding: 28px; border-radius: var(--r-tile); background: var(--c-tile); }
</style>
