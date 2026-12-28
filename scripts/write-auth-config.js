const fs = require('node:fs');
const path = require('node:path');
process.env.NODE_ENV = 'production';
require('react-scripts/config/env');
const url = process.env.REACT_APP_SUPABASE_URL?.replace(/\/$/,'');
const anonKey = process.env.REACT_APP_SUPABASE_ANON_KEY;
if (url && anonKey) {
  if (anonKey.startsWith('sb_secret_') || Buffer.from(anonKey.split('.')[1] || '', 'base64url').toString().includes('service_role')) throw new Error('Privileged key refused');
  fs.writeFileSync(path.join(process.env.BUILD_PATH || 'build','auth-config.json'),JSON.stringify({url,anonKey}));
}
