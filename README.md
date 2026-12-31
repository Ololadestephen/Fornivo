# Fornivo

**Catch stale spreadsheet totals before you send.** Fornivo is a personal agent that finds a report’s linked workbook, tests what a recipient sees in LibreOffice Calc and prepares the original files for handoff.

[Try the judge demo](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo) · [Open the workspace](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/workspace) · [Check a release](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/releases) · [Inspect the Box connector run](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo#box)

[![Switch a quote from its opening total of \$20,000 to its refreshed total of \$40,000](fornivo/web/preview.png)](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/)

## Would you send this quote?

A client is buying ten days of work. Your quote still uses the old daily rate of \$2,000. The supplier has changed it to \$4,000 in a separate workbook. Your client can open the quote, approve \$20,000 and later refresh the link to see **\$40,000**.

Sending only the report makes the mistake harder to spot. The old total still looks plausible when the source is missing. Fornivo tests both deliveries, shows which cell changed and recommends holding the quote until you confirm the rate.

## Try it in a minute

The [interactive demo](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo) uses recorded synthetic checks. It needs no sign-in, verification attempt or model call.

1. [Remove the source](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo#cases-start). Predict whether the total will refresh, then reveal the recorded result.
2. [Replay the supplier’s rate change](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo#history). Check why the earlier ZIP still produces \$30,000 offline.
3. [Try a matching quote](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo#matched). Download the separate sample ZIP and receipt. [Check them together](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/releases?sample=1) or switch receipts to see a mismatch.
4. [Inspect the Box run](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo#box). Compare the saved and reopened file hashes.

For a second example, [review a department budget](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo#budget). A staffing change takes the total from \$85,000 to \$92,500. This example and the downloadable matching quote use local Calc recordings.

## What the agent does

- **Traces dependencies.** Add a report to the [workspace](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/workspace). Fornivo identifies the source path and linked cells. Supply the source, or upload the pair together in a ZIP. Review the exact files and hashes before approving verification.
- **Tests the handoff.** One private Fly Sprite opens the report without its source. A second opens the package and refreshes its links. Fornivo compares saved values, initial displays and recalculated results.
- **Plans the review.** Expand **What Fornivo checked** to inspect the evidence. **Plan my review and draft a note** points to the affected input and prepares recipient instructions. You decide whether the business figures are right.
- **Prepares a release.** Approve export separately. Download the ZIP and save the receipt, or use **Save to Box** to create a private folder with the ZIP, receipt and instructions. The ZIP preserves the original bytes and relative paths.

### How to read the result

Five independent Fly Sprites ran the following checks with LibreOffice Calc 26.2.7.3. Each workbook unit represents \$1,000 in the example. [Inspect the recorded observations](fornivo/web/demo.json).

| Package | Saved | On open | After refresh |
| --- | ---: | ---: | ---: |
| Source missing | 20 | 20 | Blocked |
| Rate 3 | 20 | 20 | 30 |
| Rate 4, same report | 20 | 20 | 40 |
| Rate 3 ZIP replayed offline | 20 | 20 | 30 |
| Separate report saved at 30 | 30 | 30 | 30 |

**Currentness** asks whether the checked files still match. A changed source needs another check. The earlier receipt remains evidence for the original versions. Fornivo compares files when you bring them back. It does no background monitoring.

**Recipient readiness** asks whether the numbers agree on the tested engine. The rate 4 package was current when checked and still required a refresh. For **REFRESH REQUIRED**, confirm the source, extract both files together and refresh trusted links in Calc before relying on the total. Excel may behave differently.

## Where Fly and Box fit

| Path | What runs |
| --- | --- |
| [Fly Box connector](fornivo/live_box.py) | In the recorded integration, a private controller retrieved pinned versions of both synthetic workbooks. Five isolated Sprites ran the checks above with no Box grants or internet access. A separate connector save checked all three files on readback. |
| [Public verification](fornivo/worker_api.py) | The web Sprite handles uploads and approvals. Two private calculation Sprites use temporary Calc profiles with macros disabled. The workers have no Box access. |
| [Save](fornivo/box_cloud.py) and [reopen](fornivo/box_reopen.py) | Visitors authorize their own Box account through OAuth for one operation. The public workspace has no access to the fixture connector. |

In a live OAuth test we saved the rate 4 release on December 30, 2026 and reopened it on December 31. The ZIP and receipt matched by Box file ID, version and SHA-256. Both workbooks matched the receipt. Access was revoked. **Reopening checks integrity.** It leaves the original refresh warning in place and does no new calculation.

To reopen your own release, keep the three-file folder intact. Open [Check a release](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/releases), choose **Reopen from Box**, sign in using the same browser and confirm the ZIP and receipt versions. [Box requires read and write permission for downloads](https://developer.box.com/guides/api-calls/permissions-and-errors/scopes). The reopen client only reads. You can also compare a local ZIP and receipt entirely in your browser. Get the receipt from a trusted sender since a hash match cannot authenticate its author.

## Scope and privacy

- **Linked XLSX** supports one report and one numeric source, up to 64 direct relative cell links and simple arithmetic. Macros, online sources and complex formulas are unsupported. See the [resolver](fornivo/xlsx.py) and [result checks](fornivo/readback.py).
- **CSV and TSV** support a single UTF-8 table. Fornivo checks row widths, dimensions and byte preservation. It cannot establish whether the data is correct.
- **Use non-sensitive files only.** The hosted workspace sends whole files to Fly for temporary processing. The app retains approval hashes, file set digests, expiry times and usage counts. Approvals expire after 15 minutes. Save your receipt before leaving.
- **History** compares recent checks in the tab. Optional device history remembers fingerprints and dates for up to five checks across reloads. Clear it in the workspace. A remembered fingerprint cannot authorize export.
- **Ask Fornivo** answers preset questions locally. Optional **Ask with AI** sends your typed question and result category to NEAR AI. Keep private details out of the question. The [model selects review topics](fornivo/near.py) and the [browser drafts the response](fornivo/web/agent/ask.js) from observations. The model cannot access Box, change the verdict or approve an export.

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

Open the printed address and choose **Judge demo**. This loopback test server uses mocked cloud services and needs no credentials. Use the hosted workspace for a fresh Fly check.

Stop the server with Ctrl+C and run the test suite from the repository root.

```sh
python3 -m unittest discover -s tests -t .
```

To reproduce the generated budget and matching quote with real local calculations, install LibreOffice, its Java UNO bridge and a JDK. The following commands print the results, then start the local workspace with Calc enabled for generated fixtures only.

```sh
python3 -m tests.budget_record
python3 -m tests.budget_record --matched
FORNIVO_CALC_TEST=1 python3 -m tests.pilot_local
```
