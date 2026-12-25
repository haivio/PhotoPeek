'use strict';
// Biên dịch tiến trình chính sang bytecode V8
const bytenode = require('bytenode');
const [input, output] = process.argv.slice(-2);
bytenode.compileFile({ filename: input, output, compileAsModule: true, electron: false })
  .then(() => console.log('bytecode:', output))
  .catch((err) => { console.error(err); process.exit(1); });
