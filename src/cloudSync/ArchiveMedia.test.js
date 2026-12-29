import {webcrypto} from 'crypto';
import {inspectMedia} from './ArchiveMedia';

const gif='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const archive=assets=>({format:'logit-workspace',version:1,assets});
beforeAll(()=>{
  global.crypto=webcrypto;
});
test('retains an inactive version and drops unrelated settings',async()=>{
  const value={'asset:preferences':{studyTrackerLeftGif:gif,token:'secret'}};
  const items=await inspectMedia(archive(value));
  expect(items).toHaveLength(1);
  expect(items[0].label).toBe('left.gif');
  expect(JSON.stringify(items)).not.toContain('secret');
  value['asset:'+items[0].id]=items[0].value;
  expect(await inspectMedia(archive(value))).toEqual(items);
});
test.each([
  {'asset:turn-relay':{}},
  {'asset:diagnostics':true},
  {'asset:preferences':{studyTrackerLeftGif:'https://example.org/x.gif'}},
  {'asset:portrait':'data:image/jpeg;base64,WFhY'},
  {'asset:edition:00000000-0000-4000-8000-000000000002:wrong':{url:gif}},
  {'asset:document:foreign':{id:'other'}}
])('rejects invalid media and unapproved asset slots',async assets=>{
  await expect(inspectMedia(archive(assets))).rejects.toThrow();
});
