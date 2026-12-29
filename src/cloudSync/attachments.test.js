import {validateDocument,documentLimit} from './attachments';

test.each(['../x.pdf','C:\\a.png','a/b.txt','aux.txt','LPT1.pdf','document.pdf.exe','notes\u202efdp.txt','.txt','class.txt:stream','x\n.pdf',' name.md'])('refuses unsafe attachment name %s',name=>{
  expect(()=>validateDocument(name,42)).toThrow();
});

test.each(['x.pdf','x.png','x.gif','x.jpeg','x.webp','x.pptx','x.docx','x.xlsx','x.odt'])('refuses invalid signature %s',name=>{
  expect(()=>validateDocument(name,5,new Uint8Array(5))).toThrow(/signature/);
});
test('bounds attachments, detects changed sizes and accepts a matching PDF header',()=>{
  expect(()=>validateDocument('file.pdf',documentLimit+1)).toThrow();
  expect(()=>validateDocument('file.pdf',0)).toThrow();
  const bytes=Uint8Array.from([37,80,68,70,45]);
  expect(()=>validateDocument('file.pdf',6,bytes)).toThrow(/length/);
  expect(()=>validateDocument('file.pdf',5,bytes)).not.toThrow();
});
