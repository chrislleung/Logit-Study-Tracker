import { webcrypto } from 'crypto';
import { TextDecoder, TextEncoder } from 'util';
import { decryptJson, encryptJson, unwrapWorkspaceKey, wrapWorkspaceKey } from './workspaceSecurity';

beforeAll(() => {
  global.crypto = webcrypto;
  global.TextDecoder = TextDecoder;
  global.TextEncoder = TextEncoder;
  if (!global.btoa) global.btoa = value => Buffer.from(value, 'binary').toString('base64');
  if (!global.atob) global.atob = value => Buffer.from(value, 'base64').toString('binary');
});

test('AES-GCM authenticates ciphertext and binds it to the workspace context', async () => {
  const rawKey = new Uint8Array(32).map((_, index) => index + 1);
  const envelope = await encryptJson({ sentinel: 'synthetic-academic-value' }, rawKey, 'workspace-a');
  await expect(decryptJson(envelope, rawKey, 'workspace-a')).resolves.toEqual({ sentinel: 'synthetic-academic-value' });
  await expect(decryptJson(envelope, rawKey, 'workspace-b')).rejects.toMatchObject({ code: 'WORKSPACE_DECRYPT_FAILED' });
  const tampered = { ...envelope, ciphertext: `${envelope.ciphertext.slice(0, -2)}AA` };
  await expect(decryptJson(tampered, rawKey, 'workspace-a')).rejects.toMatchObject({ code: 'WORKSPACE_DECRYPT_FAILED' });
});

test('offline key wrapping uses a unique salt and account-bound authenticated data', async () => {
  const rawKey = new Uint8Array(32).fill(7);
  const first = await wrapWorkspaceKey(rawKey, 'synthetic-correct-pin', 'account-a');
  const second = await wrapWorkspaceKey(rawKey, 'synthetic-correct-pin', 'account-a');
  expect(first.salt).not.toBe(second.salt);
  await expect(unwrapWorkspaceKey(first, 'synthetic-wrong-pin', 'account-a')).rejects.toMatchObject({ code: 'WORKSPACE_UNLOCK_FAILED' });
  await expect(unwrapWorkspaceKey(first, 'synthetic-correct-pin', 'account-b')).rejects.toMatchObject({ code: 'WORKSPACE_UNLOCK_FAILED' });
  await expect(unwrapWorkspaceKey(first, 'synthetic-correct-pin', 'account-a')).resolves.toEqual(rawKey);
});
