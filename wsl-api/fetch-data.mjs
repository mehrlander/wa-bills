#!/usr/bin/env node
// fetch-data.mjs — fetcher for the WSL snapshot stores.
//
// Fetches the six stores the web-tools wsl pages consume, plus status,
// meetings, agendas (whole-biennium history and committee agendas) and
// referrals, from Node (no CORS), and writes them as JSON under
// wsl-api/snapshots/<biennium>/.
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

// --- Referral and cite-action parsing ----------------------------------
// wsl-core has no parser for these yet, so they are read here. The parser
// keeps every value a string: wsl-core's coerces numeric-looking text, which
// turns a chapter cite such as "43.70" into 43.7.
const strictXml = new XMLParser({ removeNSPrefix: true, parseTagValue: false, trimValues: true });
const arr = (x) => x == null ? [] : Array.isArray(x) ? x : [x];
const listOf = (xmlText, root, item) => arr(strictXml.parse(xmlText)?.[root]?.[item]);
// The number is the last digits: "E2SHB 1990" is bill 1990, not 2.
const numberOf = (billId) => String(billId || '').match(/(\d+)\s*$/)?.[1];
const referralsUrl = (n, b) => `${BASE}/CommitteeActionService.asmx/GetCommitteeReferralsByBill?biennium=${b}&billNumber=${n}`;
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
    const text = await fetchText(URLS.rcwFor(encodeURIComponent(b.BillId), BIENNIUM));
    const r = parseRcwXml(text, b.BillId);
    if (r) rcws[r.BillId] = { ...r, Cites: citesOf(text) };
});
writeStore('rcws', rcws);

// 3. Every bill's status history and every committee meeting's agenda, for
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
//    every meeting from June 1 of the year before the biennium (so the
//    interim's meetings are in it) to the end of the status range, its
//    agenda's bill items of this biennium (none for a work session or
//    another biennium's meeting). A scheduled hearing is a meeting dated
//    after the fetch. The agendaId is the id in the agenda's address,
//    https://app.leg.wa.gov/committeeschedules/Home/Agenda/<agendaId>.
//
//    agendas.json: { agendaId: { room, building, committees: [[agency,
//    acronym, long name], ...], items: [[SortOrderString, HearingType,
//    BillId or '', ItemDescription], ...] } }, the same meetings, each with
//    its place, every committee the meeting lists (meetings.json keeps the
//    first) and every agenda item in the service's order, work sessions and
//    other biennia's bills included. SortOrderString is the item's label
//    within its hearing type ("1", "2", "a"); the order of the list is the
//    agenda's own. It sits beside meetings.json rather than in
//    it so that readers unpacking meetings.json's six elements (budget-drs's
//    session/tools/screen-bills.py) keep working.
//
//    The agendas are cached across runs, --full included: an agenda is
//    refetched when it is new or missing from agendas.json, when its meeting
//    is no more than 3 days past or still ahead, and when the Legislature
//    lists it as revised since the last fetch.
const y0 = +BIENNIUM.slice(0, 4);
const BEGIN = `${y0 - 1}-12-01`, END = `${y0 + 1}-12-31`;
const MEET_BEGIN = `${y0 - 1}-06-01`;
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
const aPath = path.join(dataDir, 'agendas.json');
const cachedA = existsSync(aPath) ? JSON.parse(readFileSync(aPath, 'utf8')) : {};
const listed = xml.parse(await fetchText(`${WSL}/CommitteeMeetingService.asmx/GetCommitteeMeetings?beginDate=${MEET_BEGIN}&endDate=${END}`))
    .ArrayOfCommitteeMeeting?.CommitteeMeeting || [];
const revised = new Set();
if (lastFetch) {
    const since = new Date(Date.parse(lastFetch) - 864e5).toISOString().slice(0, 10);
    for (const m of xml.parse(await fetchText(`${WSL}/CommitteeMeetingService.asmx/GetRevisedCommitteeMeetings?changedSinceDate=${since}`))
            .ArrayOfCommitteeMeeting?.CommitteeMeeting || []) revised.add(String(m.AgendaId));
}
const fresh = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
const meetings = {}, agendas = {};
const needM = [], got = new Set();      // got: agendas fetched this run
const text = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const touched = new Set();                  // bills on an agenda refetched this run
for (const m of listed) {
    const id = String(m.AgendaId), c = (m.Committees?.Committee || [])[0] || {};
    meetings[id] = [String(m.Date || '').slice(0, 16), m.Agency || c.Agency || '', c.Acronym || '', c.LongName || c.Name || '',
        String(m.Cancelled) === 'true' ? 1 : 0, cached[id]?.[5] || []];
    agendas[id] = { room: text(m.Room), building: text(m.Building),
        committees: (m.Committees?.Committee || []).map(k => [k.Agency || '', k.Acronym || '', k.LongName || k.Name || '']),
        items: cachedA[id]?.items || [] };
    if (!cached[id] || !cachedA[id] || revised.has(id) || day(m.Date) >= fresh) needM.push(id);
}
console.log(`  agendas: ${Object.keys(meetings).length - needM.length} cached, fetching ${needM.length}…`);
await pool(LIMIT ? needM.slice(0, LIMIT) : needM, async (id) => {
    const items = xml.parse(await fetchText(`${WSL}/CommitteeMeetingService.asmx/GetCommitteeMeetingItems?agendaId=${id}`))
        .ArrayOfCommitteeMeetingItem?.CommitteeMeetingItem || [];
    for (const [b] of meetings[id][5]) touched.add(numberOf(b));
    meetings[id][5] = items.filter(i => i.BillId && i.Biennium === BIENNIUM)
        .map(i => [String(i.BillId), String(i.HearingType || '')]);
    for (const [b] of meetings[id][5]) touched.add(numberOf(b));
    agendas[id].items = items.map(i => [text(i.SortOrderString ?? i.Order), String(i.HearingType || ''), text(i.BillId), text(i.ItemDescription)]);
    got.add(id);
});
// An agenda neither cached nor fetched (a --limit run) stays out of
// agendas.json, so the next run still sees it as missing.
for (const id of Object.keys(agendas)) if (!cachedA[id] && !got.has(id)) delete agendas[id];
writeStore('meetings', meetings);
writeStore('agendas', agendas);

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
    referrals[n] = listOf(await fetchText(referralsUrl(n, BIENNIUM)),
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
//    bill with an executive session on a meetings.json agenda (the bills that
//    can have an executive action at all).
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

const executive = [...new Set(Object.values(meetings).flatMap(m => m[5])
    .filter(([, type]) => type === 'Executive').map(([b]) => numberOf(b)).filter(Boolean))];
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
        status: Object.keys(status).length,
        meetings: Object.keys(meetings).length,
        referrals: Object.keys(referrals).length
    },
    calls,
    seconds: Math.round((Date.now() - t0) / 1000)
});
console.log(`Done: ${calls} WSL calls in ${Math.round((Date.now() - t0) / 1000)} s.`);
