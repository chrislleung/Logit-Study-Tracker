import {relayServer} from './TurnSettings';
const input={urls:'turns:relay.example.org:5349?transport=tcp',username:'user',credential:'secret'};
test('only TURN configuration fields go to the ICE server',()=>{
  expect(relayServer({...input,extra:'ignored'})).toEqual(input);
  expect(relayServer({...input,urls:'turn:localhost:3478?transport=udp'}).urls).toMatch(/^turn:/);
});
test.each(['https://example.org:5349','turn:user@host:3478','turn:host:0','turn:host:65536',
  'turn:host:3478?credential=leak','turns:host:5349?transport=udp','turn:host.:3478',
  'turn:host:3478/path','turn:host:3478#token'])('refuses invalid relay address %s',urls=>{
  expect(()=>relayServer({...input,urls})).toThrow();
});
test('requires relay credentials without line breaks',()=>{
  expect(()=>relayServer({...input,credential:''})).toThrow();
  expect(()=>relayServer({...input,username:'user\n'})).toThrow();
});
