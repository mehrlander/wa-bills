---
title: "Pulls from the Legislature's web services, 2009-10 to 2027-28"
publisher: "Washington State Legislature"
source_page: "https://wslwebservices.leg.wa.gov/"
acquired: "2026-12-26"
note: "XML as returned. The daily snapshot in ../../snapshots holds the agendas and signed reports of 2025-26 and 2027-28, so those are not here."
---
# Pulls from the Legislature's web services, 2009-10 to 2027-28

Everything was fetched on 2026-12-26. Each archive has a manifest of the same name ending `.csv.xz`, with the columns `file`, `bytes` and `sha256` for each file as unpacked. Every archive was unpacked and matched its manifest and the fetched files by hash.

| Archive | What it holds | Address | Files | Bytes unpacked | Bytes here | Fetched by |
| --- | --- | --- | ---: | ---: | ---: | --- |
| [legislation.tar.xz](legislation.tar.xz) | leg.xml: every version of every bill, memorial, resolution and appointment since November 2008. prefiled.xml: the bills prefiled for 2027-28 | `https://wslwebservices.leg.wa.gov/LegislationService.asmx/GetLegislationIntroducedSince?sinceDate=2008-11-01` and `https://wslwebservices.leg.wa.gov/LegislationService.asmx/GetPrefiledLegislation` | 2 | 82,114,089 | 2,631,848 | [pull.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/pull.py) |
| [status.tar.xz](status.tar.xz) | Every history line of every bill, one file a biennium | `https://wslwebservices.leg.wa.gov/LegislationService.asmx/GetLegislativeStatusChangesByDateRange?biennium=&beginDate=&endDate=` | 10 | 169,120,163 | 2,840,152 | [pull.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/pull.py) |
| [sponsors.tar.xz](sponsors.tar.xz) | Every sponsor of each bill, in order. <biennium>/<bill number>.xml | `https://wslwebservices.leg.wa.gov/LegislationService.asmx/GetSponsors?biennium=&billId=` | 30,379 | 82,467,990 | 1,621,380 | [pull.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/pull.py) |
| [members.tar.xz](members.tar.xz) | House and Senate members, 1991-92 to 2027-28, one file a biennium | `https://wslwebservices.leg.wa.gov/SponsorService.asmx/GetSponsors?biennium=` | 19 | 1,106,976 | 33,676 | [pull.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/pull.py) |
| [committees.tar.xz](committees.tar.xz) | Committees, one file a biennium | `https://wslwebservices.leg.wa.gov/CommitteeService.asmx/GetCommittees?biennium=` | 10 | 98,422 | 3,836 | [pull.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/pull.py) |
| [committee-members.tar.xz](committee-members.tar.xz) | The one roster the service keeps for each committee and biennium | `https://wslwebservices.leg.wa.gov/CommitteeService.asmx/GetCommitteeMembers?biennium=&agency=&committeeName=` | 372 | 2,013,041 | 39,288 | [pull.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/pull.py) |
| [meetings.tar.xz](meetings.tar.xz) | Committee meetings, four files a biennium | `https://wslwebservices.leg.wa.gov/CommitteeMeetingService.asmx/GetCommitteeMeetings?beginDate=&endDate=` | 40 | 15,160,043 | 336,128 | [pull.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/pull.py) |
| [meeting-items.tar.xz](meeting-items.tar.xz) | The agenda of each House and Senate committee meeting, 2009-10 to 2023-24, by agenda id, with some of 2025-26. The service returns a cancelled meeting with an empty agenda | `https://wslwebservices.leg.wa.gov/CommitteeMeetingService.asmx/GetCommitteeMeetingItems?agendaId=` | 13,567 | 38,302,909 | 1,383,576 | [pull.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/pull.py) |
| [committee-actions.tar.xz](committee-actions.tar.xz) | Signed committee reports, with each signer and position, 2009-10 to 2023-24. Enough bills to cover each executive session, not every bill | `https://wslwebservices.leg.wa.gov/CommitteeActionService.asmx/GetCommitteeExecutiveActionsByBill?biennium=&billNumber=` | 3,449 | 32,096,526 | 455,792 | [pull.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/pull.py) |
| [passed.tar.xz](passed.tar.xz) | Bills and other measures that passed the Legislature, one file a biennium | `https://wslwebservices.leg.wa.gov/LegislationService.asmx/GetLegislationPassedLegislature?biennium=` | 9 | 3,504,569 | 66,080 | [check.py](https://github.com/mehrlander/budget-drs/blob/main/studies/bill-movement/check.py) |
| [rcw-cites-2013-14.tar.xz](rcw-cites-2013-14.tar.xz) | Statutes each version of each bill of 2013-14 affects, by bill id | `https://wslwebservices.leg.wa.gov/LegislationService.asmx/GetRcwCitesAffected?biennium=2013-14&billId=` | 4,706 | 3,218,390 | 119,660 | A script not kept; [pull_features.py](https://github.com/mehrlander/budget-drs/blob/main/studies/fn-assignment-model/pull_features.py) makes the same call for later bienniums |

```bash
tar -xJf legislation.tar.xz -C <folder>
```
