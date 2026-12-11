#!/usr/bin/env node
// fetch-data.mjs — fetcher for the WSL snapshot stores.
//
// Fetches the six stores the web-tools wsl pages consume, plus the committee
// stores (referrals, hearings), from Node (no CORS), and writes them as JSON
// under wsl-api/snapshots/<biennium>/.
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
//   node wsl-api/fetch-data.mjs --out <dir>    write <dir>/<biennium>/ instead
//                                      of wsl-api/snapshots/<biennium>/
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
// --out points the run at a scratch root (e.g. for a test run).
const dataDir = path.join(path.resolve(opt('out', path.join(here, 'snapshots'))), BIENNIUM);
const t0 = Date.now();
let calls = 0;                              // WSL requests this run (reported in meta)

// --- Store I/O ----------------------------------------------------------
const readStore = (name, empty) => {
    const p = path.join(dataDir, name + '.json');
    if (FULL || !existsSync(p)) return empty;
    return JSON.parse(readFileSync(p, 'utf8'));
};
const writeStore = (name, value) => {
    writeFileSync(path.join(dataDir, name + '.json'), JSON.stringify(value));
    const n = Array.isArray(value) ? value.length : Object.keys(value).length;
    console.log(`  wrote ${BIENNIUM}/${name}.json (${n} ${Array.isArray(value) ? 'items' : 'keys'})`);
};

