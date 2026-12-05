import type {Beat} from './types';
export type VisitRow = {id:string;start:number;url:string};
// A view over source observations, not editable lines or synthetic beat IDs.
export function visitAnchors(visits: VisitRow[], beats: Pick<Beat,'id'|'createdAt'|'text'>[]) {
  const result = new Map<number,VisitRow[]>(); if (!beats.length || !visits.length) return result;
  const times=beats.flatMap((b,i)=>{ const t=Date.parse(b.createdAt||''); return Number.isFinite(t)?[{t,i}]:[]; }).sort((a,b)=>a.t-b.t);
  let at=0;
  for (const row of visits) {
    while(at<times.length && times[at].t<=row.start) at++;
    // New visits go just above the trailing writing slot, even when Stream was closed.
    const i=times[at]?.i ?? beats.length-1;
    const group=result.get(i) ?? []; group.push(row); result.set(i,group);
  }
  return result;
}
