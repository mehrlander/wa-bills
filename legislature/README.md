---
title: "Directories, membership and session documents of the Legislature"
publisher: "Washington State Legislature"
source_page: "https://leg.wa.gov/legislators/legislator-directories/"
acquired: "2026-12-26"
note: "PDFs as published, each with the text pdftotext made of it."
---
# Directories, membership and session documents of the Legislature

Everything was fetched on 2026-12-26. Each archive has a manifest of the same name ending `.csv.xz`, with the columns `file`, `bytes` and `sha256` for each file as unpacked. Every archive was unpacked and matched its manifest and the fetched files by hash.

| Archive | What it holds | Address | Files | Bytes unpacked | Bytes here | Fetched by |
| --- | --- | --- | ---: | ---: | ---: | --- |
| [telephone-directories.tar.xz](telephone-directories.tar.xz) | The directory printed for each session, 2008 to 2023 and 2025-26: committee rosters with chairs and ranking members, and leadership. `urls.txt` lists the address of every directory on the page, back to 1929 | `https://leg.wa.gov/media/<id>/<file>`, from [the directories page](https://leg.wa.gov/legislators/legislator-directories/) | 35 | 22,980,259 | 15,537,552 | [roles.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/roles.py) |
| [session-summaries.tar.xz](session-summaries.tar.xz) | Members of the Legislature 1889 to 2025; the history chart book as of 2024; the summaries of legislation passed in 2023 and 2024 | [members](https://leg.wa.gov/media/2f5orsfq/members-of-the-legislature-1889-2025.pdf) [charts](https://leg.wa.gov/media/ij2b3lq5/2024_wslhistorycharts.pdf) [2023](https://leg.wa.gov/media/xycm4ism/summary-of-legislation-2023.pdf) [2024](https://leg.wa.gov/media/q11nrowi/summary-of-legislation-2024.pdf) | 8 | 13,770,422 | 11,108,612 | By hand, with curl |
| [concurrent-resolutions.tar.xz](concurrent-resolutions.tar.xz) | House and Senate concurrent resolutions, 2009-10 to 2025-26. The cutoff dates of each session are set in these. The `.txt` files list the addresses | `https://lawfilesext.leg.wa.gov/biennium/<biennium>/Htm/Bills/<House or Senate>%20Concurrent%20Resolutions/<file>` | 249 | 1,390,264 | 82,236 | A script not kept |

```bash
tar -xJf telephone-directories.tar.xz -C <folder>
```