const fetchText = async (url) => {
    calls++;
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
const { URLS, BASE, sanitize, consolidate, getBillNumber } = core;
const { parseLegislationXml, parsePrefilesXml, parseSponsorsXml,
        parseRcwXml, parseHistoryXml, parseActionsXml } = core.makeParsers({ XMLParser, flatten });

// --- Committee and cite-action parsing ----------------------------------
// wsl-core has no parser for these yet, so they are read here. The parser
// keeps every value a string: wsl-core's coerces numeric-looking text, which
// turns a chapter cite such as "43.70" into 43.7.
const strictXml = new XMLParser({ removeNSPrefix: true, parseTagValue: false, trimValues: true });
const arr = (x) => x == null ? [] : Array.isArray(x) ? x : [x];
const listOf = (xmlText, root, item) => arr(strictXml.parse(xmlText)?.[root]?.[item]);
// The number is the last digits: "E2SHB 1990" is bill 1990, not 2.
const numberOf = (billId) => String(billId || '').match(/(\d+)\s*$/)?.[1];
const committeeUrls = {
    referrals: (n, b) => `${BASE}/CommitteeActionService.asmx/GetCommitteeReferralsByBill?biennium=${b}&billNumber=${n}`,
    meetings: (begin, end) => `${BASE}/CommitteeMeetingService.asmx/GetCommitteeMeetings?beginDate=${begin}&endDate=${end}`,
    items: (agendaId) => `${BASE}/CommitteeMeetingService.asmx/GetCommitteeMeetingItems?agendaId=${agendaId}`
};
// Each cite with its action as the service gives it (ADD, AMD, REP, ...).
const citesOf = (xmlText) => listOf(xmlText, 'ArrayOfRcwCiteAffected', 'RcwCiteAffected')
    .filter(c => c.RcwCite).map(c => ({ cite: c.RcwCite, action: c.Action || null }));
const byDate = (k) => (a, b) => (Date.parse(a[k]) || 0) - (Date.parse(b[k]) || 0);
// One sort order for list stores, so an unchanged day writes identical bytes.
const sortedValues = (store, cmp) => Object.fromEntries(Object.entries(store)
    .map(([n, list]) => [n, [...list].sort(cmp)]));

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

// The previous run's meta, for the incremental windows below (none on --full).
const prevMeta = readStore('meta', null);
const prevAt = prevMeta?.fetchedAt ? Date.parse(prevMeta.fetchedAt) : null;

// 2. RCW cites — per-bill, incremental over existing rcws.json. `Cites`
//    carries each cite with its action ({cite, action}); the other fields are
//    wsl-core's, unchanged, so readers of `Rcws` see the same shape. A cached
//    record from before `Cites` existed is refetched once to gain it.
const allBills = [...legislation, ...prefiles];
const rcws = readStore('rcws', {});
let missing = allBills.filter(b => b.BillId && !rcws[b.BillId]?.Cites);
if (LIMIT) missing = missing.slice(0, LIMIT);
console.log(`RCW cites: ${Object.keys(rcws).length} cached, fetching ${missing.length} of ${allBills.length} bills…`);
await pool(missing, async (b) => {
    const xml = await fetchText(URLS.rcwFor(encodeURIComponent(b.BillId), BIENNIUM));
    const r = parseRcwXml(xml, b.BillId);
    if (r) rcws[r.BillId] = { ...r, Cites: citesOf(xml) };
});
writeStore('rcws', rcws);

// 3. Hearings — every committee meeting in the biennium's window (one call),
//    then each meeting's agenda items (one call per meeting), turned around to
//    a list per bill. A bill's hearing is public or executive (HearingType
//    Public / Executive); Cancelled and RevisedDate are the meeting's. This
//    takes one call per meeting (about 1,600 a biennium) where the service's
//    per-bill GetHearings takes one per bill (about 3,100).
//    Incremental: on --full or with no hearings store, every meeting's items;
//    otherwise meetings not read before, meetings dated within 14 days before
//    the last run or later, and meetings revised since it.
const meetingWindow = [`12/1/${+BIENNIUM.slice(0, 4) - 1}`, `12/31/${+BIENNIUM.slice(0, 4) + 1}`];
console.log('Committee meetings…');
const meetings = listOf(await fetchText(committeeUrls.meetings(...meetingWindow)),
    'ArrayOfCommitteeMeeting', 'CommitteeMeeting');
const prevHearings = readStore('hearings', null);
const seenAgendas = new Set((prevMeta?.agendas || []).map(String));
const WINDOW = 14 * 864e5;
const meetingOf = new Map(meetings.map(m => [String(m.AgendaId), m]));
const refresh = meetings.filter(m => {
    if (!prevHearings || prevAt === null) return true;
    if (!seenAgendas.has(String(m.AgendaId))) return true;
    if (Date.parse(m.Date) >= prevAt - WINDOW) return true;
    const rev = Date.parse(m.RevisedDate);
    return rev > 0 && rev >= prevAt - 864e5;
}).map(m => String(m.AgendaId));
const refreshSet = new Set(refresh);
const hearings = {};
// Keep cached hearings of meetings not refetched and still listed.
Object.entries(prevHearings || {}).forEach(([n, list]) => list.forEach(h => {
    if (!refreshSet.has(h.AgendaId) && meetingOf.has(h.AgendaId)) (hearings[n] = hearings[n] || []).push(h);
}));
// A cancelled meeting's agenda comes back empty, so its bills would drop out.
// Carry their earlier rows forward, marked cancelled, from the file on disk
// (read even on --full: the rows cannot be fetched again).
const onDisk = (() => {
    const p = path.join(dataDir, 'hearings.json');
    return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
})();
const priorRows = new Map();
Object.values(onDisk).flat().forEach(h => priorRows.set(h.AgendaId, [...(priorRows.get(h.AgendaId) || []), h]));
const touched = new Set();                  // bills on a refetched agenda
console.log(`Hearings: ${meetings.length} meetings, fetching items for ${refresh.length}…`);
await pool(refresh, async (agendaId) => {
    const m = meetingOf.get(agendaId);
    const c = arr(m.Committees?.Committee)[0] || {};
    const items = listOf(await fetchText(committeeUrls.items(agendaId)), 'ArrayOfCommitteeMeetingItem', 'CommitteeMeetingItem');
    if (!items.length && sanitize(m.Cancelled) === '1') {
        (priorRows.get(agendaId) || []).forEach(h => {
            touched.add(h.BillNumber);
            (hearings[h.BillNumber] = hearings[h.BillNumber] || []).push({ ...h, Cancelled: '1', RevisedDate: sanitize(m.RevisedDate) });
        });
        return;
    }
    items.forEach(it => {
        const n = numberOf(it.BillId);
        if (!n || (it.Biennium && it.Biennium !== BIENNIUM)) return;
        touched.add(n);
        (hearings[n] = hearings[n] || []).push({
            BillNumber: n,
            BillId: it.BillId,
            AgendaId: agendaId,
            Date: sanitize(m.Date),
            Time: String(m.Date || '').slice(11, 16) || null,
            Committee: c.Acronym || null,
            CommitteeLong: c.LongName || null,
            Agency: m.Agency || c.Agency || null,
            HearingType: it.HearingType || null,
            Description: it.HearingTypeDescription || null,
            Cancelled: sanitize(m.Cancelled),
            RevisedDate: sanitize(m.RevisedDate)
        });
    });
});
const whenOf = (h) => Date.parse(`${h.Date} ${h.Time || '00:00'}`) || 0;
writeStore('hearings', sortedValues(hearings,
    (a, b) => whenOf(a) - whenOf(b) || +a.AgendaId - +b.AgendaId || a.BillId.localeCompare(b.BillId)));

// 4. Committee referrals — per bill, as the owner's ReferralsFresh query
//    did. GetCommitteeReferralsByCommittee would take about 35 calls, but on
//    2025-26 it missed about one referral in eight that the per-bill call
//    returns (second referrals in particular), so it is not used.
//    Incremental: a bill not fetched yet, or one on an agenda refetched above.
const billNumbers = [...new Set(allBills.map(getBillNumber).filter(Boolean))];
const referrals = readStore('referrals', {});
let needR = billNumbers.filter(n => !referrals[n] || touched.has(n));
if (LIMIT) needR = needR.slice(0, LIMIT);
console.log(`Referrals: fetching ${needR.length} of ${billNumbers.length} bills…`);
await pool(needR, async (n) => {
    referrals[n] = listOf(await fetchText(committeeUrls.referrals(n, BIENNIUM)),
        'ArrayOfCommitteeReferral', 'CommitteeReferral').map(r => ({
        BillNumber: n,
        BillId: r.LegislationInfo?.BillId || null,
        Committee: r.Committee?.Acronym || null,
        CommitteeLong: r.Committee?.LongName || null,
        Agency: r.Committee?.Agency || null,
        ReferredDate: sanitize(r.ReferredDate)
    }));
});
writeStore('referrals', sortedValues(referrals,
    (a, b) => byDate('ReferredDate')(a, b) || String(a.BillId).localeCompare(b.BillId) || String(a.Committee).localeCompare(b.Committee)));

// 5. History — only for bills classified pension/adjacent, mirroring
//    wsl-sync.html's summary mode. Actions — for those bills and for every
//    bill with an executive session in the hearings (the bills that can have
//    an executive action at all).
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

const executive = Object.keys(hearings).filter(n => hearings[n].some(h => h.HearingType === 'Executive'));
const actionBills = [...new Set([...relevant, ...executive])];
const actions = readStore('actions', {});
// Incremental: a bill not yet fetched, or one on an agenda refetched above.
const needA = actionBills.filter(n => !actions[n] || touched.has(n));
console.log(`Actions: fetching ${needA.length} of ${actionBills.length} bills ` +
    `(${relevant.length} pension/adjacent, ${executive.length} with an executive session)…`);
await pool(needA, async (n) => {
    actions[n] = parseActionsXml(await fetchText(URLS.actionsFor(n, BIENNIUM)), n) || [];
});
writeStore('actions', actions);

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
        referrals: Object.keys(referrals).length,
        hearings: Object.keys(hearings).length,
        meetings: meetings.length
    },
    calls,
    seconds: Math.round((Date.now() - t0) / 1000),
    // Agendas whose items have been read, for the next incremental run.
    agendas: [...new Set([...seenAgendas, ...refresh])].map(Number).sort((a, b) => a - b)
});
console.log(`Done: ${calls} WSL calls in ${Math.round((Date.now() - t0) / 1000)} s.`);
