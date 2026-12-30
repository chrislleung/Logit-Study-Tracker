/** @jest-environment node */
import {webcrypto,randomUUID} from 'crypto';
import {writer,readArchive} from './independentArchive';

const pass='synthetic archive passphrase';
const rows=[{name:'synthetic private title',hours:100},{body:'x'.repeat(150000)},{file:'second'}];
const source=parts=>{
  const bytes=Buffer.concat(parts.map(part=>Buffer.from(part)));
  return {size:bytes.length,read:(start,n)=>bytes.subarray(start,start+n)};
};
async function create(signal) {
  const parts=[];
  const out=await writer(randomUUID(),pass,65536,frame=>parts.push(frame),signal);
  for(const row of rows) await out.add(row);
  await out.finish();
  return parts;
}
async function restore(parts,password=pass,signal) {
  const values=[];
  for await(const value of readArchive(source(parts),password,signal)) values.push(value);
  return values;
}
let parts,foreign;
beforeAll(async()=>{
  global.crypto=webcrypto;
  parts=await create();
  foreign=await create();
});
test('bounded multi-entry recovery with no plaintext fields',async()=>{
  expect(parts).toHaveLength(6);
  expect(Math.max(...parts.map(p=>p.length))).toBeLessThanOrEqual(65536+33);
  expect(Buffer.concat(parts).includes(rows[0].name)).toBe(false);
  expect(await restore(parts)).toEqual(rows);
});
test.each([
  ['missing',p=>p.splice(2,1)],
  ['corrupt',p=>p[2][40]^=1],
  ['duplicate',p=>p[2]=p[1]],
  ['reordered',p=>[p[1],p[2]]=[p[2],p[1]]],
  ['unexpected',p=>p.splice(3,0,p[2])],
  ['unrelated',p=>p[1]=foreign[1]],
  ['invalid manifest',p=>p[5][320]^=1],
  ['unsupported version',p=>p[5][11]=50],
  ['truncated',p=>p.pop()]
])('rejects %s',async(_,change)=>{
  const copy=parts.map(p=>p.slice());
  change(copy);
  await expect(restore(copy)).rejects.toThrow();
});
test('rejects wrong credential',async()=>{
  await expect(restore(parts,'another synthetic credential')).rejects.toThrow();
});
test('cancellation stops creation and interrupted restoration',async()=>{
  const controller=new AbortController();
  const iterator=readArchive(source(parts),pass,controller.signal);
  expect((await iterator.next()).value).toEqual(rows[0]);
  controller.abort();
  await expect(iterator.next()).rejects.toThrow();
  await expect(create(controller.signal)).rejects.toThrow();
});
test('disk exhaustion stops before publication',async()=>{
  const out=await writer(randomUUID(),pass,65536,()=>{throw Error('Insufficient disk space');});
  await expect(out.add(rows[0])).rejects.toThrow('Insufficient disk space');
});
