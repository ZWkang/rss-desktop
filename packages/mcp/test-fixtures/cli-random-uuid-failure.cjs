const crypto = require('node:crypto');
const { syncBuiltinESMExports } = require('node:module');

crypto.randomUUID = () => {
  throw new Error('controlled random UUID failure');
};
syncBuiltinESMExports();
