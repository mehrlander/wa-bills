#!/usr/bin/env node
// fetch-data.mjs — fetcher for the WSL snapshot stores.
//
// Fetches the six stores the web-tools wsl pages consume, plus status and
// meetings (whole-biennium history and committee agendas), from Node (no
// CORS), and writes them as JSON under wsl-api/snapshots/<biennium>/.
// This repo (wa-bills) is the data home; the pages that display the
// snapshot live in mehrlander/web-tools (pages/wsl-sync/) and fetch it
// from here.
//
// Parsing is NOT reimplemented: web-tools' lib/kits/wsl-core.js is
// dependency-free, so this script fetches it from web-tools at run time and
// executes it exactly as the browser's gh.load does (a `new Function('gh',
// src)` body), injecting the same-version npm packages (fast-xml-parser@4.5.1,
// flat@6) through `makeParsers`. This script and the pages run the identical
// transform/classify code; the code home stays web-tools, the data home here.
//
// Usage (from repo root, after npm install):
//   npm run wsl-fetch                  incremental: refetch lists, fill missing
//   npm run wsl-fetch -- --full        refetch everything, including rcws
//   node wsl-api/fetch-data.mjs --since 1/1/2025 --biennium 2025-26 --limit 50
//   node wsl-api/fetch-data.mjs --core <url>   override the wsl-core.js source
//   node wsl-api/fetch-data.mjs --print-bienniums [--date 2026-12-08]
//                                      print the biennia to refresh, open first
//   node wsl-api/fetch-data.mjs --self-check   test the biennium date rule
//
// Without --biennium the script fetches the open biennium by the calendar
// (see openBiennium below), so a scheduled run follows the legislature from
// one biennium to the next without an edit.
//
// Requires direct network access to wslwebservices.leg.wa.gov and
// raw.githubusercontent.com (Node 18+ has global fetch). In a Claude Code
// web session the WSL host is typically blocked; the tell is an HTTP 403
// with `x-deny-reason: host_not_allowed`. The GitHub Action in this repo
// runs with open egress.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';
import { flatten } from 'flat';

const here = path.dirname(fileURLToPath(import.meta.url));

// --- CLI ---------------------------------------------------------------
const args = process.argv.slice(2);
const opt = (name, dflt) => {
    const i = args.indexOf('--' + name);
    return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};

