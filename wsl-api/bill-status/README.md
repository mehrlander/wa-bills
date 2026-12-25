# bill-status/

What became of each measure the store holds, 1991-92 through the open
biennium. [`build.py`](build.py) writes both files from records already in
`wsl-api/`; its docstring names the sources.

| File | One row per |
|---|---|
| [`bill-status.csv`](bill-status.csv) | bill, joint measure, floor resolution or initiative to the Legislature. Governor's appointments are left out |
| [`residue.csv`](residue.csv) | case the table cannot settle, with the reason |
| [`corrections.csv`](corrections.csv) | row whose source record is wrong, with the Legislature's document that shows it |

```
python3 wsl-api/bill-status/build.py           # rewrite both files
python3 wsl-api/bill-status/build.py --check   # compare, write nothing
```

## Joining

The key is `biennium` (`2023-24`), `chamber` (`H` or `S`), `number` and
`legType`. For bills, add `legType = B` and the first three are unique. Number
alone is not safe: HB 2081 and Initiative 2081 are both in 2023-24. An
initiative has a House row and a Senate row. `number` carries no version prefix,
so a cite to E2SHB 1234 joins on `H`, `1234`.

## `outcome`

| Value | Meaning |
|---|---|
| `law` | Has a session-law chapter, or a veto the Legislature overrode, or only a partial veto. `vetoed = Y` beside it marks an override |
| `vetoed` | Vetoed in full, with no override recorded |
| `filed` | Joint measure passed by both chambers and filed with the Secretary of State. A constitutional amendment still goes to the voters |
| `adopted` | Floor resolution adopted by its chamber |
| `to voters` | Initiative the Legislature did not enact. The ballot result is not held here |
| `not enacted` | None of the above, in a closed biennium |
| `pending` | None of the above, in the open biennium, which is the latest one in the table |

`law` does not say the act is still in force. A later referendum, court ruling
or repeal is not in these records. `chapterLaw` omits the special session, which
`finalStatus` carries (`C 4 L 12 E1`). `sponsor`, `req`, `approp` and
`companion` come from the first version; `finalVersion`, `finalStatus` and
`finalDate` from the active one. `source` is `pull`,
`snapshot` or `corrected`.

## `residue.csv`

| Reason | What to do with it |
|---|---|
| `law, no chapter recorded` | The outcome rests on the veto record. Look up the chapter elsewhere |
| `passed both chambers, no later record` | Listed as `not enacted`. The record stops at the last step shown |
| `no record for the number` | The service returned nothing for a number inside the chamber's run |
| `chapter carried by no measure` | A session law with no measure here. A year's lowest numbers can be voter initiatives, which never had a bill |
| `chapter carried by two bills` | One of the two chapters is wrong in the service's record |
| `active versions disagree` | Two versions are marked active. The higher one is used |
| `service returned a version twice` | Same version, different statuses. The daily snapshot, read separately, gives the same outcome for each |
| `final version reads as replaced` | The active version's own status says it was substituted |
| `last action outside the biennium` | A veto overridden in a later session, or a record that belongs to another bill. Check the session law |
| `number shared with a bill` | Initiative and bill with one number in one biennium |
| `listed in status.json, no record` | The snapshot keeps full records for bills only, so an open-biennium joint measure appears here and not in the table |

The records hold nothing before 1991-92.
