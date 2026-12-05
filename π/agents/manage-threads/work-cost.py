"""Rebuild the local cost snapshot from model-call receipts; no provider requests."""
import json
import os
import sys
import tempfile
from decimal import Decimal
from pathlib import Path


def bucket():
    return dict(calls=0, planCalls=0, providerReportedUSD=None, catalogEstimateUSD=None,
                unpricedCalls=0, callsWithTokenCount=0, recordedTokens=None)


def add(out, row):
    out['calls'] += 1
    basis, usd = row.get('costBasis'), row.get('costUSD')
    field = {'provider-reported': 'providerReportedUSD', 'catalog-estimate': 'catalogEstimateUSD'}.get(basis)
    if row.get('auth') == 'chatgpt-plan' or basis == 'chatgpt-plan':
        out['planCalls'] += 1
    elif field and type(usd) in (int, Decimal) and usd >= 0:
        out[field] = (out[field] or 0) + usd
    else:
        out['unpricedCalls'] += 1
    n = (row.get('usage') or {}).get('totalTokens')
    if type(n) is int and n >= 0:
        out['callsWithTokenCount'] += 1
        out['recordedTokens'] = (out['recordedTokens'] or 0) + n


def rebuild(pi):
    totals, grouped, through = bucket(), {}, None
    source = pi / 'logs/model-calls.jsonl'
    # Read only complete receipts present at open. A concurrent append is for the next snapshot.
    with source.open('rb') as f:
        end = os.fstat(f.fileno()).st_size
        while f.tell() < end:
            line = f.readline(end - f.tell())
            if not line.endswith(b'\n'):
                break
            r = json.loads(line, parse_float=Decimal)
            key = (r.get('provider') or 'unknown', r.get('returnedModel') or r.get('requestedModel') or 'unknown')
            if key not in grouped:
                grouped[key] = bucket()
            add(totals, r)
            add(grouped[key], r)
            if r.get('endedAt'):
                through = max(through or '', r['endedAt'])
    report = dict(source='π/logs/model-calls.jsonl', through=through, totals=totals,
                  byModel=[dict(provider=p, model=m, **b) for (p, m), b in sorted(grouped.items())])
    # A subdirectory keeps this JSON out of the live service's task-file enumeration.
    dest = pi / 'threads/summary/cost.json'
    dest.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', dir=dest.parent, delete=False) as f:
            tmp = Path(f.name)
            json.dump(report, f, ensure_ascii=False, indent=2, allow_nan=False, default=float)
            f.write('\n')
        tmp.replace(dest)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
    return dest


if __name__ == '__main__':
    print(rebuild(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2]))
