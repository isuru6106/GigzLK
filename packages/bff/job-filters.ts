// Discovery query contract only. No anonymous/session admission is supplied here.
export const jobSorts = ['id_asc', 'id_desc', 'pay_asc', 'pay_desc', 'newest', 'oldest'] as const;
export type JobSort = typeof jobSorts[number];
export type JobListInput = { q?: string; after?: string; limit?: number;
  category?: string; location?: string; minPay?: number; maxPay?: number; shiftType?: string; sort?: JobSort };
export function validateJobFilters(value: JobListInput): void {
  if(value.q !== undefined && (typeof value.q !== 'string' || value.q.length>120 || !value.q.trim() ||
      !value.q.isWellFormed() || value.q.includes('\0'))) throw Error('Invalid keyword');
  if(value.after !== undefined && (typeof value.after !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value.after)))
    throw Error('Invalid cursor');
  if(value.limit !== undefined && (!Number.isSafeInteger(value.limit) || value.limit<1 || value.limit>100)) throw Error('Invalid page size');
  for (const key of ['category','location','shiftType'] as const) {
    const v=value[key];
    if (v !== undefined && (typeof v !== 'string' || !v.trim() || v !== v.trim() || v.length>120 ||
        !v.isWellFormed() || [...v].some(c=>c.charCodeAt(0)<32 || c.charCodeAt(0)===127))) throw Error('Invalid job filter');
  }
  for (const v of [value.minPay,value.maxPay])
    if (v !== undefined && (!Number.isSafeInteger(v) || v<1 || v>2147483647)) throw Error('Invalid pay bound');
  if(value.minPay !== undefined && value.maxPay !== undefined && value.minPay>value.maxPay) throw Error('Invalid pay range');
  if(value.sort !== undefined && !jobSorts.includes(value.sort)) throw Error('Invalid sort');
}
export function parseJobQuery(query: URLSearchParams): JobListInput {
  const result:Record<string,string|number>={};
  for(const [key,value] of query){
    if(Object.hasOwn(result,key) || !['q','after','limit','category','location','minPay','maxPay','shiftType','sort'].includes(key)) throw Error('Invalid job query');
    if(['limit','minPay','maxPay'].includes(key)){
      if(!/^[1-9][0-9]{0,9}$/.test(value)) throw Error('Invalid numeric filter');
      result[key]=Number(value);
    }else result[key]=value;
  }
  validateJobFilters(result as JobListInput);
  return result as JobListInput;
}
