# Fornivo

**Fornivo is a spreadsheet verification agent.** It finds a report’s linked source, checks what a recipient sees in LibreOffice Calc, and packages both workbooks with their folder structure intact.

[Try the interactive demo](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo) · [Open the workspace](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/workspace) · [See the Box reopen](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo#box)

[![Fornivo compares a workbook that opens at 20 and refreshes to 40](fornivo/web/preview.png)](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo)

## The problem

Imagine sending a client a quote for ten days of work. The quote pulls a daily rate from a separate workbook. Yesterday you changed the rate from \$2,000 to \$4,000. The quote still opens at \$20,000.

Your client might approve \$20,000, refresh the links and see \$40,000, or be unable to refresh because the rates file is missing. Opening the quote on your own computer can miss the problem because the source is still there.

Fornivo tests the handoff before you send it. It tells you which files to include, which numbers change on refresh, and what the recipient needs to do.

## What the agent does

1. **Finds the source.** Upload a report and Fornivo reads its links to identify the workbook it needs. You can also upload both files together or as a ZIP.
2. **Asks for approval.** Review the file paths, linked cells and file hashes before running a check. Approval covers the entire files, including data outside the linked cells.
3. **Tests the handoff.** One private Fly Sprite opens the report without its source. A second opens the packaged files and refreshes the links. Fornivo compares the saved values, the initial display and the recalculated results.
4. **Prepares the release.** Review the result and approve the export separately. Download the ZIP or choose **Save to Box** to put the ZIP, verification receipt and recipient instructions in a new private folder.

The original files stay byte-for-byte unchanged. If the receipt says **REFRESH REQUIRED**, extract both workbooks together, preserve their folders and refresh trusted links in Calc before relying on the figures.

## What happened when we reopened a release from Box

On December 30, 2026, we used **Save to Box** to put the synthetic rate 4 release in a private folder. On December 31, we signed in again and used **Reopen from Box** on the live site.

- The ZIP and `Verification.json` matched the original save by Box file ID, version ID and SHA-256. Both workbooks inside the ZIP also matched the receipt.
- Fornivo downloaded only those two files, made no changes in Box and confirmed that access was revoked.
- **REFRESH REQUIRED** still applied. The receipt recorded **20 saved, 20 on open and 40 after refresh**. Reopening checked the saved release without running Calc again or checking for newer inputs.

[Check the sample ZIP in your browser](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo#box) or compare `oauth_save.payload_sha256` with `oauth_reopen.download_sha256` in the [public summary](fornivo/web/demo.json). Neither requires a Box account or a verification attempt.

## Check a release you received

Open [Check a release](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/releases) and select the ZIP with `Verification.json` or `Fornivo-receipt.json`. Your browser checks the SHA-256 hash of the ZIP and of each file inside it. Local copies stay in the tab.

If you saved the release in Box, choose **Reopen from Box**. [Box requires read and write permission for downloads](https://developer.box.com/guides/api-calls/permissions-and-errors/scopes). Fornivo uses a separate client that only reads during reopening. Sign in using the same browser, select a private release folder you own and confirm the ZIP and receipt versions. Fornivo checks the versions before and after downloading those two files through the controller. Keep the original three-file folder intact.

Add another release to compare files, recorded cell values or table dimensions. [Try it with the two recorded samples](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/releases?sample=1) and deliberately switch receipts to see a mismatch. These checks use no verification attempts.

A match establishes that the bytes agree with the receipt. Get the receipt from a trusted sender. The check cannot authenticate the sender, recalculate formulas or establish whether newer source data exists.

## See the difference

In the [recorded demo](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo#history), a synthetic report multiplies a linked rate by ten. Five independent Fly Sprites ran these checks in LibreOffice Calc 26.2.7.3.

| Test | Saved in the report | On opening | After refresh |
| --- | ---: | ---: | ---: |
| Source missing | 20 | 20 | Blocked |
| Rate of 3 | 20 | 20 | 30 |
| Rate changed to 4 | 20 | 20 | 40 |
| Earlier ZIP reopened offline | 20 | 20 | 30 |
| Separate report saved with the correct total | 30 | 30 | 30 |

The earlier ZIP still reproduces **30** after the rate changes. Its receipt covers those exact files. The new rate needs its own check, even though the same report opens at **20** in both packages.

## Supported files

| Input | What Fornivo checks |
| --- | --- |
| Linked XLSX report and one numeric XLSX source | Up to 64 direct, relative cell links with simple arithmetic. Macros, online sources and complex formulas are unsupported. |
| One UTF-8 CSV or TSV | Row widths, row and column counts, and whether the original bytes survive packaging. This is a structure check only. |

The public workspace accepts files up to 2 MiB each and ZIPs up to 4 MiB. **Use non-sensitive files only.** Uploads go to Fly for processing. You can verify and download without an account. Save your receipt before leaving.

Workbook results describe the tested version of Calc. Excel may behave differently. A successful check cannot establish whether the underlying rates or business assumptions are correct.

## How it works

- **Python** resolves [workbook links](fornivo/xlsx.py), builds a reproducible ZIP and [checks the observed results](fornivo/readback.py) against the approved files.
- **Fly Sprites** isolate the two [verification workers](fornivo/worker_api.py). They use temporary Calc profiles with macros disabled and have no Box access.
- **Box** serves two roles. The [recorded integration](fornivo/live_box.py) used the Fly Box connector to retrieve specific file versions. The public workspace uses a separate [OAuth controller](fornivo/box_cloud.py) for optional, one-time saves and a separate download session to [reopen saved versions](fornivo/box_reopen.py).

## Run locally

Use Python 3.11 or newer on macOS or Linux.

```sh
git clone https://github.com/Ololadestephen/Fornivo.git
cd Fornivo
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r requirements.txt
python3 -m tests.pilot_local
```

Open the printed address and choose **Judge demo**. This local server replays recorded results and mocks the Fly connection. It requires no cloud credentials. Use the hosted workspace for a fresh check on Fly Sprites.

## Tests

Stop the local server with Ctrl+C, then run the Python suite from the repository root.

```sh
python3 -m unittest -v
```

The tests cover dependency resolution, missing or changed inputs, ZIP integrity, approval boundaries and the recorded examples. Local calculation tests require LibreOffice, its Java UNO bridge and a JDK. They skip when those prerequisites are unavailable.