// --- The biennium date rule (the one place it lives) ----------------------
// A biennium starts in an odd year (2027-28 starts 2027). Prefiling for it
// opens in December of the even year before, so from December 1 of an even
// year the next biennium is the open one: 2026-12-01 through 2028-11-30 is
// 2027-28. During that December the biennium just ending is the closing one,
// which the workflow still refreshes incrementally. Dates are read in UTC.
// (web-tools' wsl-core currentBiennium() is year-only and so misses December.)
const bienniumName = (start) => `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
const openBiennium = (d = new Date()) => {
    const y = d.getUTCFullYear(), dec = d.getUTCMonth() === 11;
    return bienniumName(y % 2 ? y : dec ? y + 1 : y - 1);
};
const closingBiennium = (d = new Date()) => {
    const y = d.getUTCFullYear();
    return y % 2 === 0 && d.getUTCMonth() === 11 ? bienniumName(y - 1) : null;
};

if (args.includes('--self-check')) {
    const cases = [
        ['2025-01-01', '2025-26', null], ['2026-11-30', '2025-26', null],
        ['2026-12-01', '2027-28', '2025-26'], ['2026-12-31', '2027-28', '2025-26'],
        ['2027-01-01', '2027-28', null], ['2027-12-15', '2027-28', null],
        ['2028-11-30', '2027-28', null], ['2028-12-01', '2029-30', '2027-28'],
        ['1998-12-07', '1999-00', '1997-98'], ['2099-06-01', '2099-00', null],
    ];
    let bad = 0;
    for (const [day, open, closing] of cases) {
        const d = new Date(day + 'T12:00:00Z');
        const got = [openBiennium(d), closingBiennium(d)];
        if (got[0] !== open || got[1] !== closing) {
            bad++;
            console.error(`FAIL ${day}: got ${got.join(' / ')}, want ${open} / ${closing}`);
        }
    }
    console.log(`biennium self-check: ${cases.length - bad}/${cases.length} pass`);
    process.exit(bad ? 1 : 0);
}
if (args.includes('--print-bienniums')) {
    const at = opt('date') ? new Date(opt('date') + 'T12:00:00Z') : new Date();
    console.log([openBiennium(at), closingBiennium(at)].filter(Boolean).join(' '));
    process.exit(0);
}

const BIENNIUM = opt('biennium', openBiennium());
// The legislation endpoint is date-based, not biennium-scoped; default the
// lower bound to the biennium's own start year so a past-year fetch reaches
// back far enough (and no further than needed).
const SINCE = opt('since', `1/1/${BIENNIUM.split('-')[0]}`);
const LIMIT = +opt('limit', 0);            // 0 = no cap on per-bill fetches
const CONCURRENCY = +opt('concurrency', 4);
const FULL = args.includes('--full');
// The parsing/classification core lives in web-tools; fetched, not vendored,
// so the two runtimes can't drift.
const CORE_URL = opt('core',
    'https://raw.githubusercontent.com/mehrlander/web-tools/main/lib/kits/wsl-core.js');

// Per-biennium output dir, so each biennium archives alongside the others
// (snapshots/2025-26/, snapshots/2023-24/, …) instead of overwriting.
const dataDir = path.join(here, 'snapshots', BIENNIUM);

// --- Store I/O ----------------------------------------------------------
const readStore = (name, empty) => {
    const p = path.join(dataDir, name + '.json');
    if (FULL || !existsSync(p)) return empty;
    return JSON.parse(readFileSync(p, 'utf8'));
};
const writeStore = (name, value) => {
    writeFileSync(path.join(dataDir, name + '.json'), JSON.stringify(value));
    const n = Array.isArray(value) ? value.length : Object.keys(value).length;
    console.log(`  wrote snapshots/${BIENNIUM}/${name}.json (${n} ${Array.isArray(value) ? 'items' : 'keys'})`);
};

const fetchText = async (url) => {
    const r = await fetch(url);
    if (!r.ok) {
        const deny = r.headers.get('x-deny-reason');
        throw new Error(`${r.status} on ${url}${deny ? ` (x-deny-reason: ${deny} — host not on the network allowlist)` : ''}`);
    }
    return r.text();
};

// Small fetch pool for the per-bill loops.
const pool = async (items, worker) => {
    let i = 0, done = 0;
    const run = async () => {
        while (i < items.length) {
            const item = items[i++];
            await worker(item);
            if (++done % 25 === 0 || done === items.length)
                process.stdout.write(`\r  ${done}/${items.length}`);
        }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, run));
    if (items.length) process.stdout.write('\n');
};

// --- Main ---------------------------------------------------------------
// Run the dependency-free core exactly as the browser does — gh.load executes
// it as a `new Function('gh', src)` body — then inject Node's npm XML libs
// through makeParsers. Same bytes as the pages, no source rewrite.
const coreSrc = await fetchText(CORE_URL);
new Function('gh', coreSrc)({});
const core = globalThis.wslCore;
const { URLS, consolidate, getBillNumber } = core;
const { parseLegislationXml, parsePrefilesXml, parseSponsorsXml,
        parseRcwXml, parseHistoryXml, parseActionsXml } = core.makeParsers({ XMLParser, flatten });

mkdirSync(dataDir, { recursive: true });

console.log(`Biennium ${BIENNIUM}, since ${SINCE}${FULL ? ', --full refetch' : ' (incremental)'}`);

// 1. The three single-call stores — always refetched (cheap).
// `GetLegislationIntroducedSince` is date-based, so a since-date that reaches
// into a prior biennium returns those bills too — and BillId isn't unique
// across biennia, so filter to the target biennium before consolidate merges.
console.log('Legislation…');
const legislation = consolidate(parseLegislationXml(await fetchText(URLS.legislation(SINCE)))
    .filter(b => b.Biennium === BIENNIUM));
writeStore('legislation', legislation);

console.log('Prefiles…');
const prefiles = consolidate(parsePrefilesXml(await fetchText(URLS.prefiles()))
    .filter(b => b.Biennium === BIENNIUM));
writeStore('prefiles', prefiles);

console.log('Sponsors…');
writeStore('sponsors', parseSponsorsXml(await fetchText(URLS.sponsors(BIENNIUM))));

// 2. RCW cites — per-bill, incremental over existing rcws.json.
const allBills = [...legislation, ...prefiles];
const rcws = readStore('rcws', {});
let missing = allBills.filter(b => b.BillId && !rcws[b.BillId]);
if (LIMIT) missing = missing.slice(0, LIMIT);
console.log(`RCW cites: ${Object.keys(rcws).length} cached, fetching ${missing.length} of ${allBills.length} bills…`);
await pool(missing, async (b) => {
    const r = parseRcwXml(await fetchText(URLS.rcwFor(encodeURIComponent(b.BillId), BIENNIUM)), b.BillId);
    if (r) rcws[r.BillId] = r;
});
writeStore('rcws', rcws);

// 3. History + actions — only for bills classified pension/adjacent,
//    mirroring wsl-sync.html's summary mode.
const relevant = [...new Set(allBills
    .filter(b => {
        const r = rcws[b.BillId];
        return r && (r.isPension === '1' || (r.AdjacentLabels || '') !== '');
    })
    .map(getBillNumber).filter(Boolean))];

const history = readStore('history', {});
const needH = relevant.filter(n => !history[n]);
console.log(`History: fetching ${needH.length} of ${relevant.length} pension/adjacent bills…`);
await pool(needH, async (n) => {
    history[n] = parseHistoryXml(await fetchText(URLS.historyFor(n, BIENNIUM)), n) || [];
});
writeStore('history', history);

const actions = readStore('actions', {});
const needA = relevant.filter(n => !actions[n]);
console.log(`Actions: fetching ${needA.length} of ${relevant.length} pension/adjacent bills…`);
await pool(needA, async (n) => {
    actions[n] = parseActionsXml(await fetchText(URLS.actionsFor(n, BIENNIUM)), n) || [];
});
writeStore('actions', actions);

// 4. Every bill's status history and every committee meeting's agenda, for
//    any reader that watches its own set of bills (budget-drs's bill screen
//    picks the bills it shows from these). Both are whole-biennium reads, so
//    no per-bill list is needed: the history in one call, the meetings in
//    one call plus one agenda call per meeting not yet cached.
//
//    status.json: { billNumber: [[YYYY-MM-DD, HistoryLine], ...] }, oldest
//    first, every bill of the biennium (the history.json lines, without the
//    per-bill fields that repeat). The range opens December 1 of the year
//    before the biennium, so the prefiling lines are in it.
//
//    meetings.json: { agendaId: [YYYY-MM-DDTHH:MM, agency, acronym,
//    committee long name, cancelled 0|1, [[BillId, HearingType], ...]] },
//    every meeting in the same range, its agenda's items of this biennium
//    (none for a work session or another biennium's meeting). A scheduled
//    hearing is a meeting dated after the fetch. The agendas are cached
//    across runs, --full included: an agenda is refetched when it is new,
//    when its meeting is no more than 3 days past or still ahead, and when
//    the Legislature lists it as revised since the last fetch.
const y0 = +BIENNIUM.slice(0, 4);
const BEGIN = `${y0 - 1}-12-01`, END = `${y0 + 1}-12-31`;
const xml = new XMLParser({
    ignoreNameSpace: true, parseTagValue: false,
    isArray: (name) => ['LegislativeStatus', 'CommitteeMeeting', 'Committee', 'CommitteeMeetingItem'].includes(name)
});
const WSL = core.BASE;
const day = (s) => String(s || '').slice(0, 10);

console.log('Status history…');
const status = {};
for (const s of xml.parse(await fetchText(`${WSL}/LegislationService.asmx/GetLegislativeStatusChangesByDateRange?biennium=${BIENNIUM}&beginDate=${BEGIN}&endDate=${END}`))
        .ArrayOfLegislativeStatus?.LegislativeStatus || []) {
    const n = getBillNumber({ BillId: s.BillId });
    if (n) (status[n] ||= []).push([day(s.ActionDate), String(s.HistoryLine || '').replace(/\s+/g, ' ').trim()]);
}
for (const v of Object.values(status)) v.sort((a, b) => a[0].localeCompare(b[0]));
writeStore('status', status);

console.log('Committee meetings…');
const metaPath = path.join(dataDir, 'meta.json');
const lastFetch = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')).fetchedAt : null;
const mPath = path.join(dataDir, 'meetings.json');
const cached = existsSync(mPath) ? JSON.parse(readFileSync(mPath, 'utf8')) : {};
const listed = xml.parse(await fetchText(`${WSL}/CommitteeMeetingService.asmx/GetCommitteeMeetings?beginDate=${BEGIN}&endDate=${END}`))
    .ArrayOfCommitteeMeeting?.CommitteeMeeting || [];
const revised = new Set();
if (lastFetch) {
    const since = new Date(Date.parse(lastFetch) - 864e5).toISOString().slice(0, 10);
    for (const m of xml.parse(await fetchText(`${WSL}/CommitteeMeetingService.asmx/GetRevisedCommitteeMeetings?changedSinceDate=${since}`))
            .ArrayOfCommitteeMeeting?.CommitteeMeeting || []) revised.add(String(m.AgendaId));
}
const fresh = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
const meetings = {};
const needM = [];
for (const m of listed) {
    const id = String(m.AgendaId), c = (m.Committees?.Committee || [])[0] || {};
    meetings[id] = [String(m.Date || '').slice(0, 16), m.Agency || c.Agency || '', c.Acronym || '', c.LongName || c.Name || '',
        String(m.Cancelled) === 'true' ? 1 : 0, cached[id]?.[5] || []];
    if (!cached[id] || revised.has(id) || day(m.Date) >= fresh) needM.push(id);
}
console.log(`  agendas: ${Object.keys(meetings).length - needM.length} cached, fetching ${needM.length}…`);
await pool(LIMIT ? needM.slice(0, LIMIT) : needM, async (id) => {
    const items = xml.parse(await fetchText(`${WSL}/CommitteeMeetingService.asmx/GetCommitteeMeetingItems?agendaId=${id}`))
        .ArrayOfCommitteeMeetingItem?.CommitteeMeetingItem || [];
    meetings[id][5] = items.filter(i => i.BillId && i.Biennium === BIENNIUM)
        .map(i => [String(i.BillId), String(i.HearingType || '')]);
});
writeStore('meetings', meetings);

writeStore('meta', {
    fetchedAt: new Date().toISOString(),
    biennium: BIENNIUM,
    sinceDate: SINCE,
    counts: {
        legislation: legislation.length,
        prefiles: prefiles.length,
        rcws: Object.keys(rcws).length,
        history: Object.keys(history).length,
        actions: Object.keys(actions).length,
        status: Object.keys(status).length,
        meetings: Object.keys(meetings).length
    }
});
console.log('Done.');
