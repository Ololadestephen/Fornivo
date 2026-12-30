# Fornivo

**Catch stale numbers before you send a spreadsheet.** Fornivo compares the value saved in a linked workbook with what a recipient sees on opening it and after refreshing the links in LibreOffice Calc.

[Try the demo](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo) · [Check your files](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/workspace) · [View recorded results](fornivo/web/demo.json)

[![The same workbook opens at 20 and refreshes to 40](fornivo/web/preview.png)](https://fornivo-9c4a66d3-web-b6uoj.sprites.app/demo)

## Why the source matters

In the demo, a report multiplies a linked rate by 10. It was saved at **20** and still opened at **20**. Refreshing it gave **30** with the earlier rate and **40** with the later one. Without the source, verification failed. Refreshing the earlier ZIP offline still reproduced **30**.

The demo replays synthetic checks on independent Fly Sprites using file versions pinned through the Box connector. It uses no verification attempts.

## Check your files

1. Upload non-sensitive files without an account. Choose a simple linked XLSX report and its numeric source, or one CSV or TSV for a structure check.
2. Review the files and approve verification. Two private Fly Sprites run the checks without Box access.
3. Approve the export. Download the ZIP or **Save to Box** to put the ZIP, receipt and recipient instructions in a new folder.

The ZIP preserves the original files byte for byte. If the receipt says **REFRESH REQUIRED**, extract both workbooks together, keep the folders intact and refresh trusted links in Calc before using the figures.

## Run the demo locally

Use Python 3.11+ on macOS or Linux. The local demo uses recorded results and mocks the Fly connection.

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r requirements.txt
python3 -m tests.pilot_local
```

Open the printed address and choose **Judge demo**.
