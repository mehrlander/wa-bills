---
title: "Bill analyses and committee reports, 2009-10 to 2025-26"
publisher: "Washington State Legislature"
source_page: "https://lawfilesext.leg.wa.gov/biennium/"
acquired: "2026-12-26"
note: "Up to two staff documents for each bill that had a public hearing in its first chamber. Not every report the Legislature posts."
---
# Bill analyses and committee reports, 2009-10 to 2025-26

Everything was fetched on 2026-12-26. Each archive has a manifest of the same name ending `.csv.xz`, with the columns `file`, `bytes` and `sha256` for each file as unpacked. Every archive was unpacked and matched its manifest and the fetched files by hash.

| Archive | What it holds | Address | Files | Bytes unpacked | Bytes here | Fetched by |
| --- | --- | --- | ---: | ---: | ---: | --- |
| [2009-10.tar.xz](2009-10.tar.xz) | 2009-10: for each bill heard, the first analysis or report, and the last committee report. `House.html` and `Senate.html` are the folder listings, which name every report posted | `https://lawfilesext.leg.wa.gov/biennium/2009-10/Htm/Bill%20Reports/<House or Senate>/<file>` | 4,942 | 46,407,876 | 3,817,752 | [fiscal_line.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/fiscal_line.py) |
| [2011-12.tar.xz](2011-12.tar.xz) | 2011-12: for each bill heard, the first analysis or report, and the last committee report. `House.html` and `Senate.html` are the folder listings, which name every report posted | `https://lawfilesext.leg.wa.gov/biennium/2011-12/Htm/Bill%20Reports/<House or Senate>/<file>` | 4,104 | 46,338,970 | 3,623,168 | [fiscal_line.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/fiscal_line.py) |
| [2013-14.tar.xz](2013-14.tar.xz) | 2013-14: for each bill heard, the first analysis or report, and the last committee report. `House.html` and `Senate.html` are the folder listings, which name every report posted | `https://lawfilesext.leg.wa.gov/biennium/2013-14/Htm/Bill%20Reports/<House or Senate>/<file>` | 4,289 | 47,757,879 | 3,651,520 | [fiscal_line.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/fiscal_line.py) |
| [2015-16.tar.xz](2015-16.tar.xz) | 2015-16: for each bill heard, the first analysis or report, and the last committee report. `House.html` and `Senate.html` are the folder listings, which name every report posted | `https://lawfilesext.leg.wa.gov/biennium/2015-16/Htm/Bill%20Reports/<House or Senate>/<file>` | 4,595 | 54,180,393 | 4,110,000 | [fiscal_line.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/fiscal_line.py) |
| [2017-18.tar.xz](2017-18.tar.xz) | 2017-18: for each bill heard, the first analysis or report, and the last committee report. `House.html` and `Senate.html` are the folder listings, which name every report posted | `https://lawfilesext.leg.wa.gov/biennium/2017-18/Htm/Bill%20Reports/<House or Senate>/<file>` | 4,583 | 59,214,266 | 4,442,316 | [fiscal_line.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/fiscal_line.py) |
| [2019-20.tar.xz](2019-20.tar.xz) | 2019-20: for each bill heard, the first analysis or report, and the last committee report. `House.html` and `Senate.html` are the folder listings, which name every report posted | `https://lawfilesext.leg.wa.gov/biennium/2019-20/Htm/Bill%20Reports/<House or Senate>/<file>` | 4,773 | 65,626,759 | 4,973,408 | [fiscal_line.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/fiscal_line.py) |
| [2021-22.tar.xz](2021-22.tar.xz) | 2021-22: for each bill heard, the first analysis or report, and the last committee report. `House.html` and `Senate.html` are the folder listings, which name every report posted | `https://lawfilesext.leg.wa.gov/biennium/2021-22/Htm/Bill%20Reports/<House or Senate>/<file>` | 2,649 | 78,241,029 | 3,650,020 | [fiscal_line.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/fiscal_line.py) |
| [2023-24.tar.xz](2023-24.tar.xz) | 2023-24: for each bill heard, the first analysis or report, and the last committee report. `House.html` and `Senate.html` are the folder listings, which name every report posted | `https://lawfilesext.leg.wa.gov/biennium/2023-24/Htm/Bill%20Reports/<House or Senate>/<file>` | 3,736 | 113,308,351 | 5,040,516 | [fiscal_line.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/fiscal_line.py) |
| [2025-26.tar.xz](2025-26.tar.xz) | 2025-26: for each bill heard, the first analysis or report, and the last committee report. `House.html` and `Senate.html` are the folder listings, which name every report posted | `https://lawfilesext.leg.wa.gov/biennium/2025-26/Htm/Bill%20Reports/<House or Senate>/<file>` | 3,741 | 113,219,254 | 5,006,204 | [fiscal_line.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/fiscal_line.py) |
| [check-sample.tar.xz](check-sample.tar.xz) | A random sample of reports of every kind, and some analyses, all bienniums, leaving out files already in the archives above. Folders are bienniums | The same | 816 | 16,772,038 | 1,458,532 | [check.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/check.py) |
| [analysis-lines.csv.xz](analysis-lines.csv.xz) | One row for each bill analysis of 2013-14 to 2025-26: hearing date and fiscal note line, as read from the page. Many of these files are not in the archives. Staff names are left out | The same; the file name lacks its `.htm` | 26,393 rows | 1,449,537 | 118,596 | [pull_analyses.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/who-asks/pull_analyses.py) |

A file name reads: bill number, version, kind (HBA or SBA an analysis, HBR or SBR a report), committee, year. `1000-S.E HBR APH 13.htm` is the House report on the engrossed substitute of HB 1000 as passed by the House in 2013.

```bash
tar -xJf 2009-10.tar.xz -C <folder>
```
