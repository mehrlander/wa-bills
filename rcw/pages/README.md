---
title: "RCW section pages, titles 70A, 29B and 50A and chapters 43.105, 43.216 and 71.24"
publisher: "Office of the Code Reviser, Washington State"
source_page: "https://lawfilesext.leg.wa.gov/law/RCW/"
acquired: "2026-12-26"
note: "Pages as served on the day, with each section history line. Only the titles and chapters named."
---
# RCW section pages, titles 70A, 29B and 50A and chapters 43.105, 43.216 and 71.24

Everything was fetched on 2026-12-26. Each archive has a manifest of the same name ending `.csv.xz`, with the columns `file`, `bytes` and `sha256` for each file as unpacked. Every archive was unpacked and matched its manifest and the fetched files by hash.

| Archive | What it holds | Address | Files | Bytes unpacked | Bytes here | Fetched by |
| --- | --- | --- | ---: | ---: | ---: | --- |
| [2026-12-26.tar.xz](2026-12-26.tar.xz) | Section pages, and the listing pages that lead to them | `https://lawfilesext.leg.wa.gov/law/RCW/<title>/<chapter>/<section>.htm`. A file name is the last 90 characters of the address with other characters turned to underscores | 1,987 | 8,093,092 | 871,032 | [rcw_now.py](https://github.com/mehrlander/budget-drs/blob/main/studies/fn-assignment-model/explore/13-three-questions/rcw_now.py) |

```bash
tar -xJf 2026-12-26.tar.xz -C <folder>
```
