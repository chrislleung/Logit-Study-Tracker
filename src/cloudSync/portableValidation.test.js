import {parseWorkspace,serializeWorkspace} from './portability';

const encode=row=>JSON.stringify({format:'logit-workspace',version:1,entities:{sessions:[row]}});
test.each([
  {id:0},{id:1.5},{subjectId:[]},{semesterId:-1},{stableId:'bad\nidentity'},
  {durationSeconds:-1},{durationSeconds:'1'},{name:{value:'abc'}},{deletedAt:'never'},
  {startTime:'2026-01-02',endTime:'2026-01-01'},{assignmentTypes:[{}]},
  {notes:JSON.parse('{"__proto__":{"injected":true}}')},
  {notes:Array.from({length:20}).reduce(a=>[a],'text')}
])('rejects malformed academic input %#',row=>{
  expect(()=>parseWorkspace(encode(row))).toThrow();
});

test('human readable CSV protects every formula column and supports old v1 CSV',()=>{
  const rows=[{id:1,stableId:'source-1',name:'=1+1',tag:'\t@unsafe',notes:'-3',subject:' +1',grade:'A'}];
  const csv=serializeWorkspace({entities:{assessments:rows}},'csv');
  expect(csv.split('\n')[0]).toContain('name,subject,semesterId,subjectId,startTime,endTime,durationSeconds');
  for (const value of ['=1+1','\t@unsafe','-3',' +1']) expect(csv).toContain("'"+value);
  expect(parseWorkspace(csv,'csv').entities.assessments).toEqual(rows);
  expect(()=>parseWorkspace(csv.replace("'=1+1","'=9"),'csv')).toThrow(/disagree/);
  const old='entity,stableId,id,payload\r\nsemesters,abc,1,"{""stableId"":""abc"",""id"":1}"';
  expect(parseWorkspace(old,'csv').entities.semesters[0].id).toBe(1);
});
test('strips nested credentials, local paths and keys on import and export',()=>{
  const item={id:1,notes:'keep',nested:{access_token:'sensitive',serviceRoleKey:'sensitive',private_key:'sensitive',localPath:'sensitive'}};
  const data=parseWorkspace(encode(item));
  expect(data.entities.sessions[0]).toEqual({id:1,notes:'keep',nested:{}});
  for (const format of ['json','csv']) expect(serializeWorkspace(JSON.parse(encode(item)),format)).not.toContain('sensitive');
});
