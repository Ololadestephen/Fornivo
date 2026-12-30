# Fornivo

**Catch stale numbers before you send a spreadsheet.** Fornivo is a personal agent that finds a workbook’s linked source, tests what a recipient sees in LibreOffice Calc and packages the original files together. You approve the files for verification and approve the ZIP separately.

[Live site](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/) · [Explore the Judge demo](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo) · [Open the workspace](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/workspace) · [Inspect the recorded evidence](fornivo/web/demo.json)

**For judges** · [One-minute walkthrough](#what-happens-when-the-source-changes) · [Box and Fly Sprites](#where-box-and-fly-sprites-fit) · [Reproduce the samples](#check-the-samples-locally) · [Supported files and limits](#public-pilot)

[![Fornivo checks a linked workbook that opens at 20 and refreshes to 40](fornivo/web/preview.png)](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo)

## What happens when the source changes?

A consultant’s quote could open at $20,000 and jump to $40,000 after refreshing supplier rates. That is an illustration. The synthetic workbook in the demo contains a single unitless calculation. It **opened at 20** with either version of its source. Calc returned **30** with the earlier rate and **40** with the later one. The earlier ZIP still reproduced 30 offline. Omitting the source blocked verification even though 20 remained visible.

**Try it in a minute.** Predict the quote at rates 3 and 4, then [compare the two releases](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo#history). Switch between **Before change** and **After change**. The older ZIP still reproduces 30 offline, but its receipt cannot cover the newer rate. Neither package updates the report’s saved value. The recorded comparison uses no account or verification attempt.

Open **How Fornivo used Box and Fly Sprites** to inspect the connector run. The example assigns $1,000 to each unit for illustration. The underlying observations remain unitless.

**[Inspect the direct Save to Box test](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo#box).** Expand the three file names to inspect the uploaded hashes. Choose **Check sample ZIP** to compare the public sample in your browser with the SHA-256 recorded at upload. This checks the package without contacting Box. The workbook still needs a refresh. To save your own files, verify them in the workspace and approve the export.

## Where Box and Fly Sprites fit

| Path | What ran | What you can inspect |
| --- | --- | --- |
| Recorded Box integration | A restricted controller used the **Box connector on Fly Sprites** to read pinned synthetic files. A separate follow-up run recorded ten version-pinned downloads, five independent verifier forks and nine Calc profiles. The workers had no Box access. | [Connector guard](gate0/box_probe.py), [pinned downloads](fornivo/live_box.py), [isolation and receipt checks](fornivo/acceptance.py) |
| Public pilot | A web Sprite accepts anonymous uploads. Two private Sprites test the missing source and replay the package in separate Calc profiles. They are reused across jobs. The calculation workers have no Box permissions. A separate, optional OAuth controller handles direct saves. | [Verification and approvals](fornivo/pilot.py), [private worker](fornivo/worker_api.py), [result validation](fornivo/readback.py) |
| Private workspace | A local release ledger tracks version changes and blocks outdated exports. Optional personal Box access uses a separately configured OAuth app. | [Workflow](fornivo/workflow.py), [ledger](fornivo/ledger.py), [Box sign-in](fornivo/box_oauth.py) |
| Private Box save | A temporary controller rechecked both synthetic originals and saved three new files in a private folder. It read each saved version back, compared every byte and rechecked both originals. | [Create-only controller](fornivo/box_save.py), [recipient documents](fornivo/delivery.py), [mocked failure tests](tests/test_box_save.py) |

**Which path am I seeing?** The judge demo replays synthetic results and can compare the public sample ZIP locally. The public workspace accepts direct uploads, runs new checks on two private Sprites and offers optional Box sign-in. The earlier controller used the Fly Box connector with a dedicated fixture account. Its credentials and private ledger are never required to inspect the demo.

The public [evidence summary](fornivo/web/demo.json) includes the five original cases and a separate `connector_run` record. Compare its rate 4 ZIP hash with `cases.rate4.zip`. The later `box_save.readback_sha256` record includes the same ZIP and the hashes of the two companion files. The direct sign-in test recorded the upload hashes in `oauth_save.payload_sha256` and checked the versions, sizes and SHA-1 checksums Box returned. These records describe the tested versions only. Private provider receipts, account identifiers and credentials stay outside the repository.

## Check the samples locally

From the repository root on macOS or Linux with Python 3.11 or newer, run the following offline checks after installing dependencies.

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r requirements.txt
python3 -m unittest -v tests.test_demo tests.test_xlsx tests.test_formatting
```

These tests regenerate the samples, check archive hashes and reject changed or unsupported inputs. With LibreOffice, its Java UNO bridge and a JDK installed, the formatting test also re-saves a generated source and checks the real Calc result. The engine test skips when prerequisites are missing. Run `python3 -m unittest -v` for the full Python suite. No test in this command creates a Sprite or requires Box credentials.

### Run the judge demo from a checkout

After installing the Python dependencies above, start the loopback test server from the repository root.

```sh
python3 -m tests.pilot_local
```

Open the printed loopback address and choose **Judge demo**. Try **Compare releases**, **Try the offline replay** and **Check sample ZIP**. The last action hashes the locally generated rate 4 archive in the browser and compares it with the recorded upload. It never signs in to Box. Stop the server with Ctrl+C.

This harness runs with mocked Fly transport, a disposable counter and no cloud credentials. The recorded demo works without Calc. The local XLSX verification path requires the macOS prerequisites in [Local Gate 0](#local-gate-0) and `FORNIVO_CALC_TEST=1`. It accepts only the generated sample pair. Use the [deployed workspace](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/workspace) for a fresh check on Fly Sprites.

For **REFRESH REQUIRED**, recipients must extract both workbooks together, preserve the folders and refresh trusted links in the tested engine. The ZIP retains the original bytes and saved values. Save the receipt separately. This checks supported behavior in Calc and makes no claim about Excel or the underlying business figures.

## Public pilot

Choose **Judge demo** on the home page or in the workspace to open `/demo`. Predict what happens when LibreOffice Calc refreshes a linked cell, or reveal the result immediately. Compare the saved value, first display and refreshed result across five recorded checks on synthetic files from independent Fly Sprites. Try the missing source and replay the earlier ZIP after the rate changes. You can inspect the file hashes, save all five results and download the sample ZIPs. Exploring the demo uses no verification attempts.

The [workspace](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/workspace) shows the remaining shared attempts when you open the picker. Choose **Use sample files** to review the rate 4 example or **Choose files** to review your own. Both paths require approval before **Run verification** spends a shared attempt. The count is a snapshot and reserves no capacity.

The results timeline describes the checks in the completed receipt. For a linked workbook it shows the dependency, missing-source control, number of displayed values that changed during refresh and delivery advice. For a table it shows the original structure and ZIP comparison. Expand **File details and ZIP hash** to inspect the package before approving export.

No account or Box setup is needed. Use non-sensitive files only. Review the exact file names and hashes, approve verification, then approve the whole-file export. The browser compares the downloaded ZIP with the receipt before saving it.

| Selection | What gets checked |
| --- | --- |
| One linked XLSX report and its numeric XLSX source, loose or in a ZIP | A missing-source control and a separate ZIP replay in LibreOffice Calc. Compare saved, first displayed and refreshed results for up to 64 supported linked cells. |
| One UTF-8 CSV or TSV | Two workers parse the original and its ZIP copy. They check row widths, row and column counts and file hashes. This checks structure only. |

The pilot accepts files up to 2 MiB each and ZIPs up to 4 MiB. Tables are limited to 50,000 rows, 256 columns and 200,000 cells. Avoid formula-like fields, embedded delimiters, embedded quotes and multiline values. Workbook support is limited to one relative link to a numeric workbook and simple arithmetic. A **REFRESH REQUIRED** ZIP retains the saved values. Extract all files together and refresh trusted links in the tested engine before relying on the results.

Each step sends your files to the pilot over HTTPS. It processes one request at a time. Two private Sprites are reused across jobs with fresh Calc processes and temporary profiles. The application persists usage counts, approval hashes, snapshot digests and expiration metadata. Files and receipts are unavailable to other visitors through the app. Save your receipt before leaving. Each approval expires in 15 minutes. A receipt covers only the uploaded snapshot.

Visitors share 25 verification attempts. The persistent counter includes four earlier deployment checks, giving a lifetime limit of 29. New checks close on 14 January 2027 at 00:00 UTC or earlier if attempts or credits run out. The three Sprites occupy all free-plan slots. The private workspace below needs empty slots for fresh runs.

### Save a release to Box

After verification, review the result and approve export. **Download ZIP** still works without Box. To keep a release in your Box account, choose **Save to Box**. This uses no additional verification attempt.

**Save directly from the [public workspace](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/workspace)**

1. Choose **Sign in to Box** and authorize Fornivo in the Box window. No installation or developer setup is needed for visitors.
2. Choose **All Files** or a private folder you own. Check the account name and destination, then select **Save 3 files here**.
3. Choose **Open in Box** to see the new subfolder. It contains the verified ZIP, `Verification.json` and `Recipient instructions.txt`. For **REFRESH REQUIRED**, the original report still opens with its saved values. Extract the ZIP and refresh trusted links before using the figures.

Box requests [read and write access](https://developer.box.com/guides/api-calls/permissions-and-errors/scopes). The controller identifies your account, lists private folders, creates a new folder and files, and checks the file versions, sizes and SHA-1 checksums returned by Box. It holds the access token in memory for one save, requests revocation on completion, cancellation or session expiry, and discards refresh tokens. If a save is interrupted, check Box for an incomplete folder before retrying. Fornivo leaves existing files untouched.

**What the live test covered.** On 30 December 2026 the owner signed in through the Fornivo OAuth app and saved the recorded rate 4 release to a private folder in the synthetic account. The controller confirmed three new files against the approved bytes using Box metadata, rechecked both original versions and confirmed token revocation. The ZIP matched the [recorded rate 4 hash](fornivo/web/demo.json). The separate Fly connector test also downloaded the three saved versions for byte comparison. Neither check predicts the access policies of another Box account.

**Other ways to save.** If sign-in is unavailable, download the ZIP or expand **Other ways to save**. With Box Drive, choose a destination, confirm the three files and check [Box Drive sync](https://support.box.com/hc/en-us/articles/50770831834003-Box-Drive-How-Moves-and-Copies-Reach-Box) before sharing. The browser can check local files only in that mode. You can also download the files separately and upload them to Box yourself.

### Deployment checks

The public entry point is `fornivo.public`. Only its HTTP service is public. The `missing` and `replay` instances of `fornivo.worker_api` listen behind separate internal service grants. Keep Box and other connectors unavailable on all three Sprites. Deny external egress on the two calculation workers, enforce unprivileged execution, and verify the compiled Calc bridge hash on both workers before opening access. Run `python3 -m fornivo.pilot_build web` from the repository root after installing the requirements to reproduce the source hashes. Substitute `missing` or `replay` for the worker manifests.

The default web entry point disables OAuth. To enable it, register a [Box OAuth user app](https://developer.box.com/guides/authentication/oauth2/oauth2-setup) with the exact HTTPS workspace origin followed by `/box/callback`. Keep the app credentials outside the code tree and limit access to the controller identity. On Linux, [the launcher](fornivo/box_launch.py) separates HTTP and OAuth processes using a private socket pair. Only the web Sprite needs outbound HTTPS to `api.box.com` and `upload.box.com`. Verify the callback, private folder permissions and revocation using synthetic files before enabling visitor sign-in.

The application deadline stops new checks. It does not deprovision the services. [Fly spend limits](https://docs.fly.io/flyctl/cmd/fly_sprites_spend-limit) reset monthly and metering may lag. At pilot close, check billing and obtain owner authorization to retire the exact deployment resources.

## Start a private workspace

Run from the repository root on your own computer. Upload and review need Python 3.11+ and the package in `requirements.txt`. Fresh verification also requires a signed-in flyctl with Sprites 2 enabled for your personal organization. The tested CLI is 0.5.44. Keep the server running until verification and cleanup finish.

```sh
python3 -m pip install -r requirements.txt
python3 -m fornivo.workspace --allow-one-run
```

Open [the private workspace](http://127.0.0.1:8765/). Starting the server makes no cloud requests. Omit `--allow-one-run` for review and history only. This is a single-operator loopback app. Do not forward its port or run it on a shared computer.

1. **Upload files.** Drop a linked XLSX report onto the workspace or click **Choose files**. Fornivo asks for the source named in the report. You can also select both workbooks at once, in either order, or drop a single ZIP containing both in their original folders. No Box account or app credentials are needed. Each workbook must be at most 8 MiB.
2. **Review both files.** For separate files, the source filename must match exactly. Fornivo restores the relative folder named by the report. For a ZIP, both paths must already match the link. Check the paths, formulas and SHA-256 hashes before sharing. The supported subset covers up to 64 linked cells. Many styled or complex spreadsheets are outside this subset.
3. **Run verification.** Approve both whole files, the $0.50 existing-credit budget and removal of this run’s resources. The local controller checks the Free Plan, remaining trial, free and storage allowances, zero amount due, Sprites 2 and an empty slot inventory. Fresh runs use one clean template and two serial ephemeral workers. Each worker must have no connector grants and must pass deny-all network checks before receiving bytes. The first sees only the report. The second reopens the approved archive and refreshes its link. No Box credentials go to either worker.
4. **Download the ZIP.** Approve export separately. For **REFRESH REQUIRED**, tell recipients to extract the entire ZIP, preserve the folders, open the report in the recorded Calc version and refresh trusted links before using the results. Stop if refresh fails. The ZIP contains only the two unchanged workbooks. The browser checks its SHA-256 before saving. Keep the downloadable private receipt separate.
5. **Reopen history.** For uploads, Fornivo compares the pinned pair with the latest complete upload for the same report path in this browser. Changed inputs mark an earlier release outdated and block export. To check for edits on disk, upload the files again. A newly uploaded pair requires its own verification and approval.

Each server start enables at most one separately approved run. Restart for a new check. Fly spending estimates can lag. Per-Sprite limits and preflight checks cannot guarantee an instantaneous account-wide billing cap. Do not start a run if you have competing usage or insufficient credits. There is no upgrade path in the app. After an interrupted run, inspect the private run journal and compare exact creation IDs with Fly before any cleanup.

Direct uploads go to the loopback server on this computer. A complete pair is stored with its local history under `.evidence/workspace/`. Only an approved verification sends workbook bytes to Fly. The files never go to Box. History is linked to a private browser cookie on this port. Clearing the cookie removes browser access to the history and leaves the local files on disk. Protect this directory.

### Optional Box integration

Choose **Use Box instead** for a separate account-based history. Once per installation, configure a [Box OAuth 2.0 application](https://developer.box.com/guides/authentication/oauth2/without-sdk) with read-only file access and the exact redirect URI `http://127.0.0.1:8765/box/callback`. Enter its client ID and secret locally in the setup panel or supply `FORNIVO_BOX_CLIENT_ID` and `FORNIVO_BOX_CLIENT_SECRET` in the server environment. Sign in on Box. The workspace requests [root_readonly](https://developer.box.com/guides/api-calls/permissions-and-errors/scopes), which allows reading accessible files across the account. The picker only lists opened folders. Disconnect to forget the session token. Restart to clear app credentials. Reconnect if the token expires. Opening or exporting a Box release rechecks the pinned Box versions and bytes. Disconnect to return to direct uploads.

The [Fly connector](https://docs.fly.io/sprites/sprites-2/connectors) is reserved for the separate synthetic integration with a restricted controller. Never connect a personal data account to the broad synthetic fixture grant.

## Replay recorded synthetic evidence

With the private run evidence available, start a separate offline workspace from the repository root.

```sh
python3 -m fornivo.workspace --config .evidence/m3/workspace.json --port 8766
```

Open [recorded evidence](http://127.0.0.1:8766/). This mode makes no Box or Fly requests.

- **Workspace** opens the latest recorded synthetic release. Select a workbook to inspect the path, linked cell, source value and file hash. The report name opens the release selector.
- **Verification checks** explains the five recorded controls. **Recheck evidence** validates the saved receipts and compares both workbooks with the local snapshot. A current badge applies only to this snapshot.
- **Release history** shows what changed between the two pinned versions. An older receipt stays with its original versions. Missing, mismatched or unavailable inputs block export.
- **Review export** requires consent to both entire files and the refresh instructions. The downloaded ZIP matches the recorded archive. Save the recipient instructions separately to preserve those exact bytes. The app keeps a local copy and decision log in the private configuration directory under `exports/`. Downloading the redacted JSON receipt alone never authorizes export.

The workspace expects the two saved synthetic releases. The configuration and evidence are deliberately excluded from Git. Provide the configuration with `--config PATH`. The JSON object takes a display `name`, paths named `run` (M2 directory), `origin` (Gate 0 directory), `history` (M1 SQLite file) and `snapshot` (Box metadata and workbook copies). Supply independently trusted `index_sha256`, `ledger_sha256` and `history_sha256` for the M2 index, M2 database and M1 database respectively. Relative paths resolve from the working directory. Keep this file and the private evidence under your control. A checkout without these files can still run the offline sample below.

The optional browser test uses Node, Playwright and local Chromium. Set `CHROME_PATH` for a custom executable and `FORNIVO_TEST_CONFIG` for a different configuration. Run `node --test fornivo/web/*.test.js` with Playwright on the Node module path. The historical test skips when private evidence is absent. The private workspace test uses mocked Box HTTPS and Fly transport with a temporary ledger. To exercise real local LibreOffice on the generated test data, run `FORNIVO_CALC_TEST=1 node --test fornivo/web/live.test.js` with the local JDK and UNO bindings installed. This test accepts only the exact generated workbooks.

## Review a release offline

Use Python 3.11+ on macOS or Linux with the dependency in `requirements.txt`. The CLI works on a private local snapshot. It makes no Box or Fly requests.

Try a synthetic report whose linked source lives in a subfolder. The commands use a temporary directory for both the workbooks and the ledger.

```sh
demo=$(mktemp -d)
python3 -c 'import sys; from pathlib import Path; from tests.samples import snapshot; snapshot(Path(sys.argv[1]))' "$demo"
python3 -m fornivo "$demo" --report May/Forecast.xlsx --ledger "$demo/history.sqlite"
python3 -m fornivo "$demo" --history --ledger "$demo/history.sqlite"
```

1. Review both file paths, versions, hashes and saved cell values. Approval covers both **entire workbooks**, including data outside the linked cells. Decline if any part of either file should stay private.
2. Keep the release ID. Run with `--reopen ID` in place of `--history` to check both dependencies again. The demo stays `UNVERIFIED` and cannot export.
3. For a release with matching historical evidence, supply `--evidence DIRECTORY --index-sha256 TRUSTED_DIGEST --case CASE --output NEW.zip` when reopening. Verify the index digest independently with the operator. A digest supplied by the workbook or its sender cannot establish trust. The importer checks the recorded missing-source control, separate worker lineage, isolation, exact versions, workbook bytes, ZIP digest and Calc observations. Export requires separate confirmation and refuses to overwrite files.

**REFRESH REQUIRED** means the recipient must extract both files together, preserve the relative folders and refresh trusted links to reproduce the recorded calculation. The original saved value and the initial display can differ from the recalculated value. The ZIP preserves both original files byte for byte. No refreshed copy is generated.

### What the statuses mean

| Check | Possible results |
| --- | --- |
| Currentness against the selected snapshot | `CURRENT` for matching pins, `OUTDATED` for changed inputs, `BLOCKED` for missing inputs, `UNKNOWN` when comparison fails |
| Recipient readiness for the archived versions | `UNVERIFIED`, `BLOCKED`, `REFRESH REQUIRED` or `VERIFIED ON TESTED ENGINE` |

A previous receipt stays with its version. Changed or unavailable inputs invalidate approval. Review a new release for changed files. A snapshot can only establish what was present when captured. New independent engine observations and current Box checks require the live controller. The transport rehearsal in `fornivo.controller` is mock-only and cannot authorize export. The separate live test uses the restricted Box controller and the local Fly CLI broker described below.

### Snapshot and supported workbooks

A snapshot contains `box.json` and workbook copies at their exact relative paths. The JSON object has a numeric-string `root` folder ID and an `items` array. Each entry has `kind` (`file` or `folder`), `name`, `id` and `parent`. A file also needs a numeric-string `version` ID, string `etag`, integer byte `size` and hexadecimal `sha1`. The private manifest adds computed SHA-256 digests. Keep the snapshot, evidence and SQLite ledger private. The ledger stores workbook bytes, pins, decisions and receipts locally, without encryption. Its default path is `.evidence/releases.sqlite`.

The resolver follows workbook relationships to one direct relative XLSX source in the same folder or a child folder. The supported subset uses visible numeric sheets and a direct external A1 cell reference with at most one arithmetic operation against a numeric literal. Each workbook is limited to 8 MiB with at most 128 parts. The reader allows a limited set of document properties, basic numeric styles, themes, sheet views and print settings, including a tested Calc re-save of a numeric source. Unknown extensions, embedded objects, hidden content, custom display formats, macros, connections, additional linked books and unsupported formulas can block review. The historical Gate 0 importer supports one checked formula cell. It makes no claim about Excel or other engines.

## Live verification of the synthetic pair

The M2 run used a controller with the approved Box connection and five serial Sprites 2 forks of a separate, credential-free checkpoint. The controller fetched the pinned rate-4 originals and built the ZIP. The rate-3 checks used the exact earlier archive. A local operator started the broker and prepared the template. The broker handled worker dispatch, isolated input transfer, receipt collection and retirement. The controller reopened the release, checked Box again and attached the evidence to its private ledger. No public service is required.

| Independent control | Saved | Display without updates | Explicit Calc refresh |
| --- | ---: | ---: | ---: |
| Source omitted | 20 | 20 | Blocked |
| Preserved rate 3 | 20 | 20 | 30 |
| Current rate 4 at check time | 20 | 20 | 40 |
| Offline replay of the same rate-3 ZIP | 20 | 20 | 30 |
| Separate fresh control | 30 | 30 | 30 |

These are synthetic observations of one formula on LibreOffice Calc 26.2.7.3. The report remained unchanged and requires refresh. The fresh control was generated for testing only. The M2 harness accepts only the exact approved synthetic bytes. The private workspace resolves filenames and cell positions from the selected workbooks.

### Recheck a saved run offline

With trusted private copies of the M2 run directory and original Gate 0 directory, provide separately retained SHA-256 digests for the M2 index and controller database. Keep the original run directory name. The command checks the control receipts, inputs, worker identities, isolation and cleanup, then opens a scratch copy of the ledger. It never requests credentials or contacts Fly or Box.

```sh
python3 -m fornivo.audit "$M2_DIR" "$GATE0_DIR" \
  --index-sha256 "$INDEX_SHA256" --ledger-sha256 "$LEDGER_SHA256"
```

The result describes the original check time. Recheck the live inputs before any new export decision. Keep the database and receipts private because they contain whole workbooks and account-specific identifiers.

## Local Gate 0

This macOS experiment uses synthetic workbooks only. It requires Python 3.11+, JDK 11 and LibreOffice with its Java UNO bridge in the standard Applications folder. It was tested with LibreOffice Calc 25.2.5.2 on Apple Silicon.

```sh
python3 -m unittest -v
python3 -m gate0.run
```

The second command opens a new headless Calc process with a fresh profile for each observation. It reads the saved XLSX value separately from the formatted Calc cell text on opening with link updates disabled. For each complete pair, another process requests a full link update, recalculates and reads both the linked value and formula result. Macros are disabled. Only exact generated fixtures are accepted. The refresh profile trusts only the temporary directory containing those generated inputs. Never use this probe with user documents.

The stale report is identical in the missing, rate 3 and rate 4 cases. The missing case must block even when it shows 20. The other two must open at 20 and recalculate to 30 and 40 respectively. A separate fresh control must show and recalculate to 30. Each run stores workbook copies, observations and a digest index in a new private directory under `.evidence/`.

**Refresh required.** The stale workbook retains its original cache. Opening with updates disabled can still show 20. These checks cover one formula in one named engine. They do not establish Excel behavior, business correctness, delivery readiness or a live Box and Sprites 2 verification. The local processes share the host and provide no network isolation. No files are uploaded or shared.

## Gate 0 on Sprites 2

The live experiment uses a manually operated controller and a separate clean Ubuntu template. Only the controller has the Box label. Its probe checks the provider account, folder owners, sharing flags and versions before passing any workbook to a verifier. It records private identifiers locally. A fixture-only Box account is essential because Box authorization covers the account.

Each verifier forks the same clean checkpoint with an ephemeral disk, no usable connectors and a host policy denying outbound internet access. It gets one case at a time. The missing control receives only the report. The two stale runs each receive their exact ZIP. After the Box source changes to rate 4, the offline replay receives the original rate-3 ZIP. The fresh control uses a generated report with a saved value of 30 and the preserved source. The verifier compares the actual link value, formula, numeric result, displayed text and error code.

The worker entry point is `python3 -m gate0.worker CASE DIGEST`. It expects the fixed input named `payload`, the compiled CalcProbe bridge under `/home/sprite/fornivo`, and the Linux LibreOffice Java bindings. The digest is the SHA-256 of the transferred payload. The controller and worker entry points are experiment components. Provisioning, policy changes, input transfer, evidence collection and cleanup were operator-driven. No cloud operations run during unit tests.

A historical receipt covers the exact versions and hashes it records. Returning to a release requires another Box check. A newer input marks the earlier release outdated even if the original ZIP still reproduces its result. The ZIP includes the whole source workbook and must be extracted with the relative layout intact. Only refresh links after checking the included files and their origin.
