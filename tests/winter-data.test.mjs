import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));
const OLD_CSV_BYTES = 355293;
const OLD_CSV_SHA256 = '2aefdaef99d8a7c6a2409635874ce50a6a74d462fb89d2205fa880506bd4a2e6';

function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;

    for (let index = 0; index < text.length; index++) {
        const char = text[index];
        if (quoted) {
            if (char === '"' && text[index + 1] === '"') {
                field += '"';
                index++;
            } else if (char === '"') {
                quoted = false;
            } else {
                field += char;
            }
        } else if (char === '"') {
            assert.equal(field, '', 'quoted fields must start at the field boundary');
            quoted = true;
        } else if (char === ',') {
            row.push(field);
            field = '';
        } else if (char === '\n' || char === '\r') {
            if (char === '\r' && text[index + 1] === '\n') index++;
            row.push(field);
            rows.push(row);
            row = [];
            field = '';
        } else {
            field += char;
        }
    }

    assert.equal(quoted, false, 'CSV must not end inside a quoted field');
    if (field || row.length) {
        row.push(field);
        rows.push(row);
    }
    return rows;
}

const sandbox = { window: {} };
vm.runInNewContext(readFileSync(`${root}playlists.js`, 'utf8'), sandbox);
const playlists = sandbox.window.SEASON_PLAYLISTS;

const csvBuffer = readFileSync(`${root}songs_data.csv`);
assert.ok(csvBuffer.length > OLD_CSV_BYTES, 'CSV must contain appended data');
const oldBuffer = csvBuffer.subarray(0, OLD_CSV_BYTES);
const oldRows = parseCsv(oldBuffer.toString('utf8'));
const rows = parseCsv(csvBuffer.toString('utf8'));
const winterRows = rows.filter(row => row[0] === 'Winter 2026');

const expectedWinterRows = [
    ['Winter 2026', 'Winter', '2026', '1', 'Pair of Dice', 'Sierra Ferrell', 'Sierra Ferrell', 'Pair of Dice', '2026-09-11', '2026', '269', ''],
    ['Winter 2026', 'Winter', '2026', '2', 'Days Of Us', 'Tom Misch', 'Tom Misch, Kaidi Akinnibi', 'Full Circle', '2026-03-27', '2026', '279', ''],
];

test('registry has 62 unique seasons and Winter 2026 immediately after Fall 2026', () => {
    assert.equal(playlists.length, 62);
    assert.equal(new Set(playlists.map(({ season, year }) => `${season} ${year}`)).size, 62);
    const winterIndex = playlists.findIndex(({ season, year }) => season === 'Winter' && year === 2026);
    assert.notEqual(winterIndex, -1);
    assert.deepEqual({ ...playlists[winterIndex] }, { season: 'Winter', year: 2026, id: '5jHZhDfGN3ZNuCCrErr0LL' });
    assert.equal(playlists[winterIndex - 1].season, 'Fall');
    assert.equal(playlists[winterIndex - 1].year, 2026);
});

test('every original CSV byte is preserved before the appended rows', () => {
    assert.equal(oldRows.length, 2255);
    assert.equal(createHash('sha256').update(oldBuffer).digest('hex'), OLD_CSV_SHA256);
});

test('all old CSV rows retain their positions and exactly two rows are appended', () => {
    assert.deepEqual(rows.slice(0, oldRows.length), oldRows);
    assert.equal(rows.length, oldRows.length + 2);
    assert.deepEqual(rows.slice(oldRows.length), expectedWinterRows);
});

test('Winter 2026 has the two verified tracks with exact artists and metadata', () => {
    assert.deepEqual(winterRows, expectedWinterRows);
});

test('Winter 2026 has displayed durations 269 and 279 and a 549-second playlist total', () => {
    const verifiedDurationsMs = [269833, 279682];
    assert.deepEqual(winterRows.map(row => Number(row[10])), verifiedDurationsMs.map(ms => Math.floor(ms / 1000)));
    assert.equal(winterRows.reduce((total, row) => total + Number(row[10]), 0), 548);
    // Spotify's public playlist displays 9:09 from the exact durations (549.515 seconds),
    // while separately truncating the tracks to 4:29 and 4:39.
    assert.equal(Math.floor(verifiedDurationsMs.reduce((total, ms) => total + ms, 0) / 1000), 549);
});
