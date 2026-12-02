#!/usr/bin/env node
'use strict';

const { run } = require('../src/index.js');

process.exit(run(process.argv.slice(2)));
